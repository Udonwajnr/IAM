/** A fixed-window counter in Redis, shared by all API processes. */
export function createRateLimiter({ redis }) {
  return {
    async consume({ key, limit, windowSeconds }) {
      const [, count, ttl] = await redis
        .multi()
        .set(key, 0, { expiration: { type: 'EX', value: windowSeconds }, condition: 'NX' })
        .incr(key)
        .ttl(key)
        .exec();
      return { allowed: count <= limit, retryAfterSeconds: Math.max(ttl, 1) };
    },
  };
}
