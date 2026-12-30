import { rateLimitedError, serviceUnavailableError } from '../lib/errors.js';

/**
 * Limits how often one caller may use a group of endpoints.
 *
 * - `keyOf` names the caller. By default it is the signed-in administrative
 *   user, so such a limit must come after authentication.
 * - `refuseOnFailure` decides what happens when Redis is down. By default
 *   requests are let through: those limits curb abuse by signed-in users, and
 *   losing Redis should not take the whole API down. Limits that protect
 *   passwords must refuse instead, or an outage would allow unlimited guessing.
 */
export function createRateLimit({ rateLimiter, logger }) {
  return ({
      name,
      limit,
      windowSeconds,
      keyOf = (req) => req.auth.userId,
      refuseOnFailure = false,
    }) =>
    async (req, _res, next) => {
      const key = `ratelimit:${name}:${keyOf(req)}`;
      let result;
      try {
        result = await rateLimiter.consume({ key, limit, windowSeconds });
      } catch (err) {
        logger.error({ err, limit: name }, 'Rate limit could not be checked');
        if (refuseOnFailure) throw serviceUnavailableError(err);
        next();
        return;
      }
      if (!result.allowed) throw rateLimitedError(result.retryAfterSeconds);
      next();
    };
}
