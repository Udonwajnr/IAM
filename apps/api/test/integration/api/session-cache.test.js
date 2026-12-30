import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { createSessionCache } from '../../../src/infrastructure/session-cache.js';
import { userSessionCacheKey } from '../../../src/modules/sessions/session.repository.js';
import { minutesFromNow } from '../support/fixtures.js';
import { createSessionDomains } from '../support/session-domains.js';
import { createTestApi } from '../support/test-api.js';

const silent = pino({ level: 'silent' });

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const newKey = () => `test:session:${randomUUID()}`;

describe('the session cache', () => {
  it('forgets a valid session after 30 seconds, or when it expires', async () => {
    const [long, short, past] = [newKey(), newKey(), newKey()];
    await api.sessionCache.rememberValid(long, minutesFromNow(60));
    await api.sessionCache.rememberValid(short, new Date(Date.now() + 5000));
    await api.sessionCache.rememberValid(past, minutesFromNow(-1));
    expect(await api.sessionCache.get(long)).toEqual({ isValid: true });
    expect(await api.redis.pTTL(long)).toBeGreaterThan(25_000);
    expect(await api.redis.pTTL(long)).toBeLessThanOrEqual(30_000);
    expect(await api.redis.pTTL(short)).toBeLessThanOrEqual(5000);
    expect(await api.sessionCache.get(past)).toBeNull();
  });

  it('lets no late reader replace a revocation', async () => {
    const key = newKey();
    await api.sessionCache.markRevoked([key]);
    await api.sessionCache.rememberValid(key, minutesFromNow(60));
    expect(await api.sessionCache.get(key)).toEqual({ isValid: false });
    // Longer than an access token can live.
    expect(await api.redis.ttl(key)).toBeGreaterThan(3600);
  });

  it('treats an entry it cannot read, or that has expired, as unknown', async () => {
    const key = newKey();
    for (const value of ['nonsense', String(Date.now() - 1), '']) {
      await api.redis.set(key, value, { expiration: { type: 'EX', value: 60 } });
      expect(await api.sessionCache.get(key)).toBeNull();
    }
  });

  it('marks more sessions than fit in one batch', async () => {
    const keys = Array.from({ length: 1100 }, newKey);
    await api.sessionCache.markRevoked(keys);
    const values = await api.redis.mGet(keys);
    expect(values.every((value) => value === 'revoked')).toBe(true);
    await api.redis.del(keys);
  });

  it('gives no answer in time when Redis hangs', async () => {
    const hanging = createSessionCache({
      redis: { get: () => new Promise(() => {}) },
      logger: silent,
    });
    const start = Date.now();
    expect(await hanging.get('key')).toBeNull();
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe('checking sessions through the cache', () => {
  const { user, endUser } = createSessionDomains(() => api);

  it('publishes a revocation only when it is committed', async () => {
    const account = await user.createAccount();
    const { accessToken, sessionId } = await account.signIn();
    await account.with(accessToken).me();
    const key = userSessionCacheKey({ id: sessionId });
    await expect(
      api.store.transaction(async (tx) => {
        await tx.sessions.revokeForUser({ ...account.owner, reason: 'PASSWORD_CHANGED' });
        throw new Error('Later step failed');
      }),
    ).rejects.toThrow('Later step failed');
    expect(await api.sessionCache.get(key)).toEqual({ isValid: true });
    expect((await account.with(accessToken).me()).status).toBe(200);
  });

  it('asks PostgreSQL again after the entry expired', async () => {
    const account = await user.createAccount();
    const { accessToken, sessionId } = await account.signIn();
    await account.with(accessToken).me();
    // Behind the back of the application, so the cache was not told.
    await account.sessions.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
    await api.redis.del(userSessionCacheKey({ id: sessionId }));
    expect((await account.with(accessToken).me()).status).toBe(401);
  });

  it.each([
    ['administrative users', user],
    ['end users', endUser],
  ])('works without Redis for %s: PostgreSQL decides', async (_case, { createAccount }) => {
    const main = api;
    const down = async () => {
      throw new Error('The client is closed');
    };
    api = await createTestApi({
      cacheRedis: {
        get: down,
        set: down,
        multi: () => ({ set() {}, exec: down }),
      },
    });
    try {
      const account = await createAccount();
      const [current, other] = [await account.signIn(), await account.signIn()];
      const client = account.with(current.accessToken);
      expect((await client.me()).status).toBe(200);
      expect((await account.with(other.accessToken).logout()).status).toBe(204);
      expect((await account.with(other.accessToken).me()).status).toBe(401);
      expect((await account.refresh(other.refreshToken)).status).toBe(401);
      expect((await account.refresh(current.refreshToken)).status).toBe(200);
      expect((await client.me()).status).toBe(200);
    } finally {
      await api.close();
      api = main;
    }
  });
});
