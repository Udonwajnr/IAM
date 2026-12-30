import { ERROR_CODES } from '@identityhub/shared';
import { AppError, notFoundError } from '../../lib/errors.js';
import { generateToken, hashToken } from '../../lib/tokens.js';
import { ACTOR_TYPES } from '../audit/audit-catalog.js';

const ACTIVITY_INTERVAL_MS = 5 * 60 * 1000;

/** One answer for every reason, so it says nothing about tokens that were guessed or stolen. */
export function invalidRefreshTokenError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.INVALID_REFRESH_TOKEN,
    message: 'The session has ended. Sign in again.',
  });
}

const isExpired = (session, now) => session.expiresAt <= now || session.idleExpiresAt <= now;

/** Why a refresh token cannot be used, or null. Call while its session is locked. */
function findProblem({ token, isOwnerActive, now }) {
  const { session } = token;
  if (session.revokedAt) return 'SESSION_REVOKED';
  if (token.revokedAt) return 'TOKEN_REVOKED';
  if (isExpired(session, now)) return 'SESSION_EXPIRED';
  if (token.consumedAt) return 'TOKEN_REUSED';
  if (token.expiresAt <= now) return 'TOKEN_EXPIRED';
  if (!isOwnerActive) return 'ACCOUNT_INACTIVE';
  return null;
}

/**
 * The lifecycle of one kind of session: starting, refreshing, checking and
 * ending. PostgreSQL decides. The cache only saves queries.
 *
 * @param domain What is particular to this kind. See session-domains.js.
 * @param lifetimes `{ idleSeconds, absoluteSeconds }`
 */
export function createSessionService({ store, domain, accessTokens, cache, lifetimes }) {
  const { events } = domain;
  const sessionsOf = (repositories) => domain.repository(repositories);

  const getIdleExpiry = (now, expiresAt) =>
    new Date(Math.min(now.getTime() + lifetimes.idleSeconds * 1000, expiresAt.getTime()));

  /**
   * `isActorKnown` is false when the request may come from someone else.
   * `actorType` replaces who usually does this, when IdentityHub did it.
   */
  function record(
    tx,
    { owner, sessionId, eventType, request, metadata, isActorKnown = true, actorType },
  ) {
    const { actorUserId, organizationId, metadata: ownerMetadata } = domain.auditFieldsOf(owner);
    return tx.auditEvents.record({
      auth: { userId: isActorKnown ? actorUserId : undefined, actorType, request },
      organizationId,
      eventType,
      resourceType: domain.resourceType,
      resourceId: sessionId,
      metadata: { ...ownerMetadata, ...metadata },
    });
  }

  /**
   * Everything the client receives. Part of the transaction, so a failure
   * undoes the rest: a refresh that cannot be answered uses up no token.
   */
  async function toTokens(tx, session, refreshToken, issueOptions) {
    return {
      ...(await domain.issueAccessToken(accessTokens, session, { tx, ...issueOptions })),
      refreshToken,
      refreshTokenExpiresAt: session.idleExpiresAt,
      session,
    };
  }

  /** Records a refresh that is refused, and ends what must not continue. */
  async function refuse(tx, { problem, token, owner, request, now }) {
    const sessions = sessionsOf(tx);
    const { sessionId, familyId } = token;
    const event = { owner, sessionId, request, isActorKnown: false };

    if (problem === 'TOKEN_REUSED') {
      // Two parties have had this token, and one may be a thief. It is not
      // possible to tell which one is calling, so neither can continue.
      const revokedTokens = await sessions.revokeTokenFamily({ sessionId, familyId, now });
      await sessions.revoke({ ...owner, id: sessionId }, 'TOKEN_REUSE');
      await record(tx, { ...event, eventType: events.TOKEN_REUSED, metadata: { familyId } });
      await record(tx, {
        ...event,
        eventType: events.TOKEN_FAMILY_REVOKED,
        metadata: { familyId, revokedTokens },
      });
      await record(tx, {
        ...event,
        eventType: events.REVOKED,
        metadata: { reason: 'TOKEN_REUSE' },
        actorType: ACTOR_TYPES.SYSTEM,
      });
      return;
    }

    if (problem === 'SESSION_EXPIRED') {
      // Later attempts find the token revoked, so expiry is recorded once.
      await sessions.revokeTokenFamily({ sessionId, familyId, now });
      await record(tx, { ...event, eventType: events.EXPIRED });
      return;
    }

    if (problem === 'MFA_REQUIRED') {
      await sessions.revoke({ ...owner, id: sessionId }, problem);
      await record(tx, {
        ...event,
        eventType: events.REVOKED,
        metadata: { reason: problem },
        actorType: ACTOR_TYPES.SYSTEM,
      });
      return;
    }

    await record(tx, {
      ...event,
      eventType: events.REFRESH_REJECTED,
      metadata: { reason: problem },
    });
  }

  return {
    /**
     * Starts a session for someone whose credentials were just verified. Returns
     * null when the account, or what it signs in to, is no longer active.
     *
     * @param scopes What the session is limited to, for clients of OAuth.
     * @param authentication `{ authenticatedAt, authenticationMethods,
     *   ssoConnectionId }`: when, how and through which identity provider the end
     *   user proved who they are. Refreshing does not change it.
     * @param isRefreshable Whether to give out a refresh token.
     * @param issueOptions Passed to `domain.issueAccessToken`.
     */
    async start(
      tx,
      { owner, request, scopes, authentication, isRefreshable = true, issueOptions },
    ) {
      if (!(await domain.lockOwner(tx, owner))) return null;

      const now = new Date();
      const expiresAt = new Date(now.getTime() + lifetimes.absoluteSeconds * 1000);
      const token = domain.tokenPrefix + generateToken();
      const session = await sessionsOf(tx).create({
        owner,
        fields: { ...domain.kind, ...authentication, scopes },
        expiresAt,
        idleExpiresAt: getIdleExpiry(now, expiresAt),
        ipAddress: request.ipAddress,
        userAgent: request.userAgent,
        tokenHash: isRefreshable ? hashToken(token) : null,
      });
      await record(tx, { owner, sessionId: session.id, eventType: events.CREATED, request });
      if (domain.hasOnlyCookie) return { cookieToken: token, session };
      return toTokens(tx, session, isRefreshable ? token : undefined, issueOptions);
    },

    /**
     * Exchanges a refresh token for a new pair. Requests with the same token are
     * handled one after another, because each locks the session first. The second
     * one finds the token used up, which counts as reuse.
     *
     * @param context Where the token is being used. A token that belongs
     *   elsewhere, or to another kind of session, is treated as unknown.
     */
    async refresh({ refreshToken, context: givenContext, request, issueOptions }) {
      const context = { ...givenContext, ...domain.kind };
      const tokenHash = hashToken(refreshToken);
      const found = await sessionsOf(store).findRefreshToken({ tokenHash, context });
      if (!found) throw invalidRefreshTokenError();
      const owner = domain.ownerOf(found.session);

      // Refusing also writes, so it must commit. The error is thrown afterwards.
      const tokens = await store.transaction(async (tx) => {
        const sessions = sessionsOf(tx);
        const isOwnerActive = await domain.lockOwner(tx, owner);
        await sessions.lockSession(found.sessionId);
        const token = await sessions.findRefreshToken({ tokenHash, context });
        if (!token) return null;

        const now = new Date();
        // A policy, or the roles that it depends on, may be newer than the session.
        const problem =
          findProblem({ token, isOwnerActive, now }) ??
          (!token.session.mfaVerifiedAt && (await domain.isMfaRequired(tx, owner))
            ? 'MFA_REQUIRED'
            : null);
        if (problem) {
          await refuse(tx, { problem, token, owner, request, now });
          return null;
        }

        const newRefreshToken = domain.tokenPrefix + generateToken();
        const session = await sessions.rotateRefreshToken({
          token,
          owner,
          tokenHash: hashToken(newRefreshToken),
          idleExpiresAt: getIdleExpiry(now, token.session.expiresAt),
          now,
        });
        await record(tx, {
          owner,
          sessionId: session.id,
          eventType: events.TOKEN_ROTATED,
          request,
          metadata: { familyId: token.familyId },
        });
        return toTokens(tx, session, newRefreshToken, issueOptions);
      });

      if (!tokens) throw invalidRefreshTokenError();
      return tokens;
    },

    /** Whether the session of an access token can still be used. */
    async isUsable({ sessionId, owner }) {
      const key = domain.cacheKeyOf({ ...owner, id: sessionId });
      const cached = await cache.get(key);
      if (cached) return cached.isValid;

      const now = new Date();
      const session = await sessionsOf(store).findUsable({ id: sessionId, owner, now });
      if (!session) return false;

      await cache.rememberValid(key, session.idleExpiresAt);
      const before = new Date(now.getTime() - ACTIVITY_INTERVAL_MS);
      if (session.lastActivityAt < before) {
        await sessionsOf(store).recordActivity({ id: sessionId, now, before });
      }
      return true;
    },

    list: ({ owner, ...query }) => sessionsOf(store).findPage({ owner, ...query }),

    /** Ends one session of the owner. Ending it again changes nothing. */
    async revoke({ owner, sessionId, reason, request }) {
      await store.transaction(async (tx) => {
        const sessions = sessionsOf(tx);
        if (!(await sessions.exists({ id: sessionId, owner }))) throw notFoundError();
        if ((await sessions.revoke({ ...owner, id: sessionId }, reason)) === 0) return;
        await record(tx, {
          owner,
          sessionId,
          eventType: events.REVOKED,
          request,
          metadata: { reason },
        });
      });
    },

    /** Ends all sessions of the owner, including the current one. */
    revokeAll({ owner, request }) {
      return store.transaction(async (tx) => {
        const revokedSessions = await sessionsOf(tx).revoke(owner, 'REVOKED_BY_OWNER');
        await record(tx, {
          owner,
          eventType: events.ALL_REVOKED,
          request,
          metadata: { revokedSessions },
        });
        return revokedSessions;
      });
    },
  };
}
