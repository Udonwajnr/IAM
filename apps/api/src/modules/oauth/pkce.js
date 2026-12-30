import { createHash, timingSafeEqual } from 'node:crypto';

/** RFC 7636: 32 bytes in base64url, which is what S256 always produces. */
export const CODE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const CODE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

/** Whether a verifier belongs to an S256 challenge. */
export function verifyCodeVerifier(verifier, challenge) {
  if (typeof verifier !== 'string' || !CODE_VERIFIER.test(verifier)) return false;
  const digest = createHash('sha256').update(verifier).digest('base64url');
  return timingSafeEqual(Buffer.from(digest), Buffer.from(challenge));
}
