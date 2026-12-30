import { randomUUID } from 'node:crypto';
import { codeFor, setupCodeFor, wrongCodeFor } from '../support/mfa.js';
import { createSessionDomains, PASSWORD } from '../support/session-domains.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const domains = createSessionDomains(() => api);
const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000);
const codeOf = ({ status, body }) => [status, body.error?.code];

/** The endpoints for one's own second factor, in one session. */
function toMfa(account, { accessToken, sessionId }) {
  const client = api.withToken(accessToken);
  const path = `${account.authPath}/mfa`;
  const mfa = {
    sessionId,
    accessToken,
    factors: () => client.get(`${path}/factors`),
    remove: (id) => client.delete(`${path}/factors/${id}`),
    enroll: () => client.post(`${path}/enroll/totp`),
    confirm: (totpCode) => client.post(`${path}/enroll/totp/verify`, { totpCode }),
    regenerate: () => client.post(`${path}/recovery-codes/regenerate`),
    disable: () => client.post(`${path}/disable`),
    begin: () => client.post(`${path}/step-up`),
    verify: (body) => client.post(`${path}/step-up/verify`, body),
    async stepUp(code) {
      const { challengeToken } = (await mfa.begin()).body;
      return mfa.verify({ challengeToken, ...code });
    },
    /** Makes everything that was proved in this session old. */
    age: () =>
      account.sessions.updateMany({
        where: { id: sessionId },
        data: { authenticatedAt: hoursAgo(1) },
      }),
    ageMfa: () =>
      account.sessions.updateMany({
        where: { id: sessionId, mfaVerifiedAt: { not: null } },
        data: { mfaVerifiedAt: hoursAgo(1) },
      }),
  };
  return mfa;
}

describe.each(Object.values(domains))('the second factor of an $name', (domain) => {
  const signIn = async (account) => toMfa(account, await account.signIn());

  /** Set up by the person themselves, in the session that is returned. */
  async function createEnrolled() {
    const account = await domain.createAccount();
    const other = await signIn(account);
    const mfa = await signIn(account);
    const { secret, factorId } = (await mfa.enroll()).body;
    const res = await mfa.confirm(setupCodeFor(secret));
    if (res.status !== 200) throw new Error(`Setup failed: ${res.text}`);
    return { account, other, mfa, secret, factorId, recoveryCodes: res.body.recoveryCodes };
  }

  describe('setting it up', () => {
    it('needs a code from the app, and then ends the other sessions', async () => {
      const { account, other, mfa, factorId, recoveryCodes } = await createEnrolled();
      expect(recoveryCodes).toHaveLength(10);
      expect((await account.with(other.accessToken).me()).status).toBe(401);
      expect((await account.with(mfa.accessToken).me()).status).toBe(200);
      const { body } = await mfa.factors();
      expect(body).toEqual({
        factors: [
          {
            id: factorId,
            type: 'TOTP',
            createdAt: expect.any(String),
            lastUsedAt: expect.any(String),
          },
        ],
        recoveryCodesLeft: 10,
        isRequired: false,
      });
      const { data } = (await account.with(mfa.accessToken).list()).body;
      expect(data.find(({ isCurrent }) => isCurrent).level).toBe('MEDIUM');
      expect((await account.login()).body).toMatchObject({ mfa: { step: 'VERIFY' } });
    });

    it('changes nothing until the code is right', async () => {
      const account = await domain.createAccount();
      const mfa = await signIn(account);
      expect(codeOf(await mfa.confirm('123456'))).toEqual([409, 'MFA_ENROLLMENT_NOT_STARTED']);
      const { secret } = (await mfa.enroll()).body;
      expect(codeOf(await mfa.confirm(wrongCodeFor(secret)))).toEqual([401, 'INVALID_MFA_CODE']);
      expect((await mfa.factors()).body.factors).toEqual([]);
      expect((await account.login()).body).toHaveProperty('accessToken');
    });

    it('replaces the one before, whose code and recovery codes then stop working', async () => {
      const { account, mfa, secret: oldSecret, recoveryCodes } = await createEnrolled();
      const { secret } = (await mfa.enroll()).body;
      expect((await mfa.confirm(setupCodeFor(secret))).status).toBe(200);
      expect((await mfa.factors()).body.factors).toHaveLength(1);
      expect(codeOf(await mfa.stepUp({ totpCode: codeFor(oldSecret) }))[0]).toBe(401);
      expect(codeOf(await mfa.stepUp({ recoveryCode: recoveryCodes[0] }))[0]).toBe(401);
      expect((await mfa.stepUp({ totpCode: codeFor(secret) })).status).toBe(200);
      expect((await account.login()).body.mfa.step).toBe('VERIFY');
    });
  });

  describe('step-up', () => {
    it('is asked for once the proof is old, and lets the same request through', async () => {
      const { account, mfa, secret } = await createEnrolled();
      await mfa.ageMfa();
      const refused = await mfa.regenerate();
      expect(codeOf(refused)).toEqual([403, 'STEP_UP_REQUIRED']);
      expect((await mfa.factors()).body.recoveryCodesLeft).toBe(10);

      const res = await mfa.stepUp({ totpCode: codeFor(secret) });
      expect(res.status).toBe(200);
      expect(new Date(res.body.validUntil).getTime()).toBeGreaterThan(Date.now());
      expect((await mfa.regenerate()).status).toBe(200);
      // The refused request left no trace, so this was done once.
      const { owner } = account;
      const events = await api.db.auditEvent.findMany({
        where: {
          resourceId: owner.userId ?? owner.endUserId,
          eventType: `${domain.prefix}.mfa_recovery_codes_replaced`,
        },
      });
      expect(events).toHaveLength(1);
    });

    it('takes the password from someone without a second factor, and never otherwise', async () => {
      const account = await domain.createAccount();
      const plain = await signIn(account);
      await plain.age();
      expect(codeOf(await plain.enroll())).toEqual([403, 'STEP_UP_REQUIRED']);
      expect((await plain.begin()).body.methods).toEqual(['PASSWORD']);
      expect((await plain.stepUp({ password: 'not the password' })).status).toBe(401);
      expect((await plain.stepUp({ password: PASSWORD })).status).toBe(200);
      expect((await plain.enroll()).status).toBe(201);

      const { mfa } = await createEnrolled();
      await mfa.ageMfa();
      expect((await mfa.begin()).body.methods).toEqual(['TOTP', 'RECOVERY_CODE']);
      expect((await mfa.stepUp({ password: PASSWORD })).status).toBe(401);
      expect((await mfa.disable()).status).toBe(403);
    });

    it('does not count a password as a second factor', async () => {
      const account = await domain.createAccount();
      const mfa = await signIn(account);
      await mfa.stepUp({ password: PASSWORD });
      expect(await account.getSession(mfa.sessionId)).toMatchObject({
        authenticationMethods: ['pwd'],
        mfaVerifiedAt: null,
      });
    });

    it('accepts one answer to one challenge', async () => {
      const { mfa, secret, recoveryCodes } = await createEnrolled();
      const { challengeToken } = (await mfa.begin()).body;
      const answers = await Promise.all([
        mfa.verify({ challengeToken, totpCode: codeFor(secret) }),
        mfa.verify({ challengeToken, recoveryCode: recoveryCodes[0] }),
      ]);
      expect(statusesOf(answers)).toEqual([200, 401]);
      const again = await mfa.verify({ challengeToken, recoveryCode: recoveryCodes[1] });
      expect(codeOf(again)).toEqual([401, 'INVALID_MFA_CHALLENGE']);
      expect((await mfa.factors()).body.recoveryCodesLeft).toBeGreaterThanOrEqual(9);
    });

    it('refuses a challenge that has expired, or had too many wrong answers', async () => {
      const { mfa, secret } = await createEnrolled();
      const table = domain.prefix === 'user' ? api.db.userMfaChallenge : api.db.endUserMfaChallenge;
      const expired = (await mfa.begin()).body.challengeToken;
      await table.updateMany({
        where: { sessionId: mfa.sessionId },
        data: { createdAt: hoursAgo(2), expiresAt: hoursAgo(1) },
      });
      const totpCode = codeFor(secret);
      expect(codeOf(await mfa.verify({ challengeToken: expired, totpCode }))).toEqual([
        401,
        'INVALID_MFA_CHALLENGE',
      ]);
      const { challengeToken } = (await mfa.begin()).body;
      await table.updateMany({
        where: { sessionId: mfa.sessionId, consumedAt: null },
        data: { failedAttempts: 4 },
      });
      const fifth = await mfa.verify({ challengeToken, totpCode: wrongCodeFor(secret) });
      expect(codeOf(fifth)).toEqual([401, 'INVALID_MFA_CODE']);
      expect(codeOf(await mfa.verify({ challengeToken, totpCode }))).toEqual([
        401,
        'INVALID_MFA_CHALLENGE',
      ]);
    });

    it('belongs to one session, one person and one kind of account', async () => {
      const { account, mfa, secret, recoveryCodes } = await createEnrolled();
      const { challengeToken: waiting } = (await account.login()).body.mfa;
      const signedIn = await api.asStranger().post(`${account.authPath}/mfa/challenge/verify`, {
        challengeToken: waiting,
        recoveryCode: recoveryCodes[0],
        ...(domain.prefix === 'user' && { tokenTransport: 'body' }),
      });
      const sameperson = toMfa(account, signedIn.body);
      const { challengeToken } = (await mfa.begin()).body;
      const others = [sameperson];
      for (const { createAccount } of Object.values(domains)) {
        const stranger = await createAccount();
        others.push(toMfa(stranger, await stranger.signIn()));
      }
      const body = { challengeToken, totpCode: codeFor(secret) };
      for (const other of others) {
        expect(codeOf(await other.verify(body))).toEqual([401, 'INVALID_MFA_CHALLENGE']);
      }
      // Nor is it a sign-in, and a sign-in is not a step-up.
      const asSignIn = await api
        .asStranger()
        .post(`${account.authPath}/mfa/challenge/verify`, body);
      expect(asSignIn.status).toBe(401);
      expect((await mfa.verify(body)).status).toBe(200);
      const next = (await account.login()).body.mfa.challengeToken;
      expect((await mfa.verify({ challengeToken: next, totpCode: '123456' })).status).toBe(401);
    });

    it('ignores what the client claims about itself', async () => {
      const { mfa } = await createEnrolled();
      await mfa.ageMfa();
      const { challengeToken } = (await mfa.begin()).body;
      const res = await mfa.verify({ challengeToken, totpCode: '123456', mfaVerified: true });
      expect(res.status).toBe(400);
      expect((await mfa.disable()).status).toBe(403);
    });
  });

  describe('recovery codes', () => {
    it('are replaced all together', async () => {
      const { mfa, recoveryCodes } = await createEnrolled();
      const { body } = await mfa.regenerate();
      expect(body.recoveryCodes).toHaveLength(10);
      expect((await mfa.stepUp({ recoveryCode: recoveryCodes[0] })).status).toBe(401);
      expect((await mfa.stepUp({ recoveryCode: body.recoveryCodes[0] })).status).toBe(200);
      expect((await mfa.factors()).body).toMatchObject({
        recoveryCodesLeft: 9,
        factors: [{ type: 'TOTP' }],
      });
    });

    it('do not exist without a second factor', async () => {
      const mfa = await signIn(await domain.createAccount());
      expect((await mfa.regenerate()).status).toBe(404);
      expect((await mfa.disable()).status).toBe(404);
    });
  });

  describe('removing it', () => {
    it('ends the other sessions, and signing in needs only the password again', async () => {
      const { account, mfa, factorId } = await createEnrolled();
      expect((await mfa.remove(randomUUID())).status).toBe(404);
      const theirs = await createEnrolled();
      expect((await mfa.remove(theirs.factorId)).status).toBe(404);
      expect((await theirs.mfa.factors()).body.factors).toHaveLength(1);

      expect((await mfa.remove(factorId)).status).toBe(204);
      expect((await mfa.factors()).body).toMatchObject({ factors: [], recoveryCodesLeft: 0 });
      expect((await account.login()).body).toHaveProperty('accessToken');
    });

    it('is refused where a policy requires one', async () => {
      const { account, mfa, factorId } = await createEnrolled();
      if (domain.prefix === 'user') {
        const organization = await api.createOrganization();
        await api.create.membership({
          userId: account.owner.userId,
          organizationId: organization.id,
        });
        await api.store.mfaPolicies.saveForOrganization({
          organizationId: organization.id,
          changes: { memberRequirement: 'EVERYONE' },
        });
      } else {
        const { organizationId, applicationId } = account.owner;
        await api.store.mfaPolicies.saveForApplication({
          organizationId,
          applicationId,
          changes: { endUserRequirement: 'REQUIRED' },
        });
      }
      expect(codeOf(await mfa.remove(factorId))).toEqual([409, 'MFA_REQUIRED_BY_POLICY']);
      expect(codeOf(await mfa.disable())).toEqual([409, 'MFA_REQUIRED_BY_POLICY']);
      expect((await mfa.factors()).body).toMatchObject({ isRequired: true });
      // A new phone is still possible.
      const { secret } = (await mfa.enroll()).body;
      expect((await mfa.confirm(setupCodeFor(secret))).status).toBe(200);
    });
  });
});

describe('sensitive changes to an organization', () => {
  it('need a recent proof, and are not made without it', async () => {
    const organization = await api.createOrganization();
    const accessToken = await api.tokenForUser(organization.owner);
    const client = api.withToken(accessToken);
    const add = () =>
      client.post(`${organization.path}/domains`, { domain: `${randomUUID()}.example` });
    const count = () =>
      api.db.organizationDomain.count({ where: { organizationId: organization.id } });
    expect((await add()).status).toBe(201);

    const { id: userId } = organization.owner;
    await api.db.session.updateMany({ where: { userId }, data: { authenticatedAt: hoursAgo(1) } });
    expect(codeOf(await add())).toEqual([403, 'STEP_UP_REQUIRED']);
    expect(await count()).toBe(1);
    // Reading is not affected, and neither is what is not sensitive.
    expect((await client.get(`${organization.path}/domains`)).status).toBe(200);
    expect((await client.patch(organization.path, { name: 'New name' })).status).toBe(200);
  });

  const id = randomUUID();
  const MFA_POLICY = {
    members: { requirement: 'OPTIONAL' },
    endUsers: { requirement: 'REQUIRED' },
  };
  const connection = { name: 'Corp', oidc: { issuer: 'https://idp.example', clientId: 'x' } };
  it.each([
    ['put', '/mfa-policy', MFA_POLICY],
    ['put', `/applications/${id}/mfa-policy`, { endUsers: MFA_POLICY.endUsers }],
    ['post', `/end-users/${id}/reset-mfa`],
    ['post', '/sso-connections', connection],
    ['patch', `/sso-connections/${id}`, { name: 'Other' }],
    ['delete', `/sso-connections/${id}`],
    ['patch', '/sso-policy', { enforcement: 'REQUIRED' }],
    ['post', `/domains/${id}/verify`],
    ['post', `/applications/${id}/client-secret`],
    ['delete', ''],
    // The default keeps Jest from passing its callback where there is no body.
  ])('are refused with an old proof: %s %s', async (method, path, body = undefined) => {
    const organization = await api.createOrganization();
    const client = api.withToken(await api.tokenForUser(organization.owner));
    const { id: userId } = organization.owner;
    await api.db.session.updateMany({ where: { userId }, data: { authenticatedAt: hoursAgo(1) } });
    const res = await client[method](organization.path + path, body);
    expect(codeOf(res)).toEqual([403, 'STEP_UP_REQUIRED']);
  });
});
