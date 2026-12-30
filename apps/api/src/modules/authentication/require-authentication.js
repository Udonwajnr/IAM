import { unauthenticatedError } from '../../lib/errors.js';
import { getRequestContext } from '../../lib/request-context.js';
import { readBearerToken } from './bearer-token.js';

/**
 * For administrative users. Rejects requests without a valid access token and
 * sets `req.auth`, the only source of the acting user. The token proves who is
 * calling. The session and user are then checked, so that ending a session or
 * suspending an account takes effect at once, not when the token expires.
 *
 * For application end users, see `createRequireEndUser`.
 */
export function createRequireAuthentication({ accessTokens, sessionService, users }) {
  return async (req, _res, next) => {
    const principal = await accessTokens.verifyUser(readBearerToken(req));
    if (!principal) throw unauthenticatedError();

    const { userId, sessionId } = principal;
    const user =
      (await sessionService.isUsable({ sessionId, owner: { userId } })) &&
      (await users.findActiveById(userId));
    if (!user) throw unauthenticatedError();

    req.auth = Object.freeze({
      userId: user.id,
      sessionId,
      normalizedEmail: user.normalizedEmail,
      isEmailVerified: user.emailVerifiedAt !== null,
      request: getRequestContext(req),
    });
    next();
  };
}
