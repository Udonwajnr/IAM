import { createSecretKey, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { createApi } from '../../../src/api.js';
import { createApp } from '../../../src/app.js';
import { createDatabase } from '../../../src/infrastructure/database.js';
import { createOutboundFetch } from '../../../src/infrastructure/outbound-fetch.js';
import { createRateLimiter } from '../../../src/infrastructure/rate-limiter.js';
import { createRedis } from '../../../src/infrastructure/redis.js';
import { createSessionCache } from '../../../src/infrastructure/session-cache.js';
import { createStore } from '../../../src/infrastructure/store.js';
import { createSecretBox } from '../../../src/lib/secret-box.js';
import { createAccessTokens } from '../../../src/modules/authentication/access-tokens.js';
import { createPasswordHasher } from '../../../src/modules/authentication/password-hasher.js';
import { createPasswordPolicy } from '../../../src/modules/authentication/password-policy.js';
import { createRefreshCookie } from '../../../src/modules/authentication/refresh-cookie.js';
import { createBrowserCookies } from '../../../src/modules/oauth/browser-cookies.js';
import { createPendingRequests } from '../../../src/modules/oauth/pending-requests.js';
import { createIdTokens } from '../../../src/modules/oidc/id-tokens.js';
import {
  createReplayCache,
  createSsoTransactions,
} from '../../../src/modules/sso/sso-transactions.js';
import { createFixtures } from './fixtures.js';
import { getTestDatabaseUrl } from './test-database.js';

export const TEST_ISSUER = 'https://id.example.com';
export const TEST_ORIGIN = 'https://app.example.com';
export const TEST_LIFETIMES = {
  user: { idleSeconds: 3600, absoluteSeconds: 12 * 3600 },
  endUser: { idleSeconds: 7 * 86_400, absoluteSeconds: 30 * 86_400 },
  browser: { idleSeconds: 12 * 3600, absoluteSeconds: 12 * 3600 },
};
export const TEST_SETTINGS = {
  password: { minLength: 15 },
  tokens: { accessTokenSeconds: 900, idTokenSeconds: 300 },
  sessions: {
    members: TEST_LIFETIMES.user,
    endUsers: TEST_LIFETIMES.endUser,
    signInPage: TEST_LIFETIMES.browser,
  },
  secondFactor: { recoveryCodeCount: 10, stepUpSeconds: 600 },
};
/** Slow to generate, so all tests of a file share one. */
const { privateKey: ID_TOKEN_KEY } = generateKeyPairSync('rsa', { modulusLength: 2048 });
/** The minimum OWASP accepts. Tests hash many passwords. */
export const TEST_HASH_COST = { memoryKib: 19 * 1024, iterations: 2 };

/** Rate limits count by address, so each caller that needs its own gets one. */
export const randomAddress = () =>
  `2001:db8:${randomBytes(4).toString('hex').match(/.{4}/g).join(':')}::1`;

/** Collects invitations instead of sending them. */
function createOutbox() {
  const messages = [];
  return {
    isAvailable: true,
    failNext: false,
    messages,
    async deliver(message) {
      if (this.failNext) {
        this.failNext = false;
        throw new Error('Provider is down');
      }
      messages.push(message);
      return {};
    },
    lastTokenFor(email) {
      const message = messages.findLast(({ to }) => to === email);
      return new URL(message.url).hash.replace('#token=', '');
    },
  };
}

/** The full API on the test database and real Redis. Call `close` when done. */
export async function createTestApi({
  delivery,
  rateLimiter,
  cacheRedis,
  pendingRequests,
  ssoRedis,
  metrics,
  logger = pino({ level: 'silent' }),
} = {}) {
  const database = createDatabase({ url: getTestDatabaseUrl() });
  const redis = createRedis({ url: process.env.REDIS_URL, logger });
  await redis.connect();

  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const tokenOptions = { issuer: TEST_ISSUER, ttlSeconds: 900, privateKey };
  const accessTokens = await createAccessTokens(tokenOptions);
  const idTokenOptions = { issuer: TEST_ISSUER, ttlSeconds: 300, privateKey: ID_TOKEN_KEY };
  const idTokens = await createIdTokens(idTokenOptions);
  const passwordHasher = createPasswordHasher(TEST_HASH_COST);
  const sessionCache = createSessionCache({ redis: cacheRedis ?? redis.client, logger });
  const outbox = createOutbox();
  const secretBox = createSecretBox({ key: createSecretKey(randomBytes(32)) });
  const store = createStore(database.client, {
    sessionCache,
    onAuditEvent: metrics?.countAuditEvent,
    onAuditFailure: metrics?.countAuditFailure,
  });
  /** The TXT records that a test publishes, by name. */
  const dns = new Map();
  const app = createApp({
    trustProxyHops: 1,
    corsOrigins: [TEST_ORIGIN],
    logger,
    readinessChecks: {},
    metrics,
    ...createApi({
      store,
      settings: TEST_SETTINGS,
      accessTokens,
      idTokens,
      sessionCache,
      sessionLifetimes: TEST_LIFETIMES,
      refreshCookie: createRefreshCookie({ isSecure: true, allowedOrigins: [TEST_ORIGIN] }),
      passwordHasher,
      passwordPolicy: createPasswordPolicy({ minLength: 15 }),
      rateLimiter: rateLimiter ?? createRateLimiter({ redis: redis.client }),
      invitationDelivery: delivery ?? outbox,
      webAppUrl: TEST_ORIGIN,
      browserCookies: createBrowserCookies({ isSecure: true }),
      pendingRequests: pendingRequests ?? createPendingRequests({ redis: redis.client }),
      secretBox,
      ssoTransactions: createSsoTransactions({ redis: ssoRedis ?? redis.client, secretBox }),
      replayCache: createReplayCache({ redis: ssoRedis ?? redis.client }),
      // Providers of tests listen on local ports.
      outboundFetch: createOutboundFetch({ allowLocal: true }),
      allowLocalProviders: true,
      resolveTxt: async (name) => {
        if (!dns.has(name)) throw new Error('ENOTFOUND');
        return dns.get(name);
      },
      logger,
    }),
  });

  const db = database.client;
  const create = createFixtures(db);

  /**
   * Sends requests with a token, or signed out without one. Give an address to
   * be counted separately by rate limits.
   */
  function withToken(token, address) {
    const send = (method) => async (path, body) => {
      const accessToken = await token;
      const req = request(app)[method](`/api/v1${path}`);
      if (accessToken) req.set('Authorization', `Bearer ${accessToken}`);
      if (address) req.set('X-Forwarded-For', address);
      return body === undefined ? req : req.send(body);
    };
    return {
      get: send('get'),
      post: send('post'),
      patch: send('patch'),
      put: send('put'),
      delete: send('delete'),
    };
  }

  /** An access token with a session of its own. */
  async function tokenForUser({ id: userId }) {
    // Some tests use the ID of someone who is not an administrative user.
    const session = (await db.user.count({ where: { id: userId } }))
      ? await create.session({
          userId,
          // Just signed in, so sensitive requests are accepted.
          authenticatedAt: new Date(),
          authenticationMethods: ['pwd'],
        })
      : { id: randomUUID(), expiresAt: new Date(Date.now() + 60_000) };
    const issued = await accessTokens.issueForUser({
      userId,
      sessionId: session.id,
      notAfter: session.expiresAt,
    });
    return issued.accessToken;
  }

  async function tokenForEndUser(owner) {
    const session = await create.endUserSession(owner);
    const issued = await accessTokens.issueForEndUser({
      ...owner,
      sessionId: session.id,
      notAfter: session.expiresAt,
    });
    return issued.accessToken;
  }

  /** Sends requests as an administrative user, or signed out when none is given. */
  const as = (user) => withToken(user && tokenForUser(user));

  return {
    app,
    as,
    withToken,
    /** Signed out, from an address that no other test uses. */
    asStranger: (address = randomAddress()) => withToken(null, address),
    accessTokens,
    tokenForUser,
    tokenForEndUser,
    sessionCache,
    store,
    redis: redis.client,
    tokenOptions,
    idTokens,
    idTokenOptions,
    passwordHasher,
    create,
    db,
    outbox,
    dns,
    secretBox,

    /**
     * An organization made through the API, with its owner and system roles.
     * `addMember` adds a new user with one of those roles.
     */
    async createOrganization(body = { name: 'Example' }) {
      const owner = await create.user({ emailVerifiedAt: new Date() });
      const res = await as(owner).post('/organizations', body);
      if (res.status !== 201) throw new Error(`Setup failed: ${res.text}`);
      const organization = res.body;
      const roles = await db.role.findMany({ where: { organizationId: organization.id } });
      const roleIds = Object.fromEntries(roles.map(({ key, id }) => [key, id]));

      return {
        id: organization.id,
        path: `/organizations/${organization.id}`,
        organization,
        owner,
        ownerMembershipId: organization.membership.id,
        roleIds,
        async addMember(roleKey, overrides) {
          const user = await create.user({ emailVerifiedAt: new Date() });
          const membership = await create.membership({
            userId: user.id,
            organizationId: organization.id,
            ...overrides,
          });
          await db.membershipRole.create({
            data: {
              organizationId: organization.id,
              membershipId: membership.id,
              roleId: roleIds[roleKey],
            },
          });
          return { user, membershipId: membership.id };
        },
        /** Creates a custom role directly, whatever it holds. Returns its ID. */
        async createRole(permissionKeys = []) {
          const permissions = await db.permission.findMany({
            where: { key: { in: permissionKeys } },
          });
          if (permissions.length !== permissionKeys.length) throw new Error('Unknown permission');
          const key = `custom-${randomUUID()}`;
          const { id } = await create.role({
            organizationId: organization.id,
            key,
            name: 'Custom',
          });
          await db.rolePermission.createMany({
            data: permissions.map((permission) => ({ roleId: id, permissionId: permission.id })),
          });
          roleIds[key] = id;
          return id;
        },
        /** Adds a new user whose only role holds exactly these permissions. */
        async addMemberWith(permissionKeys) {
          const roleId = await this.createRole(permissionKeys);
          const key = Object.keys(roleIds).find((name) => roleIds[name] === roleId);
          return { ...(await this.addMember(key)), roleId };
        },
      };
    },

    /** Oldest first. */
    auditEvents(organizationId, eventType) {
      return db.auditEvent.findMany({
        where: { organizationId, eventType },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
    },

    async close() {
      await Promise.all([database.close(), redis.close()]);
    },
  };
}

/** The statuses of several responses in a stable order, for races. */
export const statusesOf = (responses) => responses.map(({ status }) => status).sort();
