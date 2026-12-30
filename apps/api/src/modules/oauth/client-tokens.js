import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { acrOf } from '../mfa/assurance.js';
import { OPENID } from '../oidc/oidc-scopes.js';
import { getSubject } from '../oidc/subjects.js';
import { invalidScope } from './oauth-errors.js';
import { findGrantableScopes } from './scopes.js';

/**
 * Issues the access token of a client's session, and an ID token when the end
 * user signed in with OpenID Connect. The scopes are decided again each time:
 * they must have been granted to this session, still be approved by the end
 * user, and still be within their permissions. So they can only shrink.
 *
 * @param client From `applications.findClient`.
 * @param requestedScopes For fewer scopes than were granted, or undefined.
 * @param nonce For the ID token, from the authorization request.
 */
export async function issueClientTokens(
  accessTokens,
  session,
  { tx, client, idTokens, request, nonce, requestedScopes = session.scopes },
) {
  if (!requestedScopes.every((key) => session.scopes.includes(key))) {
    throw invalidScope('The scope must not go beyond what was granted.');
  }
  const { organizationId, applicationId, endUserId, id: sessionId } = session;
  const granted = await findGrantableScopes(tx, {
    owner: { organizationId, applicationId, endUserId },
    keys: requestedScopes,
    isConsented: true,
  });
  const scopes = granted.map(({ key }) => key);
  const { clientId } = client;
  const subject = getSubject(client, endUserId);
  const issued = await accessTokens.issueForClient({
    organizationId,
    applicationId,
    clientId,
    subject,
    scopes,
    sessionId,
    notAfter: session.expiresAt,
  });
  if (!scopes.includes(OPENID)) return { ...issued, scopes };

  const { authenticatedAt, authenticationMethods } = session;
  const idToken = await idTokens.issue({
    clientId,
    subject,
    authenticatedAt,
    authenticationMethods,
    acr: acrOf(session),
    nonce,
  });
  await tx.auditEvents.record({
    auth: { request },
    organizationId,
    eventType: AUDIT_EVENTS.OIDC_ID_TOKEN_ISSUED,
    resourceType: 'application',
    resourceId: applicationId,
    metadata: { endUserId, sessionId },
  });
  return { ...issued, idToken, scopes };
}
