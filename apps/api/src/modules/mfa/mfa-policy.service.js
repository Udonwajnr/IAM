import { ERROR_CODES } from '@identityhub/shared';
import { conflictError, notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { findChanges } from '../roles/role-changes.js';
import { combineEndUserRules, isInForce } from './mfa-policy.repository.js';

/**
 * Who must have a second factor. An organization decides for its members and its
 * end users, and an application can only add to that.
 *
 * A new requirement also ends the sessions that do not meet it. What this cannot
 * see, such as a grace period that ends or a member who becomes an
 * administrator, is noticed when a session is refreshed.
 */
export function createMfaPolicyService({ store, authorization }) {
  const read = (input) =>
    authorization.authorize(store, { ...input, permission: PERMISSIONS.MFA_POLICY_READ });
  const authorizeUpdate = (tx, input) =>
    authorization.authorizeChange(tx, { ...input, permission: PERMISSIONS.MFA_POLICY_UPDATE });

  const withEffective = async (repositories, { policy, organizationId }) => ({
    policy,
    effective: combineEndUserRules([
      policy,
      await repositories.mfaPolicies.findForOrganization({ organizationId }),
    ]),
  });

  /** Ends what end users have without a second factor, in this scope. */
  const endWeakEndUserSessions = (tx, scope) =>
    tx.endUserSessions.revokeWithoutMfa({ ...scope, reason: 'MFA_REQUIRED' });

  return {
    async getForOrganization({ auth, organizationId }) {
      await read({ auth, organizationId });
      return store.mfaPolicies.findForOrganization({ organizationId });
    },

    async getForApplication({ auth, organizationId, applicationId }) {
      await read({ auth, organizationId });
      const context = { organizationId, applicationId };
      if (!(await store.applications.findById(context))) throw notFoundError();
      const policy = await store.mfaPolicies.findForApplication(context);
      return withEffective(store, { policy, organizationId });
    },

    replaceForOrganization({ auth, organizationId, fields }) {
      return store.transaction(async (tx) => {
        await authorizeUpdate(tx, { auth, organizationId });
        const before = await tx.mfaPolicies.findForOrganization({ organizationId });
        const values = findChanges(before, fields);
        if (Object.keys(values).length === 0) return before;

        const now = new Date();
        const { memberRequirement } = values;
        // Whoever asks this of others knows then that it works for them.
        if (
          memberRequirement &&
          memberRequirement.after !== 'OPTIONAL' &&
          !(await tx.userMfa.hasActive({ userId: auth.userId }))
        ) {
          throw conflictError(
            ERROR_CODES.MFA_NOT_SET_UP,
            'Set up a second factor for your own account before you require one of members.',
          );
        }

        const policy = await tx.mfaPolicies.saveForOrganization({
          organizationId,
          changes: fields,
        });
        const revokedSessions = {};
        if (isInForce(policy.memberRequirement, policy.memberGraceEndsAt, now)) {
          const userIds = await tx.mfaPolicies.findRequiredUserIds({ organizationId, now });
          revokedSessions.members = await tx.sessions.revokeWithoutMfa({
            userIds,
            reason: 'MFA_REQUIRED',
          });
        }
        if (isInForce(policy.endUserRequirement, policy.endUserGraceEndsAt, now)) {
          revokedSessions.endUsers = await endWeakEndUserSessions(tx, { organizationId });
        }
        await tx.auditEvents.record({
          auth,
          organizationId,
          eventType: AUDIT_EVENTS.MFA_POLICY_UPDATED,
          resourceType: 'organization',
          resourceId: organizationId,
          metadata: { values, revokedSessions },
        });
        return policy;
      });
    },

    replaceForApplication({ auth, organizationId, applicationId, fields }) {
      return store.transaction(async (tx) => {
        const context = { organizationId, applicationId };
        await authorizeUpdate(tx, { auth, organizationId });
        if (!(await tx.applications.findByIdForUpdate(context))) throw notFoundError();
        const before = await tx.mfaPolicies.findForApplication(context);
        const values = findChanges(before, fields);
        if (Object.keys(values).length === 0) {
          return withEffective(tx, { policy: before, organizationId });
        }
        const policy = await tx.mfaPolicies.saveForApplication({ ...context, changes: fields });
        const revokedSessions = isInForce(
          policy.endUserRequirement,
          policy.endUserGraceEndsAt,
          new Date(),
        )
          ? await endWeakEndUserSessions(tx, context)
          : 0;
        await tx.auditEvents.record({
          auth,
          organizationId,
          eventType: AUDIT_EVENTS.MFA_POLICY_UPDATED,
          resourceType: 'application',
          resourceId: applicationId,
          metadata: { values, revokedSessions },
        });
        return withEffective(tx, { policy, organizationId });
      });
    },
  };
}
