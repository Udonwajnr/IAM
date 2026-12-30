import { randomUUID } from 'node:crypto';
import { END_USER_SESSION_EVENTS } from '../../../src/modules/audit/audit-events.js';
import { endUserSessionResponse } from '../../../src/modules/end-users/end-user.schemas.js';
import { createSessionDomains } from '../support/session-domains.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const { endUser } = createSessionDomains(() => api);

/** An end user with two sessions, and the organization's owner. */
async function createSignedIn() {
  const account = await endUser.createAccount();
  const [first, second] = [await account.signIn(), await account.signIn()];
  return {
    account,
    first,
    second,
    path: `${account.endUserPath}/sessions`,
    owner: api.as(account.organization.owner),
  };
}

it('lists the sessions of an end user with their application', async () => {
  const { account, first, second, path, owner } = await createSignedIn();
  const res = await owner.get(path);
  expect(res.status).toBe(200);
  expect(res.body.data.map(({ id }) => id).sort()).toEqual(
    [first.sessionId, second.sessionId].sort(),
  );
  for (const session of res.body.data) {
    expect(endUserSessionResponse.safeParse(session).error).toBeUndefined();
    expect(session.application).toEqual({ id: account.owner.applicationId, name: 'Portal' });
  }
  const page = (await owner.get(`${path}?limit=1`)).body;
  const next = (await owner.get(`${path}?limit=1&cursor=${page.nextCursor}`)).body;
  expect(page.data[0].id).not.toBe(next.data[0].id);
});

it('ends one session at once, and only that one', async () => {
  const { account, first, second, path, owner } = await createSignedIn();
  // Its access token has been used, so it may be in the cache.
  expect((await account.with(first.accessToken).me()).status).toBe(200);
  expect((await owner.delete(`${path}/${first.sessionId}`)).status).toBe(204);
  expect((await account.with(first.accessToken).me()).status).toBe(401);
  expect((await account.refresh(first.refreshToken)).status).toBe(401);
  expect((await account.with(second.accessToken).me()).status).toBe(200);

  expect((await owner.delete(`${path}/${first.sessionId}`)).status).toBe(204);
  const events = (await account.eventsOf(first.sessionId)).filter(
    ({ eventType }) => eventType === END_USER_SESSION_EVENTS.REVOKED,
  );
  expect(events).toMatchObject([
    {
      actorType: 'USER',
      actorUserId: account.organization.owner.id,
      metadata: { reason: 'REVOKED_BY_ADMINISTRATOR' },
    },
  ]);
  expect(await account.getSession(first.sessionId)).toMatchObject({
    revokedReason: 'REVOKED_BY_ADMINISTRATOR',
  });
});

it('ends every session', async () => {
  const { account, first, second, path, owner } = await createSignedIn();
  const res = await owner.post(`${path}/revoke-all`);
  expect([res.status, res.body]).toEqual([200, { revokedSessions: 2 }]);
  for (const { accessToken } of [first, second]) {
    expect((await account.with(accessToken).me()).status).toBe(401);
  }
  // They stay in the list as history.
  expect((await owner.get(`${path}?status=ACTIVE`)).body.data).toEqual([]);
  expect((await owner.get(`${path}?status=REVOKED`)).body.data).toHaveLength(2);
  // Signing in again is not prevented; that is what suspending is for.
  expect((await account.login()).status).toBe(200);
});

it('leaves nothing usable when a refresh happens at the same time', async () => {
  const { account, first, path, owner } = await createSignedIn();
  const [refreshed, revoked] = await Promise.all([
    account.refresh(first.refreshToken),
    owner.post(`${path}/revoke-all`),
  ]);
  expect(revoked.status).toBe(200);
  expect([200, 401]).toContain(refreshed.status);
  if (refreshed.status === 200) {
    expect((await account.refresh(refreshed.body.refreshToken)).status).toBe(401);
    expect((await account.with(refreshed.body.accessToken).me()).status).toBe(401);
  }
});

it('hides sessions of another organization or another end user', async () => {
  const [mine, other] = await Promise.all([createSignedIn(), createSignedIn()]);
  const foreign = other.account.owner.endUserId;
  const base = `${mine.account.organization.path}/end-users`;
  const responses = await Promise.all([
    mine.owner.get(`${base}/${foreign}/sessions`),
    mine.owner.post(`${base}/${foreign}/sessions/revoke-all`),
    mine.owner.delete(`${base}/${foreign}/sessions/${other.first.sessionId}`),
    mine.owner.delete(`${mine.path}/${other.first.sessionId}`),
    mine.owner.delete(`${mine.path}/${randomUUID()}`),
    mine.owner.get(other.path),
    mine.owner.post(`${other.path}/revoke-all`),
  ]);
  expect(new Set(statusesOf(responses))).toEqual(new Set([404]));
  expect((await other.account.with(other.first.accessToken).me()).status).toBe(200);
});

it('needs its own permission, and never accepts the token of an end user', async () => {
  const { account, first, path } = await createSignedIn();
  const { user } = await account.organization.addMemberWith([
    'end-users:read',
    'end-users:update',
    'end-users:suspend',
  ]);
  const member = api.as(user);
  expect((await member.get(path)).status).toBe(200);
  expect((await member.delete(`${path}/${first.sessionId}`)).status).toBe(403);
  expect((await member.post(`${path}/revoke-all`)).status).toBe(403);
  const self = api.withToken(first.accessToken);
  expect((await self.get(path)).status).toBe(401);
  expect((await self.post(`${path}/revoke-all`)).status).toBe(401);
  expect((await account.with(first.accessToken).me()).status).toBe(200);
});
