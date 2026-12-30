import { generateToken, hashToken } from '../../lib/tokens.js';

const LIFETIME_SECONDS = 10 * 60;
// Change the number with the content, so that no version reads what another wrote.
const keyOf = (id) => `oauth:request:4:${hashToken(id)}`;

/**
 * Authorization requests that wait for a person to sign in or decide. They are
 * kept in Redis, because anyone can start one, and unfinished ones must
 * disappear by themselves. Losing them only means starting again.
 *
 * A request belongs to the browser that started it. Its ID is in a URL, so it
 * must be worthless to anyone else.
 */
export function createPendingRequests({ redis }) {
  return {
    async save(request) {
      const id = generateToken();
      await redis.set(keyOf(id), JSON.stringify(request), {
        expiration: { type: 'EX', value: LIFETIME_SECONDS },
      });
      return id;
    },

    async find(id) {
      const value = await redis.get(keyOf(id));
      return value && JSON.parse(value);
    },

    /** Changes a request that still waits. It ends at the same time as before. */
    async update(id, request) {
      await redis.set(keyOf(id), JSON.stringify(request), {
        condition: 'XX',
        expiration: 'KEEPTTL',
      });
    },

    /** Removes a request, and returns it to only one of several callers. */
    async take(id) {
      const value = await redis.getDel(keyOf(id));
      return value && JSON.parse(value);
    },
  };
}
