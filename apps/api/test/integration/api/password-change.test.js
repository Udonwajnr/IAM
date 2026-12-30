import { codeFor, setupCodeFor } from '../support/mfa.js';
import { createSessionDomains, PASSWORD } from '../support/session-domains.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const { user } = createSessionDomains(() => api);
const NEW_PASSWORD = 'a different long passphrase';

const change = ({ accessToken }, body) =>
  api.withToken(accessToken).post('/auth/password', {
    currentPassword: PASSWORD,
    newPassword: NEW_PASSWORD,
    ...body,
  });
const loginWith = (account, password) =>
  api.asStranger().post('/auth/login', { email: account.email, password, tokenTransport: 'body' });
const eventsOf = async ({ owner }, eventType) =>
  api.db.auditEvent.findMany({ where: { resourceId: owner.userId, eventType } });

it('replaces the password and ends every other session', async () => {
  const account = await user.createAccount();
  const [other, current] = [await account.signIn(), await account.signIn()];
  const res = await change(current);
  expect([res.status, res.text]).toEqual([204, '']);
  expect((await account.with(current.accessToken).me()).status).toBe(200);
  expect((await account.with(other.accessToken).me()).status).toBe(401);
  expect((await account.refresh(other.refreshToken)).status).toBe(401);
  expect((await account.login()).status).toBe(401);
  expect((await loginWith(account, NEW_PASSWORD)).status).toBe(200);
  const events = await eventsOf(account, 'user.password_changed');
  expect(events).toMatchObject([
    { actorUserId: account.owner.userId, metadata: { revokedSessions: 1 } },
  ]);
  expect(JSON.stringify(events)).not.toMatch(/passphrase|staple/);
});

it('changes nothing when the current password is wrong, and records the attempt', async () => {
  const account = await user.createAccount();
  const session = await account.signIn();
  const res = await change(session, { currentPassword: 'not the current password' });
  expect(res.status).toBe(400);
  expect(res.body.error.details).toMatchObject([{ path: 'currentPassword' }]);
  expect((await account.login()).status).toBe(200);
  expect(await eventsOf(account, 'user.password_change_failed')).toMatchObject([
    { outcome: 'FAILURE', metadata: { reason: 'WRONG_PASSWORD' } },
  ]);
});

it.each([['too short'], ['x'.repeat(2000)]])('refuses an unacceptable password', async (weak) => {
  const account = await user.createAccount();
  const res = await change(await account.signIn(), { newPassword: weak });
  expect(res.status).toBe(400);
  expect(res.body.error.details[0].path).toBe('newPassword');
  expect(JSON.stringify(res.body)).not.toContain(weak);
  expect((await account.login()).status).toBe(200);
});

it('needs a recent sign-in', async () => {
  const account = await user.createAccount();
  const session = await account.signIn();
  await api.db.session.update({
    where: { id: session.sessionId },
    data: { authenticatedAt: new Date(Date.now() - 3_600_000) },
  });
  const res = await change(session);
  expect([res.status, res.body.error.code]).toEqual([403, 'STEP_UP_REQUIRED']);
  expect((await account.login()).status).toBe(200);
});

it('needs the second factor when there is one, and ends sign-ins that wait for it', async () => {
  const account = await user.createAccount();
  const session = await account.signIn();
  const client = api.withToken(session.accessToken);
  const { secret } = (await client.post('/auth/mfa/enroll/totp')).body;
  const confirmed = await client.post('/auth/mfa/enroll/totp/verify', {
    totpCode: setupCodeFor(secret),
  });
  expect(confirmed.status).toBe(200);
  await api.db.session.update({
    where: { id: session.sessionId },
    data: { mfaVerifiedAt: new Date(Date.now() - 3_600_000) },
  });
  expect((await change(session)).body.error.code).toBe('STEP_UP_REQUIRED');

  const { challengeToken } = (await client.post('/auth/mfa/step-up')).body;
  const pending = (await account.login()).body.mfa;
  expect(pending.step).toBe('VERIFY');
  const totpCode = codeFor(secret);
  const verified = await client.post('/auth/mfa/step-up/verify', { challengeToken, totpCode });
  expect(verified.status).toBe(200);
  expect((await change(session)).status).toBe(204);

  // Whoever started that sign-in knew only the old password.
  const waiting = await api.db.userMfaChallenge.findMany({
    where: { userId: account.owner.userId, purpose: { not: 'STEP_UP' }, consumedAt: null },
  });
  expect(waiting).toEqual([]);
});

it('lets only one of two simultaneous changes through', async () => {
  const account = await user.createAccount();
  const session = await account.signIn();
  const responses = await Promise.all([
    change(session, { newPassword: `${NEW_PASSWORD} one` }),
    change(session, { newPassword: `${NEW_PASSWORD} two` }),
  ]);
  expect(statusesOf(responses)[0]).toBe(204);
  expect(responses.filter(({ status }) => status === 204)).toHaveLength(1);
});

it('is not for end users, strangers or endless guessing', async () => {
  const { endUser } = createSessionDomains(() => api);
  const other = await (await endUser.createAccount()).signIn();
  expect((await change(other)).status).toBe(401);
  expect((await api.asStranger().post('/auth/password', {})).status).toBe(401);

  const account = await user.createAccount();
  const session = await account.signIn();
  let last;
  for (let attempt = 0; attempt < 30 && last?.status !== 429; attempt += 1) {
    last = await change(session, { currentPassword: 'not the current password' });
  }
  expect(last.status).toBe(429);
});
