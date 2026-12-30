import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { OAuthError } from '../oauth/oauth-errors.js';
import { getUserClaims } from './claims.js';
import { OPENID } from './oidc-scopes.js';

/** RFC 6750 section 3.1: the header carries the error as well. */
const bearerError = (statusCode, error, description) =>
  new OAuthError(error, description, {
    statusCode,
    headers: { 'WWW-Authenticate': `Bearer error="${error}", error_description="${description}"` },
  });
const invalidToken = () =>
  bearerError(401, 'invalid_token', 'The access token is not valid, has expired or was revoked.');

/**
 * Tells a client about the end user who authorized it. What it may see is
 * decided now, not when the token was issued.
 */
export function createUserInfoService({ store, accessTokens, tokenLookup }) {
  return {
    async get({ token, request }) {
      if (!token) {
        throw new OAuthError('invalid_token', 'An access token is required.', {
          statusCode: 401,
          headers: { 'WWW-Authenticate': 'Bearer' },
        });
      }
      const claims = await accessTokens.verifyForUserInfo(token);
      if (!claims) throw invalidToken();

      // From here on the token is one of ours, so what it says is true.
      const record = (eventType, metadata) =>
        store.auditEvents.record({
          auth: { request },
          organizationId: claims.organization_id,
          eventType,
          resourceType: 'application',
          resourceId: claims.application_id,
          metadata: { sessionId: claims.sid, ...metadata },
        });
      const reject = async (reason, error) => {
        await record(AUDIT_EVENTS.OIDC_USERINFO_REJECTED, { reason });
        throw error;
      };

      const client = await store.applications.findClient({ clientId: claims.client_id });
      if (!client?.isUsable) return reject('CLIENT_INACTIVE', invalidToken());
      const found = await tokenLookup.findByClaims(client, claims);
      const current = found && (await tokenLookup.getCurrent(found));
      if (!current) return reject('SESSION_ENDED', invalidToken());

      const { endUser, scopes } = current;
      if (!scopes.includes(OPENID)) {
        const description = 'The scope openid is needed.';
        return reject('MISSING_SCOPE', bearerError(403, 'insufficient_scope', description));
      }
      await record(AUDIT_EVENTS.OIDC_USERINFO_RETURNED, { endUserId: endUser.id, scopes });
      return { sub: claims.sub, ...getUserClaims(endUser, scopes) };
    },
  };
}
