import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { listQuery } from '../organizations/organization.schemas.js';
import {
  assignRoleBody,
  createPermissionBody,
  createRoleBody,
  replacePermissionsBody,
  updateNamedBody,
} from '../roles/role.schemas.js';
import {
  applicationEndUserParams,
  applicationParams,
  applicationPermissionParams,
  applicationRoleParams,
  endUserRoleParams,
} from './application-role.schemas.js';

/** For members managing what end users may do. Mounted at an application. */
export function createApplicationRoleRouter({ controller, requirePermission }) {
  const router = Router({ mergeParams: true });
  const canRead = requirePermission(PERMISSIONS.APPLICATION_ROLES_READ);
  const canUpdate = requirePermission(PERMISSIONS.APPLICATION_ROLES_UPDATE);
  const canManagePermissions = requirePermission(PERMISSIONS.APPLICATION_PERMISSIONS_MANAGE);
  const canAssign = requirePermission(PERMISSIONS.END_USERS_MANAGE_ROLES);

  router.get(
    '/roles',
    validate({ params: applicationParams, query: listQuery }),
    canRead,
    controller.list,
  );
  router.post(
    '/roles',
    validate({ params: applicationParams, body: createRoleBody }),
    requirePermission(PERMISSIONS.APPLICATION_ROLES_CREATE),
    controller.create,
  );
  router.get(
    '/roles/:roleId',
    validate({ params: applicationRoleParams }),
    canRead,
    controller.get,
  );
  router.patch(
    '/roles/:roleId',
    validate({ params: applicationRoleParams, body: updateNamedBody }),
    canUpdate,
    controller.update,
  );
  router.delete(
    '/roles/:roleId',
    validate({ params: applicationRoleParams }),
    requirePermission(PERMISSIONS.APPLICATION_ROLES_DELETE),
    controller.remove,
  );
  router.put(
    '/roles/:roleId/permissions',
    validate({ params: applicationRoleParams, body: replacePermissionsBody }),
    canUpdate,
    controller.replacePermissions,
  );

  router.get(
    '/permissions',
    validate({ params: applicationParams, query: listQuery }),
    canRead,
    controller.listPermissions,
  );
  router.post(
    '/permissions',
    validate({ params: applicationParams, body: createPermissionBody }),
    canManagePermissions,
    controller.createPermission,
  );
  router.patch(
    '/permissions/:permissionId',
    validate({ params: applicationPermissionParams, body: updateNamedBody }),
    canManagePermissions,
    controller.updatePermission,
  );
  router.delete(
    '/permissions/:permissionId',
    validate({ params: applicationPermissionParams }),
    canManagePermissions,
    controller.removePermission,
  );

  router.get(
    '/end-users/:endUserId/roles',
    validate({ params: applicationEndUserParams }),
    requirePermission(PERMISSIONS.END_USERS_READ),
    controller.listForEndUser,
  );
  router.post(
    '/end-users/:endUserId/roles',
    validate({ params: applicationEndUserParams, body: assignRoleBody }),
    canAssign,
    controller.assign,
  );
  router.delete(
    '/end-users/:endUserId/roles/:roleId',
    validate({ params: endUserRoleParams }),
    canAssign,
    controller.unassign,
  );
  return router;
}
