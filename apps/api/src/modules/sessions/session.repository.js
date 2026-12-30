import { createSessionRecords, requireScope } from './session-records.js';

export const userSessionCacheKey = ({ id }) => `session:user:${id}`;

/**
 * Sessions of administrative users. Those of end users are in EndUserSession.
 *
 * A session belongs to the person, not to an organization, so signing in once
 * gives access to all of theirs. `organizationId` is empty for all sessions made
 * by signing in.
 */
export function createSessionRepository(client, { onSessionsRevoked }) {
  const records = createSessionRecords({
    sessions: client.session,
    refreshTokens: client.refreshToken,
    lockSession: (id) => client.$queryRaw`
      SELECT id FROM sessions WHERE id = ${id}::uuid FOR NO KEY UPDATE`,
    cacheKeyOf: userSessionCacheKey,
    onRevoked: onSessionsRevoked,
  });

  const endPendingSignIns = ({ userId }) =>
    client.userMfaChallenge.deleteMany({
      where: { ...requireScope({ userId }), purpose: { not: 'STEP_UP' }, consumedAt: null },
    });

  /** Ending all sessions of a user also ends sign-ins that wait for a second factor. */
  async function revoke(scope, reason) {
    const count = await records.revoke(scope, reason);
    const { userId, ...rest } = scope;
    if (userId && Object.keys(rest).length === 0) {
      await client.userMfaChallenge.deleteMany({ where: { userId, consumedAt: null } });
    }
    return count;
  }

  return {
    ...records,
    revoke,
    /** Ends sign-ins that wait for a second factor, but no session. */
    endPendingSignIns,
    revokeForUser: ({ userId, reason }) => revoke({ userId }, reason),
    /** Ends the sessions of these people that began without a second factor. */
    revokeWithoutMfa: ({ userIds, reason }) =>
      records.revokeWhere({ userId: { in: userIds }, mfaVerifiedAt: null }, reason),
    // These two end only sessions that are limited to the organization. Access
    // through other sessions ends with the membership, which every request checks.
    revokeForOrganization: ({ organizationId, reason }) =>
      records.revoke({ organizationId }, reason),
    revokeForMember: ({ organizationId, userId, reason }) =>
      records.revoke({ organizationId, userId }, reason),
  };
}
