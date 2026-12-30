import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { listQuery, organizationParams } from '../organizations/organization.schemas.js';
import {
  createRoleBody,
  replacePermissionsBody,
  roleParams,
  updateNamedBody,
} from './role.schemas.js';

/** The roles of members, and what they can contain. Mounted at an organization. */
export function createRoleRouter({ controller, requirePermission }) {
  const router = Router({ mergeParams: true });
  const canRead = requirePermission(PERMISSIONS.ROLES_READ);
  const canUpdate = requirePermission(PERMISSIONS.ROLES_UPDATE);

  router.get(
    '/permissions',
    validate({ params: organizationParams }),
    canRead,
    controller.listCatalog,
  );
  router.get(
    '/roles',
    validate({ params: organizationParams, query: listQuery }),
    canRead,
    controller.list,
  );
  router.post(
    '/roles',
    validate({ params: organizationParams, body: createRoleBody }),
    requirePermission(PERMISSIONS.ROLES_CREATE),
    controller.create,
  );
  router.get('/roles/:roleId', validate({ params: roleParams }), canRead, controller.get);
  router.patch(
    '/roles/:roleId',
    validate({ params: roleParams, body: updateNamedBody }),
    canUpdate,
    controller.update,
  );
  router.delete(
    '/roles/:roleId',
    validate({ params: roleParams }),
    requirePermission(PERMISSIONS.ROLES_DELETE),
    controller.remove,
  );
  router.get(
    '/roles/:roleId/permissions',
    validate({ params: roleParams }),
    canRead,
    controller.listPermissions,
  );
  router.put(
    '/roles/:roleId/permissions',
    validate({ params: roleParams, body: replacePermissionsBody }),
    canUpdate,
    controller.replacePermissions,
  );
  return router;
}
