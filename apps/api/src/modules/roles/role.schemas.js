import { z } from 'zod';
import { pageOf, text, timestamp } from '../../lib/schemas.js';

/** Of one member. */
export const MAX_ROLES = 20;
/** Of one application, and so of anything that lists permissions. */
export const MAX_PERMISSIONS = 200;

const idsInput = ({ min, max }) =>
  z
    .array(z.uuid())
    .min(min)
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, 'Must not contain duplicates');

/** Role IDs in a request body: at least one, without repeats. */
export const roleIdsInput = idsInput({ min: 1, max: MAX_ROLES });
export const permissionIdsInput = idsInput({ min: 0, max: MAX_PERMISSIONS });

const name = text({ max: 100 });
const description = text({ max: 500 }).nullable();

export const roleKeyInput = z
  .string()
  .max(100)
  .regex(/^[a-z][a-z0-9_-]*$/, 'Use lowercase letters, digits, "-" and "_", starting with a letter')
  .describe('A stable name for use in code. Cannot be changed later.');

export const permissionKeyInput = z
  .string()
  .max(100)
  .regex(
    /^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$/,
    'Use the form "resource:action", in lowercase letters, digits, "-" and "_"',
  )
  .describe('The form is `resource:action`. Cannot be changed later.');

export const roleParams = z.strictObject({ organizationId: z.uuid(), roleId: z.uuid() });

export const createRoleBody = z.strictObject({
  key: roleKeyInput,
  name,
  description: description.default(null),
  permissionIds: permissionIdsInput.default([]),
});

export const createPermissionBody = z.strictObject({
  key: permissionKeyInput,
  name,
  description: description.default(null),
});

/** For roles and permissions. The key is left out, because code depends on it. */
export const updateNamedBody = z
  .strictObject({ name: name.optional(), description: description.optional() })
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');

export const replacePermissionsBody = z.strictObject({ permissionIds: permissionIdsInput });

export const assignRoleBody = z.strictObject({ roleId: z.uuid() });

export const roleSummaryResponse = z.strictObject({
  id: z.uuid(),
  key: z.string(),
  name: z.string(),
});

export const roleResponse = z.strictObject({
  ...roleSummaryResponse.shape,
  description: z.string().nullable(),
  isSystem: z.boolean().describe('Made by IdentityHub. It can be given to members, not changed.'),
  permissions: z.array(z.string()),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const rolePageResponse = pageOf(roleResponse);

export const permissionResponse = z.strictObject({
  id: z.uuid(),
  key: z.string(),
  resource: z.string(),
  action: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  createdAt: timestamp,
});

export const permissionPageResponse = pageOf(permissionResponse);

export const toRoleSummary = ({ id, key, name }) => ({ id, key, name });

export const toRoleResponse = ({ isSystem, ...role }) => ({
  ...toRoleSummary(role),
  description: role.description,
  isSystem,
  permissions: role.permissions,
  createdAt: role.createdAt,
  updatedAt: role.updatedAt,
});

/** Resource and action come from the key, so the three cannot disagree. */
export function toPermissionResponse({ id, key, name, description, createdAt }) {
  const [resource, action] = key.split(':');
  return { id, key, resource, action, name, description, createdAt };
}

/** A collection that is always small enough to return whole. */
export const toWholePage = (items, mapItem) => ({ data: items.map(mapItem), nextCursor: null });
