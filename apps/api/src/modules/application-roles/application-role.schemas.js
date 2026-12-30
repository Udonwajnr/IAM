import { z } from 'zod';
import { pageOf } from '../../lib/schemas.js';
import { applicationParams } from '../end-user-authentication/end-user-authentication.schemas.js';
import { roleResponse, toRoleSummary } from '../roles/role.schemas.js';

export { applicationParams };
export const applicationRoleParams = applicationParams.extend({ roleId: z.uuid() });
export const applicationPermissionParams = applicationParams.extend({ permissionId: z.uuid() });
export const applicationEndUserParams = applicationParams.extend({ endUserId: z.uuid() });
export const endUserRoleParams = applicationEndUserParams.extend({ roleId: z.uuid() });

/** Customers define all of them, so there are no system roles. */
export const applicationRoleResponse = roleResponse.omit({ isSystem: true });
export const applicationRolePageResponse = pageOf(applicationRoleResponse);

export const toApplicationRoleResponse = (role) => ({
  ...toRoleSummary(role),
  description: role.description,
  permissions: role.permissions,
  createdAt: role.createdAt,
  updatedAt: role.updatedAt,
});
