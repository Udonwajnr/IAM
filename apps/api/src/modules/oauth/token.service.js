import { AppError } from '../../lib/errors.js';
import { ERROR_CODES } from '@identityhub/shared';
import { hashToken } from '../../lib/tokens.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { acrOf } from '../mfa/assurance.js';
import { getSubject } from '../oidc/subjects.js';
import { clientSessions } from '../sessions/session-domains.js';
import { invalidGrant, invalidRequest, invalidScope, OAuthError } from './oauth-errors.js';
import { verifyCodeVerifier } from './pkce.js';
import { isRegisteredRedirectUri } from './redirect-uris.js';
import { parseScope } from './scopes.js';

const contextOf = (client) => ({ organizationId: client.organizationId, applicationId: client.id });

/**
 * The token, revocation and introspection endpoints. The caller has already
 * identified the client, and everything is looked up within its application.
 *
 * @param clientSessionService Keeps what clients received as sessions, so that
 *   rotation, reuse detection and revocation work as for any other session.
 * @param tokenLookup From `createTokenLookup`.
 */
export function createTokenService({ store, clientSessionService, tokenLookup, idTokens, issuer }) {
  const record = (repositories, { client, request, eventType, metadata }) =>
    repositories.auditEvents.record({
      auth: { request },
      organizationId: client.organizationId,
      eventType,
      resourceType: 'application',
      resourceId: client.id,
      metadata,
    });

  /** Why the client may not use a code that exists, or null. */
  function findProblem({ code, client, redirectUri, codeVerifier }) {
    if (code.redirectUri !== redirectUri) return 'REDIRECT_URI_MISMATCH';
    if (!isRegisteredRedirectUri(client, redirectUri)) return 'REDIRECT_URI_NOT_REGISTERED';
    if (!verifyCodeVerifier(codeVerifier, code.codeChallenge)) return 'WRONG_CODE_VERIFIER';
    return null;
  }

  /**
   * RFC 9700: someone else has used this code, or its tokens leaked with it, so
   * what it was exchanged for ends. Only for a caller with the right verifier,
   * or anyone who sees an old code could sign people out.
   */
  async function handleReuse(tx, { code, client, request }) {
    const revokedSessions = code.sessionId
      ? await tx.endUserSessions.revoke(
          { ...clientSessions.ownerOf(code), id: code.sessionId },
          'CODE_REUSED',
        )
      : 0;
    await record(tx, {
      client,
      request,
      eventType: AUDIT_EVENTS.OAUTH_CODE_REUSED,
      metadata: { endUserId: code.endUserId, sessionId: code.sessionId, revokedSessions },
    });
  }

  async function exchangeCode({ client, body, request }) {
    const { code: value, redirect_uri: redirectUri, code_verifier: codeVerifier } = body;
    if (!value || !redirectUri || !codeVerifier) {
      throw invalidRequest('code, redirect_uri and code_verifier are required.');
    }
    const lookup = { ...contextOf(client), codeHash: hashToken(value) };
    const found = await store.authorizationCodes.find(lookup);
    if (!found) throw invalidGrant();
    const rejected = (repositories, reason) =>
      record(repositories, {
        client,
        request,
        eventType: AUDIT_EVENTS.OAUTH_TOKEN_REJECTED,
        metadata: { reason, endUserId: found.endUserId },
      });

    const problem = findProblem({ code: found, client, redirectUri, codeVerifier });
    if (problem) {
      await rejected(store, problem);
      throw invalidGrant();
    }

    const owner = clientSessions.ownerOf(found);
    // Refusing also writes, so it must commit. The error is thrown afterwards.
    const tokens = await store.transaction(async (tx) => {
      // Before the code is locked, in the same order as revoking a consent.
      if (!(await clientSessions.lockOwner(tx, owner))) {
        await rejected(tx, 'ACCOUNT_INACTIVE');
        return null;
      }
      if (!(await tx.authorizationCodes.consume({ id: found.id, now: new Date() }))) {
        const code = await tx.authorizationCodes.find(lookup);
        if (code?.consumedAt) await handleReuse(tx, { code, client, request });
        else await rejected(tx, code ? 'CODE_EXPIRED' : 'CONSENT_REVOKED');
        return null;
      }

      const started = await clientSessionService.start(tx, {
        owner,
        request,
        scopes: found.scopes,
        authentication: {
          authenticatedAt: found.authenticatedAt,
          authenticationMethods: found.authenticationMethods,
          mfaVerifiedAt: found.mfaVerifiedAt,
          mfaSource: found.mfaSource,
          ssoConnectionId: found.ssoConnectionId,
        },
        isRefreshable: client.grantTypes.includes('REFRESH_TOKEN'),
        issueOptions: { client, idTokens, request, nonce: found.nonce ?? undefined },
      });
      const sessionId = started.session.id;
      await tx.authorizationCodes.linkSession({ id: found.id, sessionId });
      await record(tx, {
        client,
        request,
        eventType: AUDIT_EVENTS.OAUTH_TOKEN_ISSUED,
        metadata: { endUserId: found.endUserId, sessionId, scopes: started.scopes },
      });
      return started;
    });
    if (!tokens) throw invalidGrant();
    return tokens;
  }

  async function refresh({ client, body, request }) {
    if (!body.refresh_token) throw invalidRequest('refresh_token is required.');
    const requestedScopes = body.scope === undefined ? undefined : parseScope(body.scope);
    if (requestedScopes === null) throw invalidScope('The scope is malformed.');
    try {
      return await clientSessionService.refresh({
        refreshToken: body.refresh_token,
        context: contextOf(client),
        request,
        issueOptions: { client, idTokens, request, requestedScopes },
      });
    } catch (err) {
      const isInvalid = err instanceof AppError && err.code === ERROR_CODES.INVALID_REFRESH_TOKEN;
      throw isInvalid ? invalidGrant() : err;
    }
  }

  const GRANTS = {
    authorization_code: { type: 'AUTHORIZATION_CODE', run: exchangeCode },
    refresh_token: { type: 'REFRESH_TOKEN', run: refresh },
  };

  return {
    async issue({ client, body, request }) {
      if (!body.grant_type) throw invalidRequest('grant_type is required.');
      if (!Object.hasOwn(GRANTS, body.grant_type)) {
        throw new OAuthError('unsupported_grant_type', 'This grant type is not supported.');
      }
      const { type, run } = GRANTS[body.grant_type];
      if (!client.grantTypes.includes(type)) {
        throw new OAuthError('unauthorized_client', 'The client may not use this grant type.');
      }
      return run({ client, body, request });
    },

    /**
     * RFC 7009. Either token ends the whole authorization, so that a client that
     * signs someone out leaves nothing behind. Says nothing about unknown tokens.
     */
    async revoke({ client, body, request }) {
      if (!body.token) throw invalidRequest('token is required.');
      const found = await tokenLookup.find(client, body.token);
      if (!found) return;
      const { owner, sessionId } = found;
      await store.transaction(async (tx) => {
        const reason = 'REVOKED_BY_CLIENT';
        if ((await tx.endUserSessions.revoke({ ...owner, id: sessionId }, reason)) === 0) return;
        await record(tx, {
          client,
          request,
          eventType: AUDIT_EVENTS.OAUTH_TOKEN_REVOKED,
          metadata: { endUserId: owner.endUserId, sessionId },
        });
      });
    },

    /**
     * RFC 7662. The answer reflects the present: a token of a session that ended
     * is not active, and scopes that were withdrawn are left out.
     */
    async introspect({ client, body }) {
      if (client.tokenEndpointAuthMethod === 'NONE') {
        throw new OAuthError('unauthorized_client', 'Only clients with a secret may do this.');
      }
      if (!body.token) throw invalidRequest('token is required.');
      const inactive = { active: false };
      const found = await tokenLookup.find(client, body.token);
      const current = found && (await tokenLookup.getCurrent(found));
      if (!current) return inactive;

      const { token, claims, owner, session } = found;
      const { authenticatedAt } = session;
      if (token && (token.consumedAt || token.revokedAt || token.expiresAt <= new Date())) {
        return inactive;
      }
      const common = {
        active: true,
        scope: current.scopes.join(' '),
        client_id: client.clientId,
        sub: getSubject(client, owner.endUserId),
        iss: issuer,
        organization_id: owner.organizationId,
        application_id: owner.applicationId,
        // RFC 9470 section 6.2, for APIs that need a stronger or newer sign-in.
        acr: acrOf(session),
        auth_time: authenticatedAt ? Math.floor(authenticatedAt.getTime() / 1000) : undefined,
      };
      if (token) return { ...common, exp: Math.floor(token.expiresAt.getTime() / 1000) };
      const { aud, exp, iat, jti, principal_type } = claims;
      return { ...common, token_type: 'Bearer', aud, exp, iat, jti, principal_type };
    },
  };
}
