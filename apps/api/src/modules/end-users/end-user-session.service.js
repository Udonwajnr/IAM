import { notFoundError } from '../../lib/errors.js';
import { END_USER_SESSION_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';

const REASON = 'REVOKED_BY_ADMINISTRATOR';

/** What administrators see and end of an end user's sessions, in all applications. */
export function createEndUserSessionService({ store, authorization }) {
  /** Authorizes a change, and locks the end user as signing in does. */
  async function lockEndUser(tx, { auth, organizationId, endUserId }) {
    const permission = PERMISSIONS.END_USERS_MANAGE_SESSIONS;
    await authorization.authorizeDataChange(tx, { auth, organizationId, permission });
    if (!(await tx.endUsers.findByIdForUpdate({ organizationId, endUserId }))) {
      throw notFoundError();
    }
  }

  return {
    async list({ auth, organizationId, endUserId, ...query }) {
      const permission = PERMISSIONS.END_USERS_READ;
      await authorization.authorize(store, { auth, organizationId, permission });
      if (!(await store.endUsers.findById({ organizationId, endUserId }))) throw notFoundError();
      return store.endUserSessions.findPageWithApplication({ organizationId, endUserId, ...query });
    },

    /** Ending a session again changes nothing. */
    revoke({ auth, organizationId, endUserId, sessionId }) {
      return store.transaction(async (tx) => {
        await lockEndUser(tx, { auth, organizationId, endUserId });
        const owner = { organizationId, endUserId };
        if (!(await tx.endUserSessions.exists({ id: sessionId, owner }))) throw notFoundError();
        if ((await tx.endUserSessions.revoke({ ...owner, id: sessionId }, REASON)) === 0) return;
        await tx.auditEvents.record({
          auth,
          organizationId,
          eventType: END_USER_SESSION_EVENTS.REVOKED,
          resourceType: 'end_user_session',
          resourceId: sessionId,
          metadata: { endUserId, reason: REASON },
        });
      });
    },

    revokeAll({ auth, organizationId, endUserId }) {
      return store.transaction(async (tx) => {
        await lockEndUser(tx, { auth, organizationId, endUserId });
        const revokedSessions = await tx.endUserSessions.revokeForEndUser({
          organizationId,
          endUserId,
          reason: REASON,
        });
        await tx.auditEvents.record({
          auth,
          organizationId,
          eventType: END_USER_SESSION_EVENTS.ALL_REVOKED,
          resourceType: 'end_user',
          resourceId: endUserId,
          metadata: { reason: REASON, revokedSessions },
        });
        return revokedSessions;
      });
    },
  };
}
