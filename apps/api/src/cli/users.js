// Lets an operator create, suspend and reactivate administrative users, set their
// passwords, and remove a second factor that someone has lost.
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { parseEnv } from '../config/env.js';
import { createDatabase } from '../infrastructure/database.js';
import { createRedis } from '../infrastructure/redis.js';
import { createSessionCache } from '../infrastructure/session-cache.js';
import { createStore } from '../infrastructure/store.js';
import { AppError } from '../lib/errors.js';
import { createLogger } from '../lib/logger.js';
import { emailInput, text } from '../lib/schemas.js';
import { withTimeout } from '../lib/with-timeout.js';
import { createPasswordHasher } from '../modules/authentication/password-hasher.js';
import {
  createPasswordPolicy,
  newPasswordInput,
} from '../modules/authentication/password-policy.js';
import { createUserAccountService } from '../modules/users/user-account.service.js';
import { readNewPassword } from './read-password.js';

const USAGE = `Usage:
  npm run user:create -- --email <address> [--name <name>] [--email-verified]
  npm run user:set-password -- --email <address>
  npm run user:reset-mfa -- --email <address>
  npm run user:suspend -- --email <address>
  npm run user:reactivate -- --email <address>`;

const optionsInput = z.object({
  email: emailInput,
  name: text({ max: 200 }).optional(),
  'email-verified': z.boolean().default(false),
});

/** Each command returns the user's ID. */
const COMMANDS = {
  async create(accounts, { email, name, 'email-verified': isEmailVerified }) {
    const password = newPasswordInput.parse(await readNewPassword());
    return accounts.create({ email, name, password, isEmailVerified });
  },
  async 'set-password'(accounts, { email }) {
    const password = newPasswordInput.parse(await readNewPassword());
    return accounts.setPassword({ email, password });
  },
  'reset-mfa': (accounts, { email }) => accounts.resetMfa({ email }),
  suspend: (accounts, { email }) => accounts.suspend({ email }),
  reactivate: (accounts, { email }) => accounts.reactivate({ email }),
};

async function run() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      'email-verified': { type: 'boolean' },
    },
  });
  const [command] = positionals;
  if (!Object.hasOwn(COMMANDS, command ?? '') || !values.email) throw new Error(USAGE);

  const env = parseEnv(process.env);
  const options = optionsInput.parse(values);
  const logger = createLogger({ level: 'warn' });
  const database = createDatabase({ url: env.DATABASE_URL });
  const redis = createRedis({ url: env.REDIS_URL, logger });
  // Tells running servers about ended sessions. Without Redis they notice within
  // 30 seconds, so the command goes ahead.
  const connecting = redis.connect().catch(() => {});
  try {
    await withTimeout(connecting, 2_000).catch(() => {});
    const accounts = createUserAccountService({
      store: createStore(database.client, {
        sessionCache: createSessionCache({ redis: redis.client, logger }),
      }),
      passwordHasher: createPasswordHasher(),
      passwordPolicy: createPasswordPolicy({ minLength: env.PASSWORD_MIN_LENGTH }),
    });
    const { userId } = await COMMANDS[command](accounts, options);
    console.log(`Done: ${command}, user ${userId}`);
  } finally {
    await Promise.all([database.close(), redis.close()]);
  }
}

function describe(err) {
  if (err instanceof z.ZodError) return z.prettifyError(err);
  if (err instanceof AppError) {
    return [
      err.message,
      ...(err.details ?? []).map(({ path, message }) => `${path}: ${message}`),
    ].join('\n');
  }
  return err.message;
}

try {
  await run();
} catch (err) {
  console.error(describe(err));
  process.exitCode = 1;
}
