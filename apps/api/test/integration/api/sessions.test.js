import { createHash, randomUUID } from 'node:crypto';
import { decodeJwt } from 'jose';
import { sessionPageResponse } from '../../../src/modules/sessions/session.schemas.js';
import { createSessionDomains } from '../support/session-domains.js';
import { minutesFromNow } from '../support/fixtures.js';
import { createTestApi, randomAddress, statusesOf } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const domains = createSessionDomains(() => api);
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const typesOf = (events) => events.map(({ eventType }) => eventType);
const usableTokens = ({ refreshTokens }) =>
  refreshTokens.filter(({ consumedAt, revokedAt }) => !consumedAt && !revokedAt);

/** The answer to a refused refresh, without what differs in every response. */
const describeRefusal = ({ status, body, headers }) => ({
  status,
  error: { ...body.error, requestId: null },
  headerNames: Object.keys(headers).sort(),
});

describe.each(Object.values(domains))('sessions of an $name', (domain) => {
  const { createAccount, prefix, lifetimes } = domain;

  /** Neither token of a login gives access any more. */
  async function expectEnded(account, { accessToken, refreshToken }) {
    expect((await account.with(accessToken).me()).status).toBe(401);
    expect((await account.refresh(refreshToken)).status).toBe(401);
  }

  describe('signing in', () => {
    it('creates a stored session that the access token names', async () => {
      const account = await createAccount();
      const address = '2001:db8:1::1';
      const before = Date.now();
      const { status, body } = await account.login(address);
      expect(status).toBe(200);

      const claims = decodeJwt(body.accessToken);
      expect(claims).toMatchObject({ sid: body.sessionId, jti: expect.any(String) });
      const session = await account.getSession(body.sessionId);
      expect(session).toMatchObject({
        ...account.owner,
        ipAddress: address,
        revokedAt: null,
        lastRefreshedAt: null,
      });
      const secondsUntil = (date) => (new Date(date).getTime() - before) / 1000;
      expect(Math.abs(secondsUntil(session.expiresAt) - lifetimes.absoluteSeconds)).toBeLessThan(
        10,
      );
      expect(Math.abs(secondsUntil(session.idleExpiresAt) - lifetimes.idleSeconds)).toBeLessThan(
        10,
      );
      expect(body.sessionExpiresAt).toBe(session.expiresAt.toISOString());
      expect(body.refreshTokenExpiresAt).toBe(session.idleExpiresAt.toISOString());

      const events = await account.eventsOf(session.id);
      expect(typesOf(events)).toEqual([`${prefix}.session_created`]);
      expect(events[0].organizationId).toBe(account.owner.organizationId ?? null);
      expect(events[0].actorUserId).toBe(account.owner.userId ?? null);
    });

    it('stores only the hash of the refresh token', async () => {
      const account = await createAccount();
      const { refreshToken, sessionId } = await account.signIn();
      const session = await account.getSession(sessionId);
      expect(session.refreshTokens).toHaveLength(1);
      expect(session.refreshTokens[0]).toMatchObject({
        tokenHash: sha256(refreshToken),
        consumedAt: null,
        expiresAt: session.idleExpiresAt,
      });
      expect(JSON.stringify(session)).not.toContain(refreshToken);
      expect(JSON.stringify(await account.eventsOf(sessionId))).not.toContain(sha256(refreshToken));
    });

    it('starts no session for a suspended account', async () => {
      const account = await createAccount();
      await account.suspend();
      expect((await account.login()).status).toBe(401);
      expect(await account.sessions.count({ where: account.owner })).toBe(0);
    });
  });

  describe('refreshing', () => {
    it('replaces both tokens and keeps the session and family', async () => {
      const account = await createAccount();
      let current = await account.signIn();
      const { sessionId, sessionExpiresAt } = current;
      const seen = new Set([current.refreshToken]);
      for (let i = 0; i < 3; i += 1) {
        const res = await account.refresh(current.refreshToken);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ sessionId, sessionExpiresAt, tokenType: 'Bearer' });
        expect(decodeJwt(res.body.accessToken).jti).not.toBe(decodeJwt(current.accessToken).jti);
        current = res.body;
        seen.add(current.refreshToken);
        expect((await account.with(current.accessToken).me()).status).toBe(200);
      }
      expect(seen.size).toBe(4);

      const session = await account.getSession(sessionId);
      expect(session.lastRefreshedAt).toEqual(expect.any(Date));
      expect(new Set(session.refreshTokens.map(({ familyId }) => familyId)).size).toBe(1);
      expect(usableTokens(session)).toMatchObject([{ tokenHash: sha256(current.refreshToken) }]);
      expect(typesOf(await account.eventsOf(sessionId))).toEqual([
        `${prefix}.session_created`,
        ...Array(3).fill(`${prefix}.refresh_token_rotated`),
      ]);
    });

    it('extends the idle limit, but never past the absolute limit', async () => {
      const account = await createAccount();
      const { sessionId, refreshToken } = await account.signIn();
      const expiresAt = minutesFromNow(5);
      await account.sessions.update({
        where: { id: sessionId },
        data: { expiresAt, idleExpiresAt: minutesFromNow(1) },
      });
      const { body } = await account.refresh(refreshToken);
      expect(body.sessionExpiresAt).toBe(expiresAt.toISOString());
      expect(body.refreshTokenExpiresAt).toBe(expiresAt.toISOString());
      expect(body.expiresIn).toBeLessThanOrEqual(300);
      expect(decodeJwt(body.accessToken).exp * 1000).toBeLessThanOrEqual(expiresAt.getTime());
    });

    it('gives the same answer for every refused token', async () => {
      const account = await createAccount();
      const [used, loggedOut] = [await account.signIn(), await account.signIn()];
      await account.refresh(used.refreshToken);
      await account.with(loggedOut.accessToken).logout();

      const unknown = describeRefusal(await account.refresh('nonsense'));
      expect(unknown).toMatchObject({ status: 401, error: { code: 'INVALID_REFRESH_TOKEN' } });
      for (const token of [
        used.refreshToken,
        loggedOut.refreshToken,
        used.accessToken.slice(0, 200),
        // What someone with a copy of the database would have.
        sha256(used.refreshToken),
      ]) {
        expect(describeRefusal(await account.refresh(token))).toEqual(unknown);
      }
    });

    it.each([{ refreshToken: 5 }, { refreshToken: '' }, { refreshToken: 'x'.repeat(201) }])(
      'rejects malformed input %#',
      async (body) => {
        const { authPath } = await createAccount();
        expect((await api.asStranger().post(`${authPath}/refresh`, body)).status).toBe(400);
      },
    );

    it.each([
      ['idle', { idleExpiresAt: minutesFromNow(-1) }],
      ['absolute', { expiresAt: minutesFromNow(-1), idleExpiresAt: minutesFromNow(-1) }],
    ])('is refused after the %s limit, which also ends the access token', async (_case, data) => {
      const account = await createAccount();
      const tokens = await account.signIn();
      await account.sessions.update({
        where: { id: tokens.sessionId },
        data: { createdAt: minutesFromNow(-120), ...data },
      });
      await expectEnded(account, tokens);
      await expectEnded(account, tokens);
      expect(typesOf(await account.eventsOf(tokens.sessionId))).toEqual([
        `${prefix}.session_created`,
        // Once, although it was tried twice.
        `${prefix}.session_expired`,
        `${prefix}.refresh_rejected`,
      ]);
    });

    it('is refused for an expired token of a session that continues', async () => {
      const account = await createAccount();
      const { sessionId, refreshToken } = await account.signIn();
      await account.tokens.updateMany({
        where: { sessionId },
        data: { createdAt: minutesFromNow(-120), expiresAt: minutesFromNow(-1) },
      });
      expect((await account.refresh(refreshToken)).status).toBe(401);
      expect((await account.eventsOf(sessionId)).at(-1)).toMatchObject({
        eventType: `${prefix}.refresh_rejected`,
        metadata: { reason: 'TOKEN_EXPIRED' },
      });
    });
  });

  describe('using a refresh token twice', () => {
    it('ends the session and the whole family, for both holders', async () => {
      const account = await createAccount();
      const [stolen, other] = [await account.signIn(), await account.signIn()];
      const { sessionId } = stolen;
      const { body: latest } = await account.refresh(stolen.refreshToken);
      expect((await account.with(latest.accessToken).me()).status).toBe(200);

      expect((await account.refresh(stolen.refreshToken)).status).toBe(401);

      await expectEnded(account, stolen);
      await expectEnded(account, latest);
      const session = await account.getSession(sessionId);
      expect(session).toMatchObject({ revokedReason: 'TOKEN_REUSE', revokedAt: expect.any(Date) });
      expect(session.refreshTokens.every(({ revokedAt }) => revokedAt)).toBe(true);

      const events = await account.eventsOf(sessionId);
      expect(typesOf(events)).toEqual([
        `${prefix}.session_created`,
        `${prefix}.refresh_token_rotated`,
        `${prefix}.refresh_token_reused`,
        `${prefix}.token_family_revoked`,
        `${prefix}.session_revoked`,
        `${prefix}.refresh_rejected`,
        `${prefix}.refresh_rejected`,
      ]);
      const { familyId } = session.refreshTokens[0];
      // Whoever sent it may not be the owner, so no actor is named.
      expect(events[2]).toMatchObject({ actorUserId: null, metadata: { familyId } });
      // Signing in elsewhere is a different family.
      expect((await account.with(other.accessToken).me()).status).toBe(200);
      expect((await account.refresh(other.refreshToken)).status).toBe(200);
    });
  });

  describe('requests at the same time', () => {
    it('rotate a token once, and leave nothing usable behind', async () => {
      const account = await createAccount();
      const { sessionId, refreshToken } = await account.signIn();

      const responses = await Promise.all(
        Array.from({ length: 6 }, () => account.refresh(refreshToken)),
      );
      expect(statusesOf(responses)).toEqual([200, 401, 401, 401, 401, 401]);

      const session = await account.getSession(sessionId);
      expect(session.refreshTokens).toHaveLength(2);
      expect(usableTokens(session)).toEqual([]);
      // The others are the reuse of a token that was just used.
      expect(session.revokedReason).toBe('TOKEN_REUSE');
      await expectEnded(account, responses.find(({ status }) => status === 200).body);
      const types = typesOf(await account.eventsOf(sessionId));
      expect(types.filter((type) => type.endsWith('.refresh_token_rotated'))).toHaveLength(1);
      expect(types.filter((type) => type.endsWith('.refresh_token_reused'))).toHaveLength(1);
    });

    it('do not affect other sessions of the same person', async () => {
      const account = await createAccount();
      const signedIn = await Promise.all([account.signIn(), account.signIn(), account.signIn()]);
      const responses = await Promise.all(
        signedIn.map(({ refreshToken }) => account.refresh(refreshToken)),
      );
      expect(statusesOf(responses)).toEqual([200, 200, 200]);
    });

    it.each([
      ['signing out', (account, { accessToken }) => account.with(accessToken).logout()],
      ['suspending', (account) => account.suspend()],
    ])('cannot refresh past %s', async (_case, end) => {
      for (let i = 0; i < 4; i += 1) {
        const account = await createAccount();
        const tokens = await account.signIn();
        const [refreshed] = await Promise.all([
          account.refresh(tokens.refreshToken),
          end(account, tokens),
        ]);
        // Either may come first. Nothing works afterwards in both cases.
        if (refreshed.status === 200) await expectEnded(account, refreshed.body);
        await expectEnded(account, tokens);
        expect(usableTokens(await account.getSession(tokens.sessionId))).toEqual([]);
      }
    });
  });

  describe('ending sessions', () => {
    it('signing out ends the current session at once, and no other', async () => {
      const account = await createAccount();
      const [current, other] = [await account.signIn(), await account.signIn()];
      // Now it is cached as valid.
      expect((await account.with(current.accessToken).me()).status).toBe(200);

      expect((await account.with(current.accessToken).logout()).status).toBe(204);

      await expectEnded(account, current);
      expect((await account.with(other.accessToken).me()).status).toBe(200);
      expect(await account.getSession(current.sessionId)).toMatchObject({
        revokedReason: 'SIGNED_OUT',
      });
    });

    it('ends one of several sessions, repeatedly without effect', async () => {
      const account = await createAccount();
      const [current, other] = [await account.signIn(), await account.signIn()];
      const client = account.with(current.accessToken);
      expect((await account.with(other.accessToken).me()).status).toBe(200);

      expect((await client.revoke(other.sessionId.toUpperCase())).status).toBe(204);
      const { revokedAt } = await account.getSession(other.sessionId);
      expect((await client.revoke(other.sessionId)).status).toBe(204);

      expect((await account.getSession(other.sessionId)).revokedAt).toEqual(revokedAt);
      await expectEnded(account, other);
      expect((await client.me()).status).toBe(200);
      const events = typesOf(await account.eventsOf(other.sessionId));
      expect(events.filter((type) => type === `${prefix}.session_revoked`)).toHaveLength(1);
    });

    it('ends all sessions, including the current one', async () => {
      const account = await createAccount();
      const signedIn = [await account.signIn(), await account.signIn(), await account.signIn()];
      const res = await account.with(signedIn[0].accessToken).revokeAll();
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ revokedSessions: 3 });
      for (const tokens of signedIn) await expectEnded(account, tokens);
      // Signing in again works.
      expect((await account.login()).status).toBe(200);
    });

    it('is not possible for sessions of someone else', async () => {
      const [a, b] = await Promise.all([createAccount(), createAccount()]);
      const [mine, theirs] = [await a.signIn(), await b.signIn()];
      const client = a.with(mine.accessToken);
      const missing = await client.revoke(randomUUID());
      const refused = await client.revoke(theirs.sessionId);
      expect(refused.status).toBe(404);
      expect(describeRefusal(refused)).toEqual(describeRefusal(missing));
      expect((await client.revoke('nonsense')).status).toBe(400);
      await client.revokeAll();
      expect((await b.with(theirs.accessToken).me()).status).toBe(200);
      expect((await b.refresh(theirs.refreshToken)).status).toBe(200);
    });

    it('happens on suspension, and is not undone by reactivation', async () => {
      const account = await createAccount();
      const tokens = await account.signIn();
      expect((await account.with(tokens.accessToken).me()).status).toBe(200);
      await account.suspend();
      await expectEnded(account, tokens);
      await account.reactivate();
      await expectEnded(account, tokens);
      expect(await account.getSession(tokens.sessionId)).toMatchObject({
        revokedReason: 'ACCOUNT_SUSPENDED',
      });
      expect((await account.login()).status).toBe(200);
    });
  });

  describe('listing', () => {
    it('shows the own sessions, without tokens or network details', async () => {
      const [account, other] = await Promise.all([createAccount(), createAccount()]);
      const address = randomAddress();
      const first = (await account.login(address)).body;
      await account.sessions.update({
        where: { id: first.sessionId },
        data: {
          userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
        },
      });
      const [expired, ended, current] = [
        await account.signIn(),
        await account.signIn(),
        await account.signIn(),
      ];
      await other.signIn();
      await account.sessions.update({
        where: { id: expired.sessionId },
        data: { createdAt: minutesFromNow(-120), idleExpiresAt: minutesFromNow(-1) },
      });
      const client = account.with(current.accessToken);
      await client.revoke(ended.sessionId);

      const res = await client.list();
      expect(res.status).toBe(200);
      sessionPageResponse.parse(res.body);
      expect(res.body.data.map(({ id, status, isCurrent }) => [id, status, isCurrent])).toEqual([
        [current.sessionId, 'ACTIVE', true],
        [ended.sessionId, 'REVOKED', false],
        [expired.sessionId, 'EXPIRED', false],
        [first.sessionId, 'ACTIVE', false],
      ]);
      expect(res.body.data.at(-1).device).toEqual({
        browser: 'Safari',
        operatingSystem: 'macOS',
        type: 'desktop',
      });
      expect(res.text).not.toMatch(/2001:db8|Mozilla|hash|token|familyId/i);

      for (const [status, ids] of [
        ['ACTIVE', [current.sessionId, first.sessionId]],
        ['REVOKED', [ended.sessionId]],
        ['EXPIRED', [expired.sessionId]],
      ]) {
        const { body } = await client.list(`?status=${status}`);
        expect(body.data.map(({ id }) => id)).toEqual(ids);
      }
      const page = await client.list('?limit=3');
      const rest = await client.list(`?limit=3&cursor=${page.body.nextCursor}`);
      expect(rest.body.data.map(({ id }) => id)).toEqual([first.sessionId]);
      expect(rest.body.nextCursor).toBeNull();
      expect((await client.list('?userId=x')).status).toBe(400);
    });

    it('records activity, at most every 5 minutes', async () => {
      const account = await createAccount();
      const { accessToken, sessionId } = await account.signIn();
      const lastActivityAt = minutesFromNow(-6);
      await account.sessions.update({ where: { id: sessionId }, data: { lastActivityAt } });
      await account.with(accessToken).me();
      const after = (await account.getSession(sessionId)).lastActivityAt;
      expect(Date.now() - after).toBeLessThan(10_000);
    });
  });

  it('refuses access tokens that name no session, or that of someone else', async () => {
    const [a, b] = await Promise.all([createAccount(), createAccount()]);
    const theirs = await b.signIn();
    const issue = (sessionId) => {
      const input = { ...a.owner, sessionId, notAfter: minutesFromNow(5) };
      return a.owner.userId
        ? api.accessTokens.issueForUser(input)
        : api.accessTokens.issueForEndUser(input);
    };
    for (const id of [randomUUID(), theirs.sessionId]) {
      const { accessToken } = await issue(id);
      expect((await a.with(accessToken).me()).status).toBe(401);
    }
    expect((await b.with(theirs.accessToken).me()).status).toBe(200);
  });
});

describe('the two kinds of sessions', () => {
  it('never accept the tokens of the other', async () => {
    const [user, endUser] = await Promise.all([
      domains.user.createAccount(),
      domains.endUser.createAccount(),
    ]);
    const [userTokens, endUserTokens] = [await user.signIn(), await endUser.signIn()];

    for (const [account, tokens] of [
      [user, endUserTokens],
      [endUser, userTokens],
    ]) {
      expect((await account.refresh(tokens.refreshToken)).status).toBe(401);
      const client = account.with(tokens.accessToken);
      const responses = await Promise.all([
        client.me(),
        client.list(),
        client.logout(),
        client.revokeAll(),
        client.revoke(tokens.sessionId),
      ]);
      expect(statusesOf(responses)).toEqual(Array(5).fill(401));
    }
    expect((await user.with(userTokens.accessToken).revoke(endUserTokens.sessionId)).status).toBe(
      404,
    );
    // The attempts have not used up or ended anything.
    expect((await user.refresh(userTokens.refreshToken)).status).toBe(200);
    expect((await endUser.refresh(endUserTokens.refreshToken)).status).toBe(200);
  });
});

describe('end-user sessions and applications', () => {
  /** The same end user, signed in to two applications of the organization. */
  async function signInTwice() {
    const first = await domains.endUser.createAccount();
    const { organizationId } = first.owner;
    const application = await api.create.application({ organizationId });
    const second = {
      ...first,
      authPath: `${first.organization.path}/applications/${application.id}/auth`,
    };
    const firstTokens = await first.signIn();
    const email = (await first.with(firstTokens.accessToken).me()).body.email;
    const res = await api
      .asStranger()
      .post(`${second.authPath}/login`, { email, password: 'correct horse battery staple' });
    return { first, second, firstTokens, secondTokens: res.body, application };
  }
  const refreshAt = ({ authPath }, refreshToken) =>
    api.asStranger().post(`${authPath}/refresh`, { refreshToken });

  it('are separate for each application', async () => {
    const { first, second, firstTokens, secondTokens } = await signInTwice();
    // Not even as reuse: a token means nothing at another application.
    expect((await refreshAt(second, firstTokens.refreshToken)).status).toBe(401);
    expect((await first.eventsOf(firstTokens.sessionId)).length).toBe(1);

    const client = first.with(firstTokens.accessToken);
    const { body } = await client.list();
    expect(body.data.map(({ id }) => id)).toEqual([firstTokens.sessionId]);
    expect((await client.revoke(secondTokens.sessionId)).status).toBe(404);
    expect((await client.revokeAll()).body).toEqual({ revokedSessions: 1 });
    expect((await refreshAt(second, secondTokens.refreshToken)).status).toBe(200);
  });

  it('cannot be refreshed through another organization', async () => {
    const [a, b] = await Promise.all([
      domains.endUser.createAccount(),
      domains.endUser.createAccount(),
    ]);
    const { refreshToken } = await a.signIn();
    expect((await refreshAt(b, refreshToken)).status).toBe(401);
    const mixed = `${b.organization.path}/applications/${a.owner.applicationId}/auth`;
    expect((await refreshAt({ authPath: mixed }, refreshToken)).status).toBe(404);
    expect((await a.refresh(refreshToken)).status).toBe(200);
  });

  it('stop working while the application is disabled', async () => {
    const { first, second, firstTokens, secondTokens, application } = await signInTwice();
    await api.db.application.update({
      where: { id: application.id },
      data: { status: 'DISABLED' },
    });
    const client = api.withToken(secondTokens.accessToken);
    expect((await client.get(`${second.authPath}/me`)).status).toBe(401);
    expect((await refreshAt(second, secondTokens.refreshToken)).status).toBe(404);
    expect((await first.with(firstTokens.accessToken).me()).status).toBe(200);
  });

  it('end when the organization is deactivated, and stay ended if it is restored', async () => {
    const account = await domains.endUser.createAccount();
    const tokens = await account.signIn();
    const { organizationId: id, applicationId } = account.owner;
    // An organization with active applications cannot be deactivated.
    const setStatus = (status) =>
      api.db.application.update({ where: { id: applicationId }, data: { status } });
    await setStatus('DISABLED');
    const res = await api.as(account.organization.owner).delete(account.organization.path);
    expect(res.status).toBe(204);
    await setStatus('ACTIVE');
    await api.db.organization.update({
      where: { id },
      data: { deletedAt: null, status: 'ACTIVE' },
    });

    expect((await account.with(tokens.accessToken).me()).status).toBe(401);
    expect((await account.refresh(tokens.refreshToken)).status).toBe(401);
    expect(await account.getSession(tokens.sessionId)).toMatchObject({
      revokedReason: 'ORGANIZATION_DEACTIVATED',
    });
    expect(await api.auditEvents(id, 'organization.deactivated')).toMatchObject([
      { metadata: { revokedEndUserSessions: 1 } },
    ]);
  });

  it('end when the end user is deleted', async () => {
    const account = await domains.endUser.createAccount();
    const tokens = await account.signIn();
    await api.as(account.organization.owner).delete(account.endUserPath);
    expect((await account.with(tokens.accessToken).me()).status).toBe(401);
    expect((await account.refresh(tokens.refreshToken)).status).toBe(401);
  });

  it('are not created by registering', async () => {
    const { sessions, owner } = await domains.endUser.createAccount();
    expect(await sessions.count({ where: owner })).toBe(0);
  });

  it('do not show up as events of an administrative user', async () => {
    const account = await domains.endUser.createAccount();
    const { accessToken } = await account.signIn();
    await account.with(accessToken).revokeAll();
    const events = await api.auditEvents(account.owner.organizationId);
    const own = events.filter(({ metadata }) => metadata?.endUserId === account.owner.endUserId);
    expect(typesOf(own).sort()).toEqual([
      'end_user.all_sessions_revoked',
      'end_user.session_created',
    ]);
    expect(own.every(({ actorUserId }) => actorUserId === null)).toBe(true);
  });
});

describe('administrative sessions', () => {
  it('end when an operator sets a new password', async () => {
    const account = await domains.user.createAccount();
    const tokens = await account.signIn();
    expect((await account.with(tokens.accessToken).me()).status).toBe(200);
    await account.accounts.setPassword({
      email: account.email,
      password: 'an entirely new phrase',
    });
    expect((await account.with(tokens.accessToken).me()).status).toBe(401);
    expect((await account.refresh(tokens.refreshToken)).status).toBe(401);
    expect(await account.getSession(tokens.sessionId)).toMatchObject({
      revokedReason: 'PASSWORD_CHANGED',
    });
  });

  it('are recorded when an operator suspends or reactivates the account', async () => {
    const { accounts, email, owner, signIn, ...account } = await domains.user.createAccount();
    await signIn.call({ login: account.login });
    await accounts.suspend({ email });
    await expect(accounts.suspend({ email })).rejects.toMatchObject({
      code: 'INVALID_STATUS_CHANGE',
    });
    await accounts.reactivate({ email });
    const events = await api.db.auditEvent.findMany({
      where: {
        resourceId: owner.userId,
        eventType: { in: ['user.suspended', 'user.reactivated'] },
      },
      orderBy: { id: 'asc' },
    });
    expect(events).toMatchObject([
      { eventType: 'user.suspended', metadata: { revokedSessions: 1 } },
      { eventType: 'user.reactivated', metadata: { source: 'command-line' } },
    ]);
  });

  it('continue when the person leaves an organization, which loses access at once', async () => {
    const { path, owner, addMember } = await api.createOrganization();
    const { user, membershipId } = await addMember('viewer');
    const client = api.as(user);
    expect((await client.get(path)).status).toBe(200);
    await api.as(owner).delete(`${path}/members/${membershipId}`);
    expect((await client.get(path)).status).toBe(404);
    expect((await client.get('/auth/me')).status).toBe(200);
  });
});
