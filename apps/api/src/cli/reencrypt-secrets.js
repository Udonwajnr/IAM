// Encrypts stored secrets again after SECRET_ENCRYPTION_KEY was replaced.
import { parseEnv } from '../config/env.js';
import { createDatabase } from '../infrastructure/database.js';
import { createSecretBox } from '../lib/secret-box.js';
import { createSecretKinds, reencryptSecrets } from '../modules/secrets/reencrypt-secrets.js';

async function run() {
  const env = parseEnv(process.env);
  const database = createDatabase({ url: env.DATABASE_URL });
  try {
    const { reencrypted, unreadable } = await reencryptSecrets({
      kinds: createSecretKinds(database.client),
      secretBox: createSecretBox({
        key: env.SECRET_ENCRYPTION_KEY,
        previousKeys: env.SECRET_ENCRYPTION_PREVIOUS_KEYS,
      }),
    });
    console.log(`Encrypted ${reencrypted} secret(s) with the current key.`);
    if (unreadable > 0) {
      throw new Error(
        `${unreadable} secret(s) could not be read with the configured keys. Do not remove a previous key yet.`,
      );
    }
  } finally {
    await database.close();
  }
}

try {
  await run();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
