// Creates the local .env files from their examples with generated secrets.
// The files share credentials, so they are created together or not at all.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateAccessTokenKey, generateIdTokenKey, generateSecretKey } from './signing-key.js';

const root = new URL('../', import.meta.url);
const directories = ['', 'apps/api/', 'apps/web/'];

const existing = directories.filter((dir) => existsSync(new URL(`${dir}.env`, root)));
if (existing.length > 0) {
  console.error('No files were changed. These already exist:');
  existing.forEach((dir) => console.error(`  ${dir}.env`));
  console.error('Remove them first to generate a new set, or edit them by hand.');
  process.exit(1);
}

const replacements = {
  'replace-with-postgres-password': randomBytes(24).toString('hex'),
  'replace-with-redis-password': randomBytes(24).toString('hex'),
  'replace-with-access-token-private-key': generateAccessTokenKey().privateKey,
  'replace-with-id-token-private-key': generateIdTokenKey().privateKey,
  'replace-with-secret-encryption-key': generateSecretKey(),
};

for (const dir of directories) {
  let content = readFileSync(new URL(`${dir}.env.example`, root), 'utf8');
  for (const [placeholder, value] of Object.entries(replacements)) {
    content = content.replaceAll(placeholder, value);
  }
  const target = new URL(`${dir}.env`, root);
  writeFileSync(target, content, { mode: 0o600, flag: 'wx' });
  console.log(`Created ${fileURLToPath(target)}`);
}
