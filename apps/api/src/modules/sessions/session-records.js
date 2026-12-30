import { pageArguments } from '../../lib/pagination.js';

const REUSABLE = { consumedAt: null, revokedAt: null };

/** The where clause for sessions that can still be used. */
export const usableAt = (now) => ({
  revokedAt: null,
  expiresAt: { gt: now },
  idleExpiresAt: { gt: now },
});

const STATUS_FILTERS = {
  ACTIVE: usableAt,
  EXPIRED: (now) => ({
    revokedAt: null,
    OR: [{ expiresAt: { lte: now } }, { idleExpiresAt: { lte: now } }],
  }),
  REVOKED: () => ({ revokedAt: { not: null } }),
};

/**
 * Prisma ignores a filter whose value is undefined, so a missing ID would match
 * the sessions of everyone.
 */
export function requireScope(scope) {
  const values = Object.values(scope);
  if (values.length === 0 || values.some((value) => !value)) {
    throw new TypeError('Every part of the session scope is required');
  }
  return scope;
}

/**
 * Queries that work the same for both kinds of sessions. Each kind passes its
 * own tables, so neither can reach the records of the other.
 *
 * @param sessions, refreshTokens The Prisma models.
 * @param lockSession Locks one session row until the transaction ends.
 * @param tokenColumnsOf Columns that a token copies from its session's owner.
 * @param cacheKeyOf Names a session in the cache.
 * @param onRevoked Receives the cache keys of revoked sessions. The store
 *   passes them on once the transaction has committed.
 */
export function createSessionRecords({
  sessions,
  refreshTokens,
  lockSession,
  tokenColumnsOf = () => ({}),
  cacheKeyOf,
  onRevoked,
}) {
  /**
   * Ends all usable sessions in a scope, and returns how many. Expired ones are
   * left alone, so that the history says what really ended them.
   *
   * Sessions come before tokens. A refresh holds its session's lock, so this
   * waits for it, and then also sees the token it added.
   */
  async function revokeWhere(scope, reason) {
    const now = new Date();
    const revoked = await sessions.updateManyAndReturn({
      where: { ...scope, ...usableAt(now) },
      data: { revokedAt: now, revokedReason: reason },
      select: { id: true },
    });
    await refreshTokens.updateMany({
      where: { revokedAt: null, session: scope },
      data: { revokedAt: now },
    });
    await onRevoked(revoked.map(({ id }) => cacheKeyOf({ ...scope, id })));
    return revoked.length;
  }

  return {
    lockSession,
    revoke: (scope, reason) => revokeWhere(requireScope(scope), reason),
    /** For a condition that the caller has already scoped, and where null means null. */
    revokeWhere,

    async create({ owner, fields, expiresAt, idleExpiresAt, ipAddress, userAgent, tokenHash }) {
      const session = await sessions.create({
        data: { ...fields, ...requireScope(owner), expiresAt, idleExpiresAt, ipAddress, userAgent },
      });
      if (!tokenHash) return session;
      await refreshTokens.create({
        data: {
          ...tokenColumnsOf(owner),
          sessionId: session.id,
          tokenHash,
          expiresAt: idleExpiresAt,
        },
        select: { id: true },
      });
      return session;
    },

    findUsable({ id, owner, now }) {
      return sessions.findUnique({ where: { id, ...requireScope(owner), ...usableAt(now) } });
    },

    async exists({ id, owner }) {
      const where = { id, ...requireScope(owner) };
      return (await sessions.findUnique({ where, select: { id: true } })) !== null;
    },

    /** @param include Records to load with each session. */
    findPage({ owner, status, cursor, limit, include }) {
      const { where, ...page } = pageArguments({ cursor, limit, order: 'desc' });
      const statusFilter = status ? STATUS_FILTERS[status](new Date()) : {};
      return sessions.findMany({
        where: { AND: [requireScope(owner), statusFilter, where] },
        include,
        ...page,
      });
    },

    /** Notes a new proof of who the owner is. */
    raise: ({ id, owner, fields }) =>
      sessions.update({
        where: { id, ...requireScope(owner) },
        data: fields,
        select: { id: true },
      }),

    /** Ends all sessions of someone except the one they are using. */
    revokeOthers: ({ owner, exceptId, reason }) =>
      revokeWhere(
        { ...requireScope(owner), id: { not: requireScope({ exceptId }).exceptId } },
        reason,
      ),

    /** Does nothing when another request was faster. */
    async recordActivity({ id, now, before }) {
      await sessions.updateMany({
        where: { id, lastActivityAt: { lt: before } },
        data: { lastActivityAt: now },
      });
    },

    /** The token with its session. `context` limits where it may be used. */
    findRefreshToken({ tokenHash, context }) {
      return refreshTokens.findUnique({
        where: { tokenHash, session: context },
        include: { session: true },
      });
    },

    /**
     * Uses up a token and adds its successor. The condition and the unique
     * constraint on `rotatedFromId` each make a second use impossible, even if
     * the caller had not locked the session.
     */
    async rotateRefreshToken({ token, owner, tokenHash, idleExpiresAt, now }) {
      const { count } = await refreshTokens.updateMany({
        where: { id: token.id, ...REUSABLE },
        data: { consumedAt: now },
      });
      if (count !== 1) throw new Error('The refresh token was used by another request');

      await refreshTokens.create({
        data: {
          ...tokenColumnsOf(owner),
          sessionId: token.sessionId,
          familyId: token.familyId,
          rotatedFromId: token.id,
          tokenHash,
          expiresAt: idleExpiresAt,
        },
        select: { id: true },
      });
      return sessions.update({
        where: { id: token.sessionId },
        data: { idleExpiresAt, lastRefreshedAt: now, lastActivityAt: now },
      });
    },

    /** Makes every token of one chain unusable. Returns how many still were not. */
    async revokeTokenFamily({ sessionId, familyId, now }) {
      const { count } = await refreshTokens.updateMany({
        where: { sessionId, familyId, revokedAt: null },
        data: { revokedAt: now },
      });
      return count;
    },
  };
}
