import { withTimeout } from '../lib/with-timeout.js';

const MAX_VALID_SECONDS = 30;
/** Longer than any access token lives, so a late reader cannot outlast it. */
const REVOKED_SECONDS = 2 * 60 * 60;
const TIMEOUT_MS = 250;
const BATCH_SIZE = 500;
const REVOKED = 'revoked';

/**
 * Remembers in Redis which sessions PostgreSQL recently reported as valid. It
 * can only save a query, never decide on its own: without an answer, for any
 * reason, the caller must ask PostgreSQL.
 *
 * Revoking writes a marker instead of deleting the entry. A request that read
 * the session just before it was revoked would otherwise store "valid" just
 * after. It cannot overwrite the marker, because it only writes when the key is
 * absent.
 */
export function createSessionCache({ redis, logger }) {
  async function attempt(action, command) {
    try {
      return await withTimeout(command(), TIMEOUT_MS);
    } catch (err) {
      logger.warn({ err, action }, 'Session cache is unavailable');
      return null;
    }
  }

  return {
    /** @returns {Promise<{ isValid: boolean } | null>} Null when not known. */
    async get(key) {
      const value = await attempt('read', () => redis.get(key));
      if (value === null) return null;
      if (value === REVOKED) return { isValid: false };
      // The value is the time at which the session expires.
      return Number(value) > Date.now() ? { isValid: true } : null;
    },

    async rememberValid(key, expiresAt) {
      const remainingMs = expiresAt.getTime() - Date.now();
      if (remainingMs <= 0) return;
      await attempt('write', () =>
        redis.set(key, String(expiresAt.getTime()), {
          expiration: { type: 'PX', value: Math.min(remainingMs, MAX_VALID_SECONDS * 1000) },
          condition: 'NX',
        }),
      );
    },

    /**
     * If this fails, an entry that says "valid" can survive for the rest of its
     * 30 seconds. The revocation itself is already stored in PostgreSQL.
     */
    async markRevoked(keys) {
      for (let start = 0; start < keys.length; start += BATCH_SIZE) {
        const commands = redis.multi();
        for (const key of keys.slice(start, start + BATCH_SIZE)) {
          commands.set(key, REVOKED, { expiration: { type: 'EX', value: REVOKED_SECONDS } });
        }
        if ((await attempt('revoke', () => commands.exec())) === null) return;
      }
    },
  };
}
