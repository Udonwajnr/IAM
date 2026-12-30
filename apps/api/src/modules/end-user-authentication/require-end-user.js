import { unauthenticatedError } from '../../lib/errors.js';
import { getRequestContext } from '../../lib/request-context.js';
import { readBearerToken } from '../authentication/bearer-token.js';

/**
 * For application end users. Requires a token that was issued for exactly the
 * organization and application in the path, and that the session, end user,
 * application and organization are all still active.
 *
 * Sets `req.endUser`, never `req.auth`, so an end user cannot be mistaken for an
 * administrative user by code that reads the wrong one.
 */
export function createRequireEndUser({ accessTokens, sessionService, applications, endUsers }) {
  return async (req, _res, next) => {
    const principal = await accessTokens.verifyEndUser(readBearerToken(req));
    const isForThisPath =
      principal?.organizationId === req.params.organizationId.toLowerCase() &&
      principal.applicationId === req.params.applicationId.toLowerCase();
    if (!isForThisPath) throw unauthenticatedError();

    const { sessionId, ...owner } = principal;
    const profile =
      (await sessionService.isUsable({ sessionId, owner })) &&
      (await applications.findForSignIn(owner)) &&
      (await endUsers.findActiveById(owner));
    if (!profile) throw unauthenticatedError();

    req.endUser = Object.freeze({
      profile,
      owner: Object.freeze(owner),
      sessionId,
      request: getRequestContext(req),
    });
    next();
  };
}
