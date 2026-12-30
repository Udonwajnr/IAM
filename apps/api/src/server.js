import { Resolver } from 'node:dns/promises';
import { createServer } from 'node:http';
import { createApi } from './api.js';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { createDatabase } from './infrastructure/database.js';
import { createMetricsServer } from './infrastructure/metrics-server.js';
import { createMetrics } from './infrastructure/metrics.js';
import { createOutboundFetch } from './infrastructure/outbound-fetch.js';
import { createRateLimiter } from './infrastructure/rate-limiter.js';
import { createRedis } from './infrastructure/redis.js';
import { createSessionCache } from './infrastructure/session-cache.js';
import { createStore } from './infrastructure/store.js';
import { createShutdown } from './lib/graceful-shutdown.js';
import { createLogger } from './lib/logger.js';
import { createPeriodicJob } from './lib/periodic-job.js';
import { createSecretBox } from './lib/secret-box.js';
import { createAccessTokens } from './modules/authentication/access-tokens.js';
import { createPasswordHasher } from './modules/authentication/password-hasher.js';
import { createPasswordPolicy } from './modules/authentication/password-policy.js';
import { createRefreshCookie } from './modules/authentication/refresh-cookie.js';
import { STEP_UP_SECONDS } from './modules/mfa/step-up.service.js';
import { createAlertDetection } from './modules/monitoring/alert-detection.js';
import { createBrowserCookies } from './modules/oauth/browser-cookies.js';
import { createPendingRequests } from './modules/oauth/pending-requests.js';
import { createIdTokens } from './modules/oidc/id-tokens.js';
import { createSigningKeyLog } from './modules/oidc/signing-key-log.js';
import { createReplayCache, createSsoTransactions } from './modules/sso/sso-transactions.js';
import {
  developmentDelivery,
  unavailableDelivery,
} from './modules/invitations/invitation-delivery.js';

function loadEnv() {
  try {
    return parseEnv(process.env);
  } catch (err) {
    // The logger is configured from the environment, so it does not exist yet.
    console.error(err.message);
    process.exit(1);
  }
}

const env = loadEnv();
const logger = createLogger({
  level: env.LOG_LEVEL,
  pretty: env.NODE_ENV === 'development',
  environment: env.NODE_ENV,
});
const redis = createRedis({ url: env.REDIS_URL, logger });
const database = createDatabase({
  url: env.DATABASE_URL,
  onQuery: (seconds) => metrics.observeQuery(seconds),
});
const readinessChecks = { postgres: database.ping, redis: redis.ping };
const metrics = createMetrics({ checks: readinessChecks, withProcessMetrics: true });

// Always true in production, where the issuer must use https.
const isSecure = env.ACCESS_TOKEN_ISSUER.startsWith('https://');

const accessTokens = await createAccessTokens({
  issuer: env.ACCESS_TOKEN_ISSUER,
  ttlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
  privateKey: env.ACCESS_TOKEN_PRIVATE_KEY,
  additionalPublicKeys: env.ACCESS_TOKEN_ADDITIONAL_PUBLIC_KEYS,
});
const idTokens = await createIdTokens({
  issuer: env.ACCESS_TOKEN_ISSUER,
  ttlSeconds: env.ID_TOKEN_TTL_SECONDS,
  privateKey: env.ID_TOKEN_PRIVATE_KEY,
  additionalPublicKeys: env.ID_TOKEN_ADDITIONAL_PUBLIC_KEYS,
});
const sessionCache = createSessionCache({ redis: redis.client, logger });

const secretBox = createSecretBox({
  key: env.SECRET_ENCRYPTION_KEY,
  previousKeys: env.SECRET_ENCRYPTION_PREVIOUS_KEYS,
});
const store = createStore(database.client, {
  sessionCache,
  onAuditEvent: metrics.countAuditEvent,
  onAuditFailure: metrics.countAuditFailure,
});
const dns = new Resolver({ timeout: 3000, tries: 2 });

const sessionLifetimes = {
  user: { idleSeconds: env.SESSION_IDLE_SECONDS, absoluteSeconds: env.SESSION_ABSOLUTE_SECONDS },
  endUser: {
    idleSeconds: env.END_USER_SESSION_IDLE_SECONDS,
    absoluteSeconds: env.END_USER_SESSION_ABSOLUTE_SECONDS,
  },
  // Nothing extends a sign-in at the authorization server.
  browser: {
    idleSeconds: env.BROWSER_SESSION_SECONDS,
    absoluteSeconds: env.BROWSER_SESSION_SECONDS,
  },
};

const routers = createApi({
  store,
  accessTokens,
  idTokens,
  sessionCache,
  sessionLifetimes,
  refreshCookie: createRefreshCookie({ isSecure, allowedOrigins: env.CORS_ORIGINS }),
  browserCookies: createBrowserCookies({ isSecure }),
  pendingRequests: createPendingRequests({ redis: redis.client }),
  passwordHasher: createPasswordHasher(),
  passwordPolicy: createPasswordPolicy({ minLength: env.PASSWORD_MIN_LENGTH }),
  rateLimiter: createRateLimiter({ redis: redis.client }),
  invitationDelivery: env.EXPOSE_INVITATION_URLS ? developmentDelivery : unavailableDelivery,
  webAppUrl: env.WEB_APP_URL,
  secretBox,
  recoveryCodeCount: env.MFA_RECOVERY_CODE_COUNT,
  settings: {
    password: { minLength: env.PASSWORD_MIN_LENGTH },
    tokens: {
      accessTokenSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      idTokenSeconds: env.ID_TOKEN_TTL_SECONDS,
    },
    sessions: {
      members: sessionLifetimes.user,
      endUsers: sessionLifetimes.endUser,
      signInPage: sessionLifetimes.browser,
    },
    secondFactor: {
      recoveryCodeCount: env.MFA_RECOVERY_CODE_COUNT,
      stepUpSeconds: STEP_UP_SECONDS,
    },
  },
  ssoTransactions: createSsoTransactions({ redis: redis.client, secretBox }),
  replayCache: createReplayCache({ redis: redis.client }),
  outboundFetch: createOutboundFetch({ allowLocal: env.SSO_ALLOW_LOCAL_PROVIDERS }),
  allowLocalProviders: env.SSO_ALLOW_LOCAL_PROVIDERS,
  resolveTxt: (name) => dns.resolveTxt(name),
  logger,
});
const app = createApp({
  ...routers,
  trustProxyHops: env.TRUST_PROXY_HOPS,
  corsOrigins: env.CORS_ORIGINS,
  logger,
  readinessChecks,
  metrics,
});
const server = createServer(app);
const signingKeyLog = createSigningKeyLog({
  store,
  keySets: { ACCESS_TOKEN: accessTokens.keySet, ID_TOKEN: idTokens.keySet },
  logger,
});

const alertJob = createPeriodicJob({
  name: 'security-alerts',
  intervalMs: env.ALERT_INTERVAL_SECONDS * 1000,
  run: createAlertDetection({
    store,
    onRaised(alert) {
      metrics.countAlert(alert);
      const { id: alertId, organizationId, rule, severity, eventCount } = alert;
      logger.warn({ alertId, organizationId, rule, severity, eventCount }, 'Security alert raised');
    },
  }),
  logger,
  onRun: (isSuccess) => metrics.countJobRun('security-alerts', isSuccess),
});
const metricsServer =
  env.METRICS_PORT &&
  createMetricsServer({ metrics, host: env.METRICS_HOST, port: env.METRICS_PORT, logger });

const shutdown = createShutdown({
  server,
  resources: [
    ...(metricsServer ? [metricsServer] : []),
    signingKeyLog,
    {
      // The job still needs the database.
      async close() {
        await alertJob.close();
        await database.close();
      },
    },
    redis,
  ],
  logger,
  timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
});

async function exit(reason, exitCode) {
  const clean = await shutdown(reason);
  // Setting the code, rather than calling process.exit, lets buffered logs flush.
  process.exitCode = clean ? exitCode : 1;
}

process.once('SIGTERM', () => exit('SIGTERM', 0));
process.once('SIGINT', () => exit('SIGINT', 0));
process.once('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  exit('uncaughtException', 1);
});
process.once('unhandledRejection', (err) => {
  logger.fatal({ err }, 'Unhandled rejection');
  exit('unhandledRejection', 1);
});

server.once('error', (err) => {
  logger.fatal({ err }, 'Server failed to start');
  exit('server error', 1);
});

// Not awaited: the API starts without Redis and reports not-ready until it connects.
redis.connect().catch((err) => logger.error({ err }, 'Redis connection abandoned'));

signingKeyLog.start();
alertJob.start();
metricsServer?.start();
server.listen(env.PORT, env.HOST, () => {
  logger.info({ host: env.HOST, port: env.PORT }, 'API listening');
});
