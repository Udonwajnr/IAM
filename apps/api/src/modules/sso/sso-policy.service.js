import { ERROR_CODES } from '@identityhub/shared';
import { conflictError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { findChanges } from '../roles/role-changes.js';

/** Whether the end users of an organization must use single sign-on. */
export function createSsoPolicyService({ store, authorization }) {
  return {
    async get({ auth, organizationId }) {
      const permission = PERMISSIONS.SSO_CONNECTIONS_READ;
      await authorization.authorize(store, { auth, organizationId, permission });
      return store.ssoPolicies.find({ organizationId });
    },

    /**
     * Requiring single sign-on also ends every session that began with a
     * password, so that it applies to everyone at once. Signing in waits for
     * this transaction, and then sees the new rule.
     */
    update({ auth, organizationId, changes }) {
      return store.transaction(async (tx) => {
        const permission = PERMISSIONS.SSO_POLICY_UPDATE;
        await authorization.authorizeChange(tx, { auth, organizationId, permission });
        const before = await tx.ssoPolicies.find({ organizationId });
        const values = findChanges(before, changes);
        if (Object.keys(values).length === 0) return before;

        const { defaultConnectionId } = changes;
        const isKnown =
          !defaultConnectionId ||
          (await tx.ssoConnections.findById({ organizationId, connectionId: defaultConnectionId }));
        if (!isKnown) {
          throw conflictError(
            ERROR_CODES.INVALID_SSO_CONNECTION,
            'The organization has no such connection.',
          );
        }

        const policy = await tx.ssoPolicies.save({ organizationId, changes });
        const { defaultConnection, hasDomains } = await tx.ssoPolicies.findWaysToSignIn({
          organizationId,
        });
        if (policy.enforcement === 'REQUIRED' && !defaultConnection && !hasDomains) {
          throw conflictError(
            ERROR_CODES.SSO_CONNECTION_NOT_USABLE,
            'Nobody could sign in. Choose an active default connection, or let a verified domain lead to one.',
          );
        }
        const revokedSessions =
          values.enforcement?.after === 'REQUIRED'
            ? await tx.endUserSessions.revokeWithoutSso({ organizationId, reason: 'SSO_REQUIRED' })
            : undefined;
        await tx.auditEvents.record({
          auth,
          organizationId,
          eventType: AUDIT_EVENTS.SSO_POLICY_UPDATED,
          resourceType: 'organization',
          resourceId: organizationId,
          metadata: { values, ...(revokedSessions !== undefined && { revokedSessions }) },
        });
        return policy;
      });
    },
  };
}
