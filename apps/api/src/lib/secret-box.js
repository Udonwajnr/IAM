import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
/** What NIST SP 800-38D recommends for GCM. */
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** Names a key without giving anything away about it. */
const idOf = (key) =>
  createHash('sha256').update('identityhub key id').update(key.export()).digest('hex').slice(0, 16);

/**
 * Encrypts secrets that must be read again, such as the client secrets of
 * identity providers. Anything that only has to be compared is hashed instead.
 *
 * `context` says what a value belongs to. It is not stored, and decrypting with
 * another context fails, so a value copied to another record is worthless there.
 *
 * @param key Encrypts, and decrypts what it encrypted.
 * @param previousKeys Only decrypt, while the key is being replaced.
 */
export function createSecretBox({ key, previousKeys = [] }) {
  const keys = new Map([key, ...previousKeys].map((each) => [idOf(each), each]));
  const currentId = idOf(key);

  return {
    encrypt(text, context) {
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(context));
      const content = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      const parts = [nonce, cipher.getAuthTag(), content].map((part) => part.toString('base64url'));
      return [VERSION, currentId, ...parts].join('.');
    },

    /** Throws when the key is unknown, the context differs or the value was changed. */
    decrypt(value, context) {
      const [version, keyId, ...parts] = value.split('.');
      const usedKey = keys.get(keyId);
      if (version !== VERSION || !usedKey || parts.length !== 3) {
        throw new Error('The value was encrypted with a key that is not configured');
      }
      const [nonce, tag, content] = parts.map((part) => Buffer.from(part, 'base64url'));
      const decipher = createDecipheriv(ALGORITHM, usedKey, nonce, { authTagLength: TAG_BYTES });
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(content), decipher.final()]).toString('utf8');
    },

    /** Whether a value was encrypted with the key that is in use now. */
    isCurrent: (value) => value.split('.')[1] === currentId,
  };
}
