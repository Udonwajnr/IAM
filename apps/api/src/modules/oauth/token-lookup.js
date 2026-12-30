import { hashToken } from '../../lib/tokens.js';
import { getSubject } from '../oidc/subjects.js';
import { clientSessions } from '../sessions/session-domains.js';
import { findGrantableScopes } from './scopes.js';

const contextOf = (client) => ({ organizationId: client.organizationId, applicationId: client.id });

/**
 * Finds the session behind a token that a client received, and what it is worth
 * now. Everything is looked up within the application of the client.
 */
export function createTokenLookup({ store, clientSessionService, accessTokens }) {
  /**
   * Used and expired refresh tokens are found as well: `token` tells them apart.
   */
  async function findByRefreshToken(client, value) {
    const context = { ...contextOf(client), ...clientSessions.kind };
    const token = await store.endUserSessions.findRefreshToken({
      tokenHash: hashToken(value),
      context,
    });
    return (
      token && {
        token,
        session: token.session,
        sessionId: token.sessionId,
        owner: clientSessions.ownerOf(token.session),
        scopes: token.session.scopes,
      }
    );
  }

  /**
   * For the claims of a verified access token. The end user comes from the
   * session, because `sub` may be a pairwise identifier.
   */
  async function findByClaims(client, claims) {
    const session = await store.endUserSessions.findForClient({
      ...contextOf(client),
      sessionId: claims.sid,
    });
    if (!session || getSubject(client, session.endUserId) !== claims.sub) return null;
    return {
      claims,
      session,
      sessionId: session.id,
      owner: clientSessions.ownerOf(session),
      scopes: claims.scope.split(' ').filter(Boolean),
    };
  }

  async function findByAccessToken(client, value) {
    const claims = await accessTokens.verifyForClient(value, {
      ...contextOf(client),
      clientId: client.clientId,
    });
    return claims && findByClaims(client, claims);
  }

  return {
    findByClaims,

    /** The hint of RFC 7009 is not needed: the two kinds look different. */
    find: (client, value) =>
      value.startsWith(clientSessions.tokenPrefix)
        ? findByRefreshToken(client, value)
        : findByAccessToken(client, value),

    /**
     * The end user, and the scopes that still apply. Null when the session has
     * ended or the end user is not active.
     */
    async getCurrent({ owner, sessionId, scopes: granted }) {
      if (!(await clientSessionService.isUsable({ sessionId, owner }))) return null;
      const endUser = await store.endUsers.findActiveById(owner);
      if (!endUser) return null;
      const scopes = await findGrantableScopes(store, { owner, keys: granted, isConsented: true });
      return { endUser, scopes: scopes.map(({ key }) => key) };
    },
  };
}
