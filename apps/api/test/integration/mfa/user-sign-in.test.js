import { randomUUID } from 'node:crypto';
import { createPasswordPolicy } from '../../../src/modules/authentication/password-policy.js';
import { createUserAccountService } from '../../../src/modules/users/user-account.service.js';
import { codeFor, setupCodeFor, wrongCodeFor } from '../support/mfa.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

const PASSWORD = 'correct horse battery staple';

let api;
let accounts;
beforeAll(async () => {
  api = await createTestApi();
  accounts = createUserAccountService({
    store: api.store,
    passwordHasher: api.passwordHasher,
    passwordPolicy: createPasswordPolicy({ minLength: 15 }),
  });
});
afterAll(() => api.close());

const post = (path, body) => api.asStranger().post(`/auth${path}`, body);
const verify = (body) => post('/mfa/challenge/verify', { tokenTransport: 'body', ...body });
const sessionsOf = (userId) => api.db.session.findMany({ where: { userId } });

/** An account whose role, and the policy of its organization, are given. */
async function createAccount({ memberRequirement, roleKey = 'admin', memberGraceEndsAt } = {}) {
  const email = `${randomUUID()}@example.com`;
  const { userId } = await accounts.create({ email, password: PASSWORD });
  if (memberRequirement) {
    const organization = await api.createOrganization();
    const { id: membershipId } = await api.create.membership({
      userId,
      organizationId: organization.id,
    });
    await api.db.membershipRole.create({
      data: {
        organizationId: organization.id,
        membershipId,
        roleId: organization.roleIds[roleKey],
      },
    });
    await api.store.mfaPolicies.saveForOrganization({
      organizationId: organization.id,
      changes: { memberRequirement, memberGraceEndsAt },
    });
  }
  const login = () => post('/login', { email, password: PASSWORD, tokenTransport: 'body' });
  return { userId, email, login };
}

/** The same, with an authenticator set up in the way a person does it. */
async function createEnrolled() {
  const account = await createAccount({ memberRequirement: 'EVERYONE' });
  const { challengeToken } = (await account.login()).body.mfa;
  const { secret } = (await post('/mfa/challenge/setup', { challengeToken })).body;
  const res = await post('/mfa/challenge/setup/verify', {
    challengeToken,
    totpCode: setupCodeFor(secret),
    tokenTransport: 'body',
  });
  if (res.status !== 200) throw new Error(`Setup failed: ${res.text}`);
  const challenge = async () => (await account.login()).body.mfa.challengeToken;
  return { ...account, secret, enrolled: res.body, challenge };
}

describe('who is asked for a second factor', () => {
  it.each([
    ['nobody without a policy', {}, false],
    ['everyone', { memberRequirement: 'EVERYONE', roleKey: 'viewer' }, true],
    ['administrators', { memberRequirement: 'ADMINISTRATORS', roleKey: 'admin' }, true],
    ['not a viewer', { memberRequirement: 'ADMINISTRATORS', roleKey: 'viewer' }, false],
    [
      'nobody during the grace period',
      { memberRequirement: 'EVERYONE', memberGraceEndsAt: new Date(Date.now() + 60_000) },
      false,
    ],
  ])('%s', async (_name, options, isAsked) => {
    const { userId, login } = await createAccount(options);
    const { status, body } = await login();
    expect(status).toBe(200);
    expect(body.mfa?.step).toBe(isAsked ? 'ENROLL' : undefined);
    expect(body).not.toHaveProperty(isAsked ? 'accessToken' : 'mfa');
    expect(await sessionsOf(userId)).toHaveLength(isAsked ? 0 : 1);
  });
});

describe('signing in with a second factor', () => {
  it('starts a session that says what was used, and only then', async () => {
    const { userId, secret, challenge } = await createEnrolled();
    const before = (await sessionsOf(userId)).length;
    const challengeToken = await challenge();
    expect(await sessionsOf(userId)).toHaveLength(before);

    const res = await verify({ challengeToken, totpCode: codeFor(secret) });
    expect(res.status).toBe(200);
    expect((await api.withToken(res.body.accessToken).get('/me')).status).toBe(200);
    const session = await api.db.session.findUnique({ where: { id: res.body.sessionId } });
    expect(session.authenticationMethods).toEqual(['pwd', 'otp', 'mfa']);
    expect(session.mfaVerifiedAt).not.toBeNull();
  });

  it('accepts each recovery code once', async () => {
    const { enrolled, challenge } = await createEnrolled();
    const [recoveryCode] = enrolled.recoveryCodes;
    const first = await verify({ challengeToken: await challenge(), recoveryCode });
    expect(first.status).toBe(200);
    const second = await verify({ challengeToken: await challenge(), recoveryCode });
    expect([second.status, second.body.error.code]).toEqual([401, 'INVALID_MFA_CODE']);
  });

  it('gives only one session for one challenge and code', async () => {
    const { secret, challenge } = await createEnrolled();
    const body = { challengeToken: await challenge(), totpCode: codeFor(secret) };
    const results = await Promise.all([verify(body), verify(body), verify(body)]);
    expect(statusesOf(results)).toEqual([200, 401, 401]);
  });

  it('does not accept a code that already signed someone in', async () => {
    const { secret, challenge } = await createEnrolled();
    const totpCode = codeFor(secret);
    expect((await verify({ challengeToken: await challenge(), totpCode })).status).toBe(200);
    expect((await verify({ challengeToken: await challenge(), totpCode })).status).toBe(401);
  });

  it('does not take the challenge as an access token', async () => {
    const { challenge } = await createEnrolled();
    expect((await api.withToken(await challenge()).get('/me')).status).toBe(401);
  });

  it('does not let someone with only the password replace the factor', async () => {
    const { challenge } = await createEnrolled();
    const res = await post('/mfa/challenge/setup', { challengeToken: await challenge() });
    expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_MFA_CHALLENGE']);
  });

  it('does not accept the code of another account', async () => {
    const [mine, theirs] = [await createEnrolled(), await createEnrolled()];
    const res = await verify({
      challengeToken: await mine.challenge(),
      totpCode: codeFor(theirs.secret),
    });
    expect(res.status).toBe(401);
  });

  it('keeps counting wrong codes when signing in is started again', async () => {
    const { userId, secret, challenge } = await createEnrolled();
    const totpCode = wrongCodeFor(secret);
    for (let count = 0; count < 5; count += 1) {
      expect((await verify({ challengeToken: await challenge(), totpCode })).status).toBe(401);
    }
    const res = await verify({ challengeToken: await challenge(), totpCode: codeFor(secret) });
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    const events = await api.db.auditEvent.findMany({
      where: { resourceId: userId, eventType: 'user.mfa_failed' },
    });
    expect(events).toHaveLength(6);
    expect(JSON.stringify(events)).not.toContain(totpCode);
  });

  it('ends a challenge after five wrong codes, also without a wait', async () => {
    const { userId, secret, challenge } = await createEnrolled();
    const challengeToken = await challenge();
    for (let count = 0; count < 5; count += 1) {
      const res = await verify({ challengeToken, totpCode: wrongCodeFor(secret) });
      expect(res.body.error.code).toBe('INVALID_MFA_CODE');
      await api.db.userMfaFactor.updateMany({
        where: { userId, status: 'ACTIVE' },
        data: { failedAttempts: 0, lockedUntil: null },
      });
    }
    const res = await verify({ challengeToken, totpCode: codeFor(secret) });
    expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_MFA_CHALLENGE']);
  });

  it('refuses an account that was suspended after the password', async () => {
    const { userId, secret, challenge } = await createEnrolled();
    const challengeToken = await challenge();
    await api.db.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
    expect((await verify({ challengeToken, totpCode: codeFor(secret) })).status).toBe(401);
  });

  it('refuses a challenge from before the password was changed', async () => {
    const { email, secret, challenge } = await createEnrolled();
    const challengeToken = await challenge();
    await accounts.setPassword({ email, password: 'another long pass phrase' });
    expect((await verify({ challengeToken, totpCode: codeFor(secret) })).status).toBe(401);
  });
});
