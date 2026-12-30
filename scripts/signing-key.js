// Generates the key pairs that sign tokens, and the key that encrypts stored
// secrets. Run it directly to print new ones, for an installation or for
// rotation. Each can be replaced on its own.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** Both keys in base64 DER, which fits on one line of a .env file. */
const toText = ({ privateKey, publicKey }) => ({
  privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
});

export const generateAccessTokenKey = () =>
  toText(generateKeyPairSync('ec', { namedCurve: 'P-256' }));
export const generateIdTokenKey = () => toText(generateKeyPairSync('rsa', { modulusLength: 2048 }));
export const generateSecretKey = () => randomBytes(32).toString('base64');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pairs = { ACCESS_TOKEN: generateAccessTokenKey(), ID_TOKEN: generateIdTokenKey() };
  for (const [name, { privateKey, publicKey }] of Object.entries(pairs)) {
    console.log(`${name}_PRIVATE_KEY=${privateKey}`);
    console.log(`# Its public key, for ${name}_ADDITIONAL_PUBLIC_KEYS during rotation:`);
    console.log(`# ${publicKey}\n`);
  }
  console.log(`SECRET_ENCRYPTION_KEY=${generateSecretKey()}`);
}
