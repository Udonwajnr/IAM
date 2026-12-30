import { createSecretKey } from 'node:crypto';

/** Reads a base64 key for AES-256, and throws when it is anything else. */
export function parseSecretKey(value) {
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length !== 32) throw new Error('Not a key of 256 bits');
  return createSecretKey(bytes);
}
