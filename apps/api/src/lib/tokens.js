import { createHash, randomBytes } from 'node:crypto';

/** What `generateToken` produces: 32 random bytes in base64url. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function generateToken() {
  return randomBytes(32).toString('base64url');
}

/**
 * The digest to store and look up. A fast hash is right only because the input
 * is random and long. Never use this for passwords.
 */
export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}
