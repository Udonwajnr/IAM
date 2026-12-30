import { z } from 'zod';
import {
  parsePrivateKey,
  parsePublicKey,
  parseRsaPrivateKey,
  parseRsaPublicKey,
} from './signing-keys.js';
import { parseSecretKey } from './secret-keys.js';

function isOrigin(value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
}

const corsOrigins = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
  .pipe(
    z
      .array(
        z.string().refine(isOrigin, {
          message:
            'Each entry must be an exact origin such as https://app.example.com, without a path, trailing slash or wildcard',
        }),
      )
      .min(1, 'At least one origin is required'),
  );

/** Turns the text into a key object, which does not show its content when logged. */
const keyFrom = (parse, message) =>
  z.string().transform((value, context) => {
    try {
      return parse(value);
    } catch {
      context.addIssue({ code: 'custom', message });
      return z.NEVER;
    }
  });

const listOfKeys = (parse, message) =>
  z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((key) => key.trim())
        .filter(Boolean),
    )
    .pipe(z.array(keyFrom(parse, message)));
const publicKeysFrom = (parse, kind) =>
  listOfKeys(parse, `Each entry must be a base64 SPKI ${kind} public key`);

const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const seconds = z.coerce
  .number()
  .int()
  .positive()
  .max(365 * DAY);

/**
 * A session is only extended by refreshing, which clients do when their access
 * token expires. An idle limit below that would sign out people who are active.
 */
function checkSessionLifetimes(env, context) {
  for (const prefix of ['SESSION', 'END_USER_SESSION']) {
    const idle = env[`${prefix}_IDLE_SECONDS`];
    if (idle < 2 * env.ACCESS_TOKEN_TTL_SECONDS) {
      context.addIssue({
        code: 'custom',
        path: [`${prefix}_IDLE_SECONDS`],
        message: 'Must be at least twice ACCESS_TOKEN_TTL_SECONDS',
      });
    }
    if (idle > env[`${prefix}_ABSOLUTE_SECONDS`]) {
      context.addIssue({
        code: 'custom',
        path: [`${prefix}_ABSOLUTE_SECONDS`],
        message: `Must not be less than ${prefix}_IDLE_SECONDS`,
      });
    }
  }
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    CORS_ORIGINS: corsOrigins,
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'Must be a postgresql:// URL' }),
    REDIS_URL: z.url({ protocol: /^rediss?$/, error: 'Must be a redis:// or rediss:// URL' }),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
    ACCESS_TOKEN_ISSUER: z
      .string()
      .refine(isOrigin, 'Must be an origin such as https://id.example.com'),
    ACCESS_TOKEN_PRIVATE_KEY: keyFrom(
      parsePrivateKey,
      'Must be a base64 PKCS #8 P-256 private key. Run `npm run keys:generate`',
    ),
    ACCESS_TOKEN_ADDITIONAL_PUBLIC_KEYS: publicKeysFrom(parsePublicKey, 'P-256'),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    ID_TOKEN_PRIVATE_KEY: keyFrom(
      parseRsaPrivateKey,
      'Must be a base64 PKCS #8 RSA private key of 2048 to 4096 bits. Run `npm run keys:generate`',
    ),
    ID_TOKEN_ADDITIONAL_PUBLIC_KEYS: publicKeysFrom(parseRsaPublicKey, 'RSA'),
    ID_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),
    SECRET_ENCRYPTION_KEY: keyFrom(
      parseSecretKey,
      'Must be 32 random bytes in base64. Run `npm run keys:generate`',
    ),
    SECRET_ENCRYPTION_PREVIOUS_KEYS: listOfKeys(
      parseSecretKey,
      'Each entry must be 32 bytes in base64',
    ),
    SSO_ALLOW_LOCAL_PROVIDERS: z.stringbool().default(false),
    SESSION_IDLE_SECONDS: seconds.default(HOUR),
    SESSION_ABSOLUTE_SECONDS: seconds.default(12 * HOUR),
    END_USER_SESSION_IDLE_SECONDS: seconds.default(7 * DAY),
    END_USER_SESSION_ABSOLUTE_SECONDS: seconds.default(30 * DAY),
    BROWSER_SESSION_SECONDS: seconds.default(12 * HOUR),
    PASSWORD_MIN_LENGTH: z.coerce.number().int().min(8).max(64).default(15),
    MFA_RECOVERY_CODE_COUNT: z.coerce.number().int().min(5).max(20).default(10),
    WEB_APP_URL: z.string().refine(isOrigin, 'Must be an origin such as https://app.example.com'),
    EXPOSE_INVITATION_URLS: z.stringbool().default(false),
    METRICS_HOST: z.string().min(1).default('127.0.0.1'),
    METRICS_PORT: z.coerce.number().int().min(1).max(65535).optional(),
    ALERT_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(600).default(30),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  })
  .refine((env) => !(env.EXPOSE_INVITATION_URLS && env.NODE_ENV === 'production'), {
    path: ['EXPOSE_INVITATION_URLS'],
    message: 'Must not be enabled in production, because it returns invitation tokens',
  })
  .refine((env) => !(env.SSO_ALLOW_LOCAL_PROVIDERS && env.NODE_ENV === 'production'), {
    path: ['SSO_ALLOW_LOCAL_PROVIDERS'],
    message: 'Must not be enabled in production, because it lets the API call internal addresses',
  })
  .refine(
    (env) => env.NODE_ENV !== 'production' || env.ACCESS_TOKEN_ISSUER.startsWith('https://'),
    { path: ['ACCESS_TOKEN_ISSUER'], message: 'Must use https in production' },
  )
  .superRefine(checkSessionLifetimes);

/**
 * Validates environment variables. The thrown message names the invalid
 * variables but never their values, because some of them are secrets.
 */
export function parseEnv(source) {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) =>
        `  ${issue.path[0]}: ${source[issue.path[0]] === undefined ? 'Required' : issue.message}`,
    );
    throw new Error(`Invalid environment variables:\n${problems.join('\n')}`);
  }
  return Object.freeze(result.data);
}
