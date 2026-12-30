import { ERROR_CODES } from '@identityhub/shared';
import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { AppError, conflictError, notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { comparePermissions, findChanges } from './role-changes.js';

export const keyTakenError = (cause) =>
  conflictError(ERROR_CODES.KEY_TAKEN, 'This key is already in use. Choose another.', cause);

export const invalidPermissionsError = () =>
  new AppError({
    statusCode: 400,
    code: ERROR_CODES.INVALID_PERMISSIONS,
    message: 'One or more permissions do not exist here.',
  });

/**
 * Manages the roles of members. Everyone with a role gets a change to it at
 * once, so every change needs the authority to grant the role as it was and as
 * it becomes.
 */
export function createRoleService({ store, authorization }) {
  async function findRole(repositories, { organizationId, roleId }) {
    const role = await repositories.roles.findById({ organizationId, roleId });
    if (!role) throw notFoundError();
    return role;
  }

  /** Authorizes a change to a custom role, and returns the role as it is now. */
  async function authorizeRoleChange(tx, { auth, organizationId, roleId, permission }) {
    const access = await authorization.authorizeChange(tx, { auth, organizationId, permission });
    const role = await findRole(tx, { organizationId, roleId });
    if (role.isSystem) {
      throw conflictError(
        ERROR_CODES.SYSTEM_ROLE_PROTECTED,
        'System roles cannot be changed or deleted. Create a role of your own instead.',
      );
    }
    authorization.requireCoverage(access, [role]);
    return { access, role };
  }

  /** Loads permissions that the caller wants to put in a role, and returns their keys. */
  async function findGrantablePermissions(tx, { access, permissionIds }) {
    const permissions = await tx.roles.findPermissionsByIds(permissionIds);
    if (permissions.length !== permissionIds.length) throw invalidPermissionsError();
    const keys = permissions.map(({ key }) => key);
    authorization.requireCoverage(access, [{ permissions: keys }]);
    return keys;
  }

  const record = (tx, { auth, organizationId, roleId, eventType, metadata }) =>
    tx.auditEvents.record({
      auth,
      organizationId,
      eventType,
      resourceType: 'role',
      resourceId: roleId,
      metadata,
    });

  const authorizeRead = ({ auth, organizationId }) =>
    authorization.authorize(store, { auth, organizationId, permission: PERMISSIONS.ROLES_READ });

  return {
    async list({ auth, organizationId, cursor, limit }) {
      await authorizeRead({ auth, organizationId });
      return store.roles.findPage({ organizationId, cursor, limit });
    },

    async get({ auth, organizationId, roleId }) {
      await authorizeRead({ auth, organizationId });
      return findRole(store, { organizationId, roleId });
    },

    async listCatalog({ auth, organizationId }) {
      await authorizeRead({ auth, organizationId });
      return store.roles.findAllPermissions();
    },

    async listPermissions({ auth, organizationId, roleId }) {
      await authorizeRead({ auth, organizationId });
      await findRole(store, { organizationId, roleId });
      return store.roles.findPermissionsOfRole({ organizationId, roleId });
    },

    async create({ auth, organizationId, key, name, description, permissionIds }) {
      try {
        return await store.transaction(async (tx) => {
          const access = await authorization.authorizeChange(tx, {
            auth,
            organizationId,
            permission: PERMISSIONS.ROLES_CREATE,
          });
          const permissions = await findGrantablePermissions(tx, { access, permissionIds });
          const roleId = await tx.roles.create({
            organizationId,
            key,
            name,
            description,
            permissionIds,
          });
          await record(tx, {
            auth,
            organizationId,
            roleId,
            eventType: AUDIT_EVENTS.ROLE_CREATED,
            metadata: { key, name, permissions },
          });
          return findRole(tx, { organizationId, roleId });
        });
      } catch (err) {
        throw isUniqueViolation(err, 'roles_organization_id_key_key') ? keyTakenError(err) : err;
      }
    },

    update({ auth, organizationId, roleId, changes }) {
      return store.transaction(async (tx) => {
        const { role } = await authorizeRoleChange(tx, {
          auth,
          organizationId,
          roleId,
          permission: PERMISSIONS.ROLES_UPDATE,
        });
        const values = findChanges(role, changes);
        if (Object.keys(values).length === 0) return role;

        await tx.roles.update({ organizationId, roleId, changes });
        await record(tx, {
          auth,
          organizationId,
          roleId,
          eventType: AUDIT_EVENTS.ROLE_UPDATED,
          metadata: { key: role.key, values },
        });
        return findRole(tx, { organizationId, roleId });
      });
    },

    replacePermissions({ auth, organizationId, roleId, permissionIds }) {
      return store.transaction(async (tx) => {
        const { access, role } = await authorizeRoleChange(tx, {
          auth,
          organizationId,
          roleId,
          permission: PERMISSIONS.ROLES_UPDATE,
        });
        const permissions = await findGrantablePermissions(tx, { access, permissionIds });
        const { added, removed } = comparePermissions(role.permissions, permissions);
        if (added.length > 0 || removed.length > 0) {
          await tx.roles.replacePermissions({ organizationId, roleId, permissionIds });
          await record(tx, {
            auth,
            organizationId,
            roleId,
            eventType: AUDIT_EVENTS.ROLE_PERMISSIONS_CHANGED,
            metadata: { key: role.key, added, removed },
          });
        }
        return tx.roles.findPermissionsOfRole({ organizationId, roleId });
      });
    },

    /** Refused while in use, because a member always has at least one role. */
    remove({ auth, organizationId, roleId }) {
      return store.transaction(async (tx) => {
        const { role } = await authorizeRoleChange(tx, {
          auth,
          organizationId,
          roleId,
          permission: PERMISSIONS.ROLES_DELETE,
        });
        if (await tx.roles.isInUse({ organizationId, roleId })) {
          throw conflictError(
            ERROR_CODES.ROLE_IN_USE,
            'Members have this role, or a pending invitation offers it. Take it away first.',
          );
        }
        await tx.roles.remove({ organizationId, roleId });
        await record(tx, {
          auth,
          organizationId,
          roleId,
          eventType: AUDIT_EVENTS.ROLE_DELETED,
          metadata: { key: role.key, name: role.name, permissions: role.permissions },
        });
      });
    },
  };
}

export const invalidRolesError = () =>
  new AppError({
    statusCode: 400,
    code: ERROR_CODES.INVALID_ROLES,
    message: 'One or more roles do not exist here.',
  });

export const alreadyAssignedError = () =>
  conflictError(ERROR_CODES.ROLE_ALREADY_ASSIGNED, 'This role has already been assigned.');

/**
 * Loads roles that the caller wants to grant. A role of another organization
 * gets the same answer as one that does not exist.
 */
export async function findGrantableRoles(
  store,
  { authorization, access, organizationId, roleIds },
) {
  const roles = await store.roles.findByIds({ organizationId, roleIds });
  if (roles.length !== roleIds.length) throw invalidRolesError();
  authorization.requireCoverage(access, roles);
  return roles;
}
