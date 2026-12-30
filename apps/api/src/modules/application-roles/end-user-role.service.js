import { ERROR_CODES } from '@identityhub/shared';
import { conflictError, notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { alreadyAssignedError, invalidRolesError } from '../roles/role.service.js';
import { requireApplication } from './application-role.service.js';

const MAX_ROLES = 20;

/**
 * Lets members give end users roles in an application. End users cannot reach
 * it: their tokens are not accepted by the routes that use it.
 */
export function createEndUserRoleService({ store, authorization }) {
  /** Locks the end user, so that changes to their roles happen one at a time. */
  async function authorizeAssignment(tx, { auth, context, endUserId }) {
    const { organizationId } = context;
    await authorization.authorizeDataChange(tx, {
      auth,
      organizationId,
      permission: PERMISSIONS.END_USERS_MANAGE_ROLES,
    });
    await requireApplication(tx, context);
    if (!(await tx.endUsers.findByIdForUpdate({ organizationId, endUserId }))) {
      throw notFoundError();
    }
    return tx.endUserRoles.findAll({ context, endUserId });
  }

  const record = (tx, { auth, context, endUserId, eventType, role }) =>
    tx.auditEvents.record({
      auth,
      organizationId: context.organizationId,
      eventType,
      resourceType: 'end_user',
      resourceId: endUserId,
      metadata: { applicationId: context.applicationId, roleId: role.id, role: role.key },
    });

  return {
    async list({ auth, context, endUserId }) {
      const { organizationId } = context;
      const permission = PERMISSIONS.END_USERS_READ;
      await authorization.authorize(store, { auth, organizationId, permission });
      await requireApplication(store, context);
      if (!(await store.endUsers.findById({ organizationId, endUserId }))) throw notFoundError();
      return store.endUserRoles.findAll({ context, endUserId });
    },

    assign({ auth, context, endUserId, roleId }) {
      return store.transaction(async (tx) => {
        const current = await authorizeAssignment(tx, { auth, context, endUserId });
        const role = await tx.applicationRoles.findById({ context, roleId });
        if (!role) throw invalidRolesError();
        if (current.some(({ id }) => id === role.id)) throw alreadyAssignedError();
        if (current.length >= MAX_ROLES) {
          throw conflictError(
            ERROR_CODES.ROLE_LIMIT_REACHED,
            `An end user can have at most ${MAX_ROLES} roles in an application.`,
          );
        }

        await tx.endUserRoles.assign({ context, endUserId, roleId: role.id });
        const eventType = AUDIT_EVENTS.END_USER_ROLE_ASSIGNED;
        await record(tx, { auth, context, endUserId, eventType, role });
        return role;
      });
    },

    unassign({ auth, context, endUserId, roleId }) {
      return store.transaction(async (tx) => {
        const current = await authorizeAssignment(tx, { auth, context, endUserId });
        const role = current.find(({ id }) => id === roleId.toLowerCase());
        if (!role) throw notFoundError();

        await tx.endUserRoles.unassign({ context, endUserId, roleId: role.id });
        const eventType = AUDIT_EVENTS.END_USER_ROLE_REMOVED;
        await record(tx, { auth, context, endUserId, eventType, role });
      });
    },
  };
}
