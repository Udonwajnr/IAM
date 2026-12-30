import { createSessionRecords, requireScope, usableAt } from '../sessions/session-records.js';

export const endUserSessionCacheKey = ({ organizationId, id }) =>
  `session:end-user:${organizationId}:${id}`;

/** Sessions of end users, each in one application of their organization. */
export function createEndUserSessionRepository(client, { onSessionsRevoked }) {
  const records = createSessionRecords({
    sessions: client.endUserSession,
    refreshTokens: client.endUserRefreshToken,
    lockSession: (id) => client.$queryRaw`
      SELECT id FROM end_user_sessions WHERE id = ${id}::uuid FOR NO KEY UPDATE`,
    tokenColumnsOf: ({ organizationId }) => ({ organizationId }),
    cacheKeyOf: endUserSessionCacheKey,
    onRevoked: onSessionsRevoked,
  });

  /**
   * What would still become a session: authorization codes, and sign-ins that
   * wait for a second factor. Codes have no type, because every one of them
   * belongs to a client, and a client has no such sign-ins.
   */
  async function deletePending({ type, ...scope }) {
    await client.oAuthAuthorizationCode.deleteMany({ where: { ...scope, consumedAt: null } });
    if (type === 'OAUTH') return;
    await client.endUserMfaChallenge.deleteMany({
      where: { ...scope, ...(type && { sessionType: type }), consumedAt: null },
    });
  }

  /**
   * Ending all sessions in a scope also ends what would become new ones.
   */
  async function revoke(scope, reason) {
    const count = await records.revoke(scope, reason);
    if (!scope.id) await deletePending(scope);
    return count;
  }

  return {
    ...records,
    revoke,

    /** One page of an end user's sessions in all applications, newest first. */
    findPageWithApplication: ({ organizationId, endUserId, ...query }) =>
      records.findPage({
        owner: { organizationId, endUserId },
        include: { application: { select: { id: true, name: true } } },
        ...query,
      }),

    /** What one client received for an end user, whose ID the caller does not have. */
    findForClient: ({ organizationId, applicationId, sessionId }) =>
      client.endUserSession.findUnique({
        where: {
          ...requireScope({ id: sessionId, organizationId, applicationId }),
          type: 'OAUTH',
        },
      }),

    revokeForOrganization: ({ organizationId, reason }) => revoke({ organizationId }, reason),
    /** Ends the user's sessions in every application. Returns how many. */
    revokeForEndUser: ({ organizationId, endUserId, reason }) =>
      revoke({ organizationId, endUserId }, reason),
    /** Ends every session in one application, of any kind. */
    revokeForApplication: ({ organizationId, applicationId, reason }) =>
      revoke({ organizationId, applicationId }, reason),
    /** Ends every session that began through one identity provider. */
    revokeForSsoConnection: ({ organizationId, ssoConnectionId, reason }) =>
      revoke({ organizationId, ssoConnectionId }, reason),
    /** Ends every session of the organization that did not begin with single sign-on. */
    async revokeWithoutSso({ organizationId, reason }) {
      const count = await records.revokeWhere(
        { ...requireScope({ organizationId }), ssoConnectionId: null },
        reason,
      );
      await deletePending({ ...requireScope({ organizationId }), ssoConnectionId: null });
      return count;
    },
    /**
     * Ends every session without a second factor, and codes that would become
     * one. Waiting sign-ins stay: they are asked for it before they finish.
     */
    async revokeWithoutMfa({ reason, ...scope }) {
      const where = { ...requireScope(scope), mfaVerifiedAt: null };
      const count = await records.revokeWhere(where, reason);
      await client.oAuthAuthorizationCode.deleteMany({ where: { ...where, consumedAt: null } });
      return count;
    },
    /** Ends what one client received for one end user, but not their own sign-ins. */
    revokeForClient: ({ organizationId, applicationId, endUserId, reason }) =>
      revoke({ organizationId, applicationId, endUserId, type: 'OAUTH' }, reason),
  };
}

/**
 * The sign-ins of end users at the authorization server. The same table, but
 * the token is a cookie that is stored with the session and never rotated.
 */
export function createBrowserSessionRepository(client, options) {
  const sessions = createEndUserSessionRepository(client, options);
  return {
    ...sessions,
    create: ({ tokenHash, fields, ...input }) =>
      sessions.create({ ...input, fields: { ...fields, browserTokenHash: tokenHash } }),

    /** The usable session of a cookie, in exactly one application. */
    findByToken: ({ tokenHash, organizationId, applicationId }) =>
      client.endUserSession.findUnique({
        where: {
          browserTokenHash: tokenHash,
          ...requireScope({ organizationId, applicationId }),
          ...usableAt(new Date()),
        },
      }),
  };
}
