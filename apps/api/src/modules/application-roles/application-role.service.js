import { ERROR_CODES } from '@identityhub/shared';
import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { conflictError, notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { comparePermissions, findChanges } from '../roles/role-changes.js';
import { invalidPermissionsError, keyTakenError } from '../roles/role.service.js';
import { MAX_PERMISSIONS } from '../roles/role.schemas.js';

/** The same answer whether it does not exist or belongs to someone else. */
export async function requireApplication(repositories, context) {
  if (!(await repositories.applications.exists(context))) throw notFoundError();
}

/**
 * Lets members define the roles and permissions of an application. These say
 * what end users may do in the application, and give no access to IdentityHub.
 * `context` is the organization and application from the path.
 *
 * Changes lock the whole organization. They are rare, and giving someone a role
 * then never meets one that is being deleted.
 */
export function createApplicationRoleService({ store, authorization }) {
  async function authorizeRead({ auth, context }) {
    const { organizationId } = context;
    const permission = PERMISSIONS.APPLICATION_ROLES_READ;
    await authorization.authorize(store, { auth, organizationId, permission });
    await requireApplication(store, context);
  }

  async function authorizeChange(tx, { auth, context, permission }) {
    const { organizationId } = context;
    await authorization.authorizeChange(tx, { auth, organizationId, permission });
    await requireApplication(tx, context);
  }

  async function findRole(repositories, { context, roleId }) {
    const role = await repositories.applicationRoles.findById({ context, roleId });
    if (!role) throw notFoundError();
    return role;
  }

  async function findPermission(repositories, { context, permissionId }) {
    const permission = await repositories.applicationRoles.findPermissionById({
      context,
      permissionId,
    });
    if (!permission) throw notFoundError();
    return permission;
  }

  /** Permission keys for IDs that must all belong to this application. */
  async function findPermissionKeys(tx, { context, permissionIds }) {
    const permissions = await tx.applicationRoles.findPermissionsByIds({ context, permissionIds });
    if (permissions.length !== permissionIds.length) throw invalidPermissionsError();
    return permissions.map(({ key }) => key);
  }

  const record = (tx, { auth, context, eventType, resourceType, resourceId, metadata }) =>
    tx.auditEvents.record({
      auth,
      organizationId: context.organizationId,
      eventType,
      resourceType,
      resourceId,
      metadata: { applicationId: context.applicationId, ...metadata },
    });

  const recordRole = (tx, { roleId, ...event }) =>
    record(tx, { ...event, resourceType: 'application_role', resourceId: roleId });

  const recordPermission = (tx, { permissionId, ...event }) =>
    record(tx, { ...event, resourceType: 'application_permission', resourceId: permissionId });

  return {
    async list({ auth, context, cursor, limit }) {
      await authorizeRead({ auth, context });
      return store.applicationRoles.findPage({ context, cursor, limit });
    },

    async get({ auth, context, roleId }) {
      await authorizeRead({ auth, context });
      return findRole(store, { context, roleId });
    },

    async create({ auth, context, key, name, description, permissionIds }) {
      try {
        return await store.transaction(async (tx) => {
          const permission = PERMISSIONS.APPLICATION_ROLES_CREATE;
          await authorizeChange(tx, { auth, context, permission });
          const permissions = await findPermissionKeys(tx, { context, permissionIds });
          const roleId = await tx.applicationRoles.create({
            context,
            key,
            name,
            description,
            permissionIds,
          });
          await recordRole(tx, {
            auth,
            context,
            roleId,
            eventType: AUDIT_EVENTS.APPLICATION_ROLE_CREATED,
            metadata: { key, name, permissions },
          });
          return findRole(tx, { context, roleId });
        });
      } catch (err) {
        throw isUniqueViolation(err, 'application_roles_application_id_key_key')
          ? keyTakenError(err)
          : err;
      }
    },

    update({ auth, context, roleId, changes }) {
      return store.transaction(async (tx) => {
        const permission = PERMISSIONS.APPLICATION_ROLES_UPDATE;
        await authorizeChange(tx, { auth, context, permission });
        const role = await findRole(tx, { context, roleId });
        const values = findChanges(role, changes);
        if (Object.keys(values).length === 0) return role;

        await tx.applicationRoles.update({ context, roleId, changes });
        await recordRole(tx, {
          auth,
          context,
          roleId,
          eventType: AUDIT_EVENTS.APPLICATION_ROLE_UPDATED,
          metadata: { key: role.key, values },
        });
        return findRole(tx, { context, roleId });
      });
    },

    replacePermissions({ auth, context, roleId, permissionIds }) {
      return store.transaction(async (tx) => {
        const permission = PERMISSIONS.APPLICATION_ROLES_UPDATE;
        await authorizeChange(tx, { auth, context, permission });
        const role = await findRole(tx, { context, roleId });
        const permissions = await findPermissionKeys(tx, { context, permissionIds });
        const { added, removed } = comparePermissions(role.permissions, permissions);
        if (added.length > 0 || removed.length > 0) {
          await tx.applicationRoles.replacePermissions({ context, roleId, permissionIds });
          await recordRole(tx, {
            auth,
            context,
            roleId,
            eventType: AUDIT_EVENTS.APPLICATION_ROLE_PERMISSIONS_CHANGED,
            metadata: { key: role.key, added, removed },
          });
        }
        return tx.applicationRoles.findPermissionsOfRole({ context, roleId });
      });
    },

    /** Unlike a role of members, it is also taken from everyone who has it. */
    remove({ auth, context, roleId }) {
      return store.transaction(async (tx) => {
        const permission = PERMISSIONS.APPLICATION_ROLES_DELETE;
        await authorizeChange(tx, { auth, context, permission });
        const { key, name, permissions } = await findRole(tx, { context, roleId });
        const removedAssignments = await tx.applicationRoles.remove({ context, roleId });
        await recordRole(tx, {
          auth,
          context,
          roleId,
          eventType: AUDIT_EVENTS.APPLICATION_ROLE_DELETED,
          metadata: { key, name, permissions, removedAssignments },
        });
      });
    },

    async listPermissions({ auth, context, cursor, limit }) {
      await authorizeRead({ auth, context });
      return store.applicationRoles.findPermissionPage({ context, cursor, limit });
    },

    async createPermission({ auth, context, key, name, description }) {
      try {
        return await store.transaction(async (tx) => {
          const permission = PERMISSIONS.APPLICATION_PERMISSIONS_MANAGE;
          await authorizeChange(tx, { auth, context, permission });
          if ((await tx.applicationRoles.countPermissions({ context })) >= MAX_PERMISSIONS) {
            throw conflictError(
              ERROR_CODES.PERMISSION_LIMIT_REACHED,
              `An application can have at most ${MAX_PERMISSIONS} permissions.`,
            );
          }
          const created = await tx.applicationRoles.createPermission({
            context,
            key,
            name,
            description,
          });
          await recordPermission(tx, {
            auth,
            context,
            permissionId: created.id,
            eventType: AUDIT_EVENTS.APPLICATION_PERMISSION_CREATED,
            metadata: { key, name },
          });
          return created;
        });
      } catch (err) {
        throw isUniqueViolation(err, 'application_permissions_application_id_key_key')
          ? keyTakenError(err)
          : err;
      }
    },

    updatePermission({ auth, context, permissionId, changes }) {
      return store.transaction(async (tx) => {
        const permission = PERMISSIONS.APPLICATION_PERMISSIONS_MANAGE;
        await authorizeChange(tx, { auth, context, permission });
        const before = await findPermission(tx, { context, permissionId });
        const values = findChanges(before, changes);
        if (Object.keys(values).length === 0) return before;

        await recordPermission(tx, {
          auth,
          context,
          permissionId,
          eventType: AUDIT_EVENTS.APPLICATION_PERMISSION_UPDATED,
          metadata: { key: before.key, values },
        });
        return tx.applicationRoles.updatePermission({ context, permissionId, changes });
      });
    },

    /** Refused while a role or scope has it, so that neither changes unnoticed. */
    removePermission({ auth, context, permissionId }) {
      return store.transaction(async (tx) => {
        const permission = PERMISSIONS.APPLICATION_PERMISSIONS_MANAGE;
        await authorizeChange(tx, { auth, context, permission });
        const { key, name } = await findPermission(tx, { context, permissionId });
        if (await tx.applicationRoles.isPermissionInUse({ context, permissionId })) {
          throw conflictError(
            ERROR_CODES.PERMISSION_IN_USE,
            'Roles or OAuth scopes have this permission. Take it out of them first.',
          );
        }
        await tx.applicationRoles.removePermission({ context, permissionId });
        await recordPermission(tx, {
          auth,
          context,
          permissionId,
          eventType: AUDIT_EVENTS.APPLICATION_PERMISSION_DELETED,
          metadata: { key, name },
        });
      });
    },
  };
}
