import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createLogger } from '../../../src/lib/logger.js';
import { createAccessTokens } from '../../../src/modules/authentication/access-tokens.js';
import { createAuthenticationService } from '../../../src/modules/authentication/authentication.service.js';
import { loginResponse } from '../../../src/modules/authentication/authentication.schemas.js';
import { createPasswordHasher } from '../../../src/modules/authentication/password-hasher.js';
import { createPasswordPolicy } from '../../../src/modules/authentication/password-policy.js';
import { userSessions } from '../../../src/modules/sessions/session-domains.js';
import { createSessionService } from '../../../src/modules/sessions/session.service.js';
import { createUserAccountService } from '../../../src/modules/users/user-account.service.js';
import {
  createTestApi,
  randomAddress,
  TEST_HASH_COST,
  TEST_LIFETIMES,
} from '../support/test-api.js';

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

/** An account made the way an operator makes one. */
async function createAccount(data) {
  const email = `${randomUUID()}@example.com`;
  const { userId } = await accounts.create({ email, password: PASSWORD, name: 'Ada' });
  if (data) await api.db.user.update({ where: { id: userId }, data });
  return { id: userId, email };
}

const login = (body, address) => api.asStranger(address).post('/auth/login', body);
const eventsOf = (resourceId, eventType) =>
  api.db.auditEvent.findMany({ where: { resourceId, eventType } });

/** The parts of an error response that could tell two failures apart. */
const describeFailure = ({ status, body, headers }) => ({
  status,
  error: { ...body.error, requestId: null },
  headerNames: Object.keys(headers).sort(),
  authenticate: headers['www-authenticate'],
});

describe('login', () => {
  it('returns a token that works, and records it', async () => {
    const account = await createAccount();
    const res = await login({ email: ` ${account.email.toUpperCase()}`, password: PASSWORD });

    expect(res.status).toBe(200);
    // Strict, so any other property would fail here.
    loginResponse.parse(res.body);
    expect(res.body).toMatchObject({
      tokenType: 'Bearer',
      expiresIn: 900,
      user: { id: account.id, email: account.email, identities: [{ provider: 'local' }] },
    });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).not.toMatch(/argon2|passwordHash/);

    const signedIn = api.withToken(res.body.accessToken);
    const me = await signedIn.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toEqual(res.body.user);
    // Phase 2 works with the same token.
    expect((await signedIn.post('/organizations', { name: 'Example' })).status).toBe(201);

    const [event, ...others] = await eventsOf(account.id, 'user.login_succeeded');
    expect(others).toEqual([]);
    expect(event).toMatchObject({ actorUserId: account.id, organizationId: null });
  });

  it('answers every failure in the same way, and records the reason', async () => {
    const [active, suspended, deleted] = await Promise.all([
      createAccount(),
      createAccount({ status: 'SUSPENDED' }),
      createAccount({ deletedAt: new Date() }),
    ]);
    const withoutPassword = await api.create.user();
    const cases = [
      [active, 'wrong password here', 'WRONG_PASSWORD'],
      [suspended, 'wrong password here', 'WRONG_PASSWORD'],
      [suspended, PASSWORD, 'ACCOUNT_INACTIVE'],
      [deleted, PASSWORD, 'ACCOUNT_INACTIVE'],
      [withoutPassword, PASSWORD, 'NO_PASSWORD'],
    ];
    const address = randomAddress();
    const unknown = await login(
      { email: `${randomUUID()}@example.com`, password: PASSWORD },
      address,
    );
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');

    for (const [{ id, email }, password, reason] of cases) {
      const res = await login({ email, password });
      expect(describeFailure(res)).toEqual(describeFailure(unknown));
      const events = await eventsOf(id, 'user.login_failed');
      expect(events.at(-1)).toMatchObject({ actorUserId: null, metadata: { reason } });
      expect(JSON.stringify(events)).not.toContain(email);
    }
    const unknownEvents = await api.db.auditEvent.findMany({
      where: { ipAddress: address, eventType: 'user.login_failed' },
    });
    expect(unknownEvents).toMatchObject([
      { resourceId: null, metadata: { reason: 'UNKNOWN_ACCOUNT' } },
    ]);
  });

  it('does not sign in an end user', async () => {
    const { id, path, owner } = await api.createOrganization();
    const application = await api.create.application({ organizationId: id });
    const email = `${randomUUID()}@customer.example`;
    const registered = await api
      .asStranger()
      .post(`${path}/applications/${application.id}/auth/register`, { email, password: PASSWORD });
    expect(registered.status).toBe(201);
    expect((await login({ email, password: PASSWORD })).status).toBe(401);
    expect(owner.email).not.toBe(email);
  });

  it.each([
    {},
    { email: 'a@example.com' },
    { email: 'a@example.com', password: '' },
    { email: 'a@example.com', password: 'x'.repeat(257) },
    { email: 'a@example.com', password: ['x'] },
    { email: { contains: '@' }, password: PASSWORD },
    { email: 'a@example.com', password: PASSWORD, userId: randomUUID() },
  ])('rejects malformed input %#', async (body) => {
    const res = await login(body);
    expect(res.status).toBe(400);
    expect(res.text).not.toContain(PASSWORD);
  });

  it('upgrades a hash that was made with older settings', async () => {
    const account = await createAccount();
    const old = await createPasswordHasher({ ...TEST_HASH_COST, iterations: 3 }).hash(PASSWORD);
    const where = { identity: { userId: account.id } };
    await api.db.userPasswordCredential.updateMany({ where, data: { passwordHash: old } });
    const getHash = async () =>
      (await api.db.userPasswordCredential.findFirst({ where })).passwordHash;

    await login({ email: account.email, password: 'wrong password here' });
    expect(await getHash()).toBe(old);
    expect((await login({ email: account.email, password: PASSWORD })).status).toBe(200);
    expect(await getHash()).toContain('t=2');
    expect((await login({ email: account.email, password: PASSWORD })).status).toBe(200);
  });
});

it.each([
  ['suspended', ({ email }) => accounts.suspend({ email })],
  [
    'given a new password',
    ({ email }) => accounts.setPassword({ email, password: `${PASSWORD}!` }),
  ],
])('refuses an account that is %s while its password is checked', async (_case, change) => {
  const account = await createAccount();
  const verify = async (...args) => {
    const result = await api.passwordHasher.verify(...args);
    await change(account);
    return result;
  };
  const { login: signIn } = createAuthenticationService({
    store: api.store,
    passwordHasher: { verify },
    sessionService: createSessionService({
      store: api.store,
      accessTokens: api.accessTokens,
      cache: api.sessionCache,
      domain: userSessions,
      lifetimes: TEST_LIFETIMES.user,
    }),
  });
  await expect(
    signIn({ email: account.email, password: PASSWORD, request: {} }),
  ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  expect(await eventsOf(account.id, 'user.login_succeeded')).toEqual([]);
  expect(await api.db.session.count({ where: { userId: account.id } })).toBe(0);
});

describe('access tokens', () => {
  const getMe = (token) => api.withToken(token).get('/auth/me');

  it('are rejected when missing, malformed, expired or signed by someone else', async () => {
    const { id: userId } = await createAccount();
    const { id: sessionId, expiresAt: notAfter } = await api.create.session({ userId });
    const issue = async (options) =>
      (
        await (
          await createAccessTokens({ ...api.tokenOptions, ...options })
        ).issueForUser({ userId, sessionId, notAfter })
      ).accessToken;
    const other = await createTestApi();
    const { privateKey } = other.tokenOptions;
    await other.close();

    expect((await getMe(await issue({}))).status).toBe(200);
    for (const token of [
      null,
      'nonsense',
      await issue({ ttlSeconds: -1 }),
      await issue({ privateKey }),
      await issue({ issuer: 'https://evil.example' }),
    ]) {
      const res = await getMe(token);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
      expect(res.headers['www-authenticate']).toBe('Bearer');
    }
  });

  it('stop working as soon as the account is suspended', async () => {
    const account = await createAccount();
    const { body } = await login({ email: account.email, password: PASSWORD });
    await api.db.user.update({ where: { id: account.id }, data: { status: 'SUSPENDED' } });
    expect((await getMe(body.accessToken)).status).toBe(401);
  });
});

describe('protection against guessing', () => {
  const attempt = (email, address) => login({ email, password: 'wrong password here' }, address);

  it('limits one client on one account, whether or not it exists', async () => {
    const { email } = await createAccount();
    for (const target of [email, `${randomUUID()}@example.com`]) {
      const address = randomAddress();
      const statuses = await Promise.all(
        Array.from({ length: 12 }, async () => (await attempt(target, address)).status),
      );
      expect(statuses.filter((status) => status === 401)).toHaveLength(10);
      expect(statuses.filter((status) => status === 429)).toHaveLength(2);
    }
  });

  it('does not lock out the owner, who connects from elsewhere', async () => {
    const { email } = await createAccount();
    const address = randomAddress();
    for (let i = 0; i < 11; i += 1) await attempt(email, address);

    const blocked = await login({ email, password: PASSWORD }, address);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // Another address in the same IPv6 network is the same client.
    const neighbour = address.replace('::1', '::2');
    expect((await login({ email, password: PASSWORD }, neighbour)).status).toBe(429);
    expect((await login({ email, password: PASSWORD })).status).toBe(200);
  });

  it('limits one client across accounts, and one account across clients', async () => {
    const counted = [];
    const limited = await createTestApi({
      rateLimiter: {
        async consume({ key, limit, windowSeconds }) {
          counted.push([key, limit, windowSeconds]);
          return { allowed: true };
        },
      },
    });
    try {
      const body = { email: 'ada@example.com', password: 'wrong password here' };
      await limited.asStranger('203.0.113.1').post('/auth/login', body);
      await limited.asStranger('203.0.113.2').post('/auth/login', body);
    } finally {
      await limited.close();
    }
    const [source, sourceAccount, account, source2, sourceAccount2, account2] = counted;
    expect(source.slice(1)).toEqual([60, 900]);
    expect(sourceAccount.slice(1)).toEqual([10, 900]);
    expect(account.slice(1)).toEqual([100, 3600]);
    expect(source2[0]).not.toBe(source[0]);
    expect(sourceAccount2[0]).not.toBe(sourceAccount[0]);
    expect(account2).toEqual(account);
    expect(JSON.stringify(counted)).not.toMatch(/ada@|203\.0/);
  });

  it('refuses to check passwords while Redis is down', async () => {
    const { email } = await createAccount();
    const degraded = await createTestApi({
      rateLimiter: {
        consume: async () => {
          throw new Error('The client is closed');
        },
      },
    });
    try {
      const res = await degraded.asStranger().post('/auth/login', { email, password: PASSWORD });
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      await degraded.close();
    }
  });
});

it('keeps passwords, hashes and tokens out of the logs', async () => {
  let output = '';
  const destination = new Writable({
    write(chunk, _encoding, done) {
      output += chunk;
      done();
    },
  });
  const logged = await createTestApi({ logger: createLogger({ level: 'trace' }, destination) });
  try {
    const { email } = await createAccount();
    const wrong = 'another wrong password';
    const stranger = logged.asStranger();
    const ok = await stranger.post('/auth/login', { email, password: PASSWORD });
    await stranger.post('/auth/login', { email, password: wrong });
    await stranger.post('/auth/login', { email, password: PASSWORD, extra: PASSWORD });
    await logged.withToken(ok.body.accessToken).get('/auth/me');

    expect(ok.status).toBe(200);
    expect(output).toContain('/api/v1/auth/login');
    for (const secret of [PASSWORD, wrong, ok.body.accessToken, email, 'argon2']) {
      expect(output).not.toContain(secret);
    }
  } finally {
    await logged.close();
  }
});

describe('accounts made by an operator', () => {
  it('store only a hash, and start unverified unless stated', async () => {
    const { id } = await createAccount();
    const user = await api.db.user.findUnique({
      where: { id },
      include: { identities: { include: { passwordCredential: true } } },
    });
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.identities).toHaveLength(1);
    expect(user.identities[0].passwordCredential.passwordHash).toMatch(/^\$argon2id\$/);
    expect(JSON.stringify(user)).not.toContain(PASSWORD);
    expect(await eventsOf(id, 'user.created')).toMatchObject([
      { actorUserId: null, metadata: { source: 'command-line' } },
    ]);
  });

  it('are refused for a taken email or a weak password', async () => {
    const { email } = await createAccount();
    await expect(accounts.create({ email, password: PASSWORD })).rejects.toMatchObject({
      code: 'EMAIL_TAKEN',
    });
    await expect(
      accounts.create({ email: `${randomUUID()}@example.com`, password: 'short' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('can be given a new password, also when they had none', async () => {
    const replacement = 'a completely different phrase';
    for (const { id, email } of [await createAccount(), await api.create.user()]) {
      await accounts.setPassword({ email, password: replacement });
      expect((await login({ email, password: PASSWORD })).status).toBe(401);
      expect((await login({ email, password: replacement })).status).toBe(200);
      expect(await eventsOf(id, 'user.password_set')).toHaveLength(1);
    }
    await expect(
      accounts.setPassword({ email: 'nobody@example.com', password: PASSWORD }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
