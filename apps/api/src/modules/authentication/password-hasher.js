import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';

// Above OWASP's minimum of 19 MiB and 2 iterations. About 100 ms on a laptop.
const DEFAULT_COST = { memoryKib: 64 * 1024, iterations: 3 };

/**
 * The same password can be typed as different code points, depending on the
 * keyboard. NFC gives them one form, for hashing and verifying alike.
 */
const normalize = (password) => password.normalize('NFC');

/** Hashes passwords with Argon2id. The work runs outside the event loop. */
export function createPasswordHasher({ memoryKib, iterations } = DEFAULT_COST) {
  const options = {
    type: argon2.argon2id,
    memoryCost: memoryKib,
    timeCost: iterations,
    parallelism: 1,
  };
  const hash = (password) => argon2.hash(normalize(password), options);

  let decoy;
  /** The hash of a password nobody knows. */
  const getDecoy = () => (decoy ??= hash(randomBytes(32).toString('base64')));

  return {
    hash,

    /**
     * Without a stored hash this does the same work against a decoy, so that
     * the response time does not tell whether an account exists.
     *
     * @returns {Promise<{ isValid: boolean, upgradedHash?: string }>}
     *   `upgradedHash` replaces a stored hash that was made with other settings.
     */
    async verify(password, storedHash) {
      const decoyHash = await getDecoy();
      const isMatch = await argon2.verify(storedHash ?? decoyHash, normalize(password));
      if (!storedHash || !isMatch) return { isValid: false };
      return {
        isValid: true,
        upgradedHash: argon2.needsRehash(storedHash, options) ? await hash(password) : undefined,
      };
    },
  };
}
