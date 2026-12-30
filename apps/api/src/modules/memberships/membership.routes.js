import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { organizationParams } from '../organizations/organization.schemas.js';
import { assignRoleBody } from '../roles/role.schemas.js';
import {
  listMembersQuery,
  memberParams,
  memberRoleParams,
  updateMemberBody,
} from './membership.schemas.js';

/** Mounted below an organization, whose ID it reads from the parent path. */
export function createMembershipRouter({ controller, requirePermission }) {
  const router = Router({ mergeParams: true });

  router.get(
    '/',
    validate({ params: organizationParams, query: listMembersQuery }),
    requirePermission(PERMISSIONS.MEMBERS_READ),
    controller.list,
  );
  router.get(
    '/:membershipId',
    validate({ params: memberParams }),
    requirePermission(PERMISSIONS.MEMBERS_READ),
    controller.get,
  );
  router.get(
    '/:membershipId/account',
    validate({ params: memberParams }),
    requirePermission(PERMISSIONS.MEMBERS_READ_ACCOUNT),
    controller.getAccount,
  );
  router.patch(
    '/:membershipId',
    validate({ params: memberParams, body: updateMemberBody }),
    requirePermission(PERMISSIONS.MEMBERS_UPDATE),
    controller.update,
  );
  router.delete(
    '/:membershipId',
    validate({ params: memberParams }),
    requirePermission(PERMISSIONS.MEMBERS_REMOVE),
    controller.remove,
  );

  router.get(
    '/:membershipId/roles',
    validate({ params: memberParams }),
    requirePermission(PERMISSIONS.MEMBERS_READ),
    controller.listRoles,
  );
  router.post(
    '/:membershipId/roles',
    validate({ params: memberParams, body: assignRoleBody }),
    requirePermission(PERMISSIONS.MEMBERS_UPDATE),
    controller.addRole,
  );
  router.delete(
    '/:membershipId/roles/:roleId',
    validate({ params: memberRoleParams }),
    requirePermission(PERMISSIONS.MEMBERS_UPDATE),
    controller.removeRole,
  );

  return router;
}
