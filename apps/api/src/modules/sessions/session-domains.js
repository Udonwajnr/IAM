import { END_USER_SESSION_EVENTS, USER_SESSION_EVENTS } from '../audit/audit-events.js';
import { endUserSessionCacheKey } from '../end-users/end-user-session.repository.js';
import { issueClientTokens } from '../oauth/client-tokens.js';
import { userSessionCacheKey } from './session.repository.js';

/**
 * What differs between the two kinds of sessions. The session service is built
 * once for each, and handles one kind only.
 *
 * - `ownerOf` gives the columns that say whose session it is. All of them are
 *   part of every query.
 * - `lockOwner` tells whether the owner may be signed in, and holds that answer
 *   until the transaction ends. It locks in the order organization, account,
 *   as every other change does. Sessions are locked after it.
 * - `isMfaRequired` tells whether a policy asks the owner for a second factor.
 * - `kind` is the part of the record that tells the sessions of end users
 *   apart. A refresh token works only for the kind that it was issued for, or
 *   a client could turn limited access into full access.
 */

export const userSessions = {
  events: USER_SESSION_EVENTS,
  resourceType: 'session',
  // A recognizable start lets secret scanners find leaked tokens.
  tokenPrefix: 'ihub_urt_',
  cacheKeyOf: userSessionCacheKey,
  repository: (store) => store.sessions,
  ownerOf: ({ userId }) => ({ userId }),
  auditFieldsOf: ({ userId }) => ({ actorUserId: userId, metadata: { userId } }),
  lockOwner: (tx, { userId }) => tx.users.lockActiveShared(userId),
  isMfaRequired: (tx, { userId }) => tx.mfaPolicies.isRequiredForUser({ userId }),
  issueAccessToken: (accessTokens, session) =>
    accessTokens.issueForUser({
      userId: session.userId,
      sessionId: session.id,
      notAfter: session.expiresAt,
    }),
};

export const endUserSessions = {
  events: END_USER_SESSION_EVENTS,
  resourceType: 'end_user_session',
  kind: { type: 'DIRECT' },
  tokenPrefix: 'ihub_eurt_',
  cacheKeyOf: endUserSessionCacheKey,
  repository: (store) => store.endUserSessions,
  ownerOf: ({ organizationId, endUserId, applicationId }) => ({
    organizationId,
    endUserId,
    applicationId,
  }),
  // The actor stays empty: it can only be an administrative user.
  auditFieldsOf: ({ organizationId, endUserId, applicationId }) => ({
    organizationId,
    metadata: { endUserId, applicationId },
  }),
  lockOwner: async (tx, { organizationId, endUserId, applicationId }) =>
    (await tx.organizations.lockActiveShared(organizationId)) &&
    (await tx.endUsers.lockActiveShared({ organizationId, endUserId })) &&
    (await tx.applications.findForSignIn({ organizationId, applicationId })) !== null,
  isMfaRequired: (tx, { organizationId, applicationId }) =>
    tx.mfaPolicies.isRequiredForEndUser({ organizationId, applicationId }),
  issueAccessToken: (accessTokens, session) =>
    accessTokens.issueForEndUser({
      endUserId: session.endUserId,
      organizationId: session.organizationId,
      applicationId: session.applicationId,
      sessionId: session.id,
      notAfter: session.expiresAt,
    }),
};

/** What a client receives through OAuth: the same rules, but limited to scopes. */
export const clientSessions = {
  ...endUserSessions,
  kind: { type: 'OAUTH' },
  tokenPrefix: 'ihub_oart_',
  issueAccessToken: issueClientTokens,
};

/** A sign-in at the authorization server itself, kept in a cookie. */
export const browserSessions = {
  ...endUserSessions,
  kind: { type: 'BROWSER' },
  tokenPrefix: '',
  hasOnlyCookie: true,
  repository: (store) => store.browserSessions,
};
