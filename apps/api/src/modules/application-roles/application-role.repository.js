import { pageArguments } from '../../lib/pagination.js';

const roleSelect = {
  id: true,
  key: true,
  name: true,
  description: true,
  createdAt: true,
  updatedAt: true,
  permissions: { select: { permission: { select: { key: true } } } },
};

const toRole = ({ permissions, ...role }) => ({
  ...role,
  permissions: permissions.map(({ permission }) => permission.key).sort(),
});

/** The unique key of a role or permission: it includes the whole context. */
const inContext = ({ organizationId, applicationId }, id) => ({
  organizationId_applicationId_id: { organizationId, applicationId, id },
});

/** The columns that say which application something belongs to. */
const contextOf = ({ organizationId, applicationId }) => ({ organizationId, applicationId });

/** Roles and permissions that customers define. `context` names their application. */
export function createApplicationRoleRepository(client) {
  const toGrants = (context, permissionIds) =>
    permissionIds.map((permissionId) => ({ ...contextOf(context), permissionId }));

  return {
    async findPage({ context, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      const roles = await client.applicationRole.findMany({
        where: { ...where, ...contextOf(context) },
        select: roleSelect,
        ...page,
      });
      return roles.map(toRole);
    },

    async findById({ context, roleId }) {
      const role = await client.applicationRole.findUnique({
        where: inContext(context, roleId),
        select: roleSelect,
      });
      return role && toRole(role);
    },

    async create({ context, key, name, description, permissionIds }) {
      const { id: roleId } = await client.applicationRole.create({
        data: { ...contextOf(context), key, name, description },
        select: { id: true },
      });
      await client.applicationRolePermission.createMany({
        data: toGrants(context, permissionIds).map((grant) => ({ ...grant, roleId })),
      });
      return roleId;
    },

    async update({ context, roleId, changes: { name, description } }) {
      await client.applicationRole.update({
        where: inContext(context, roleId),
        data: { name, description },
        select: { id: true },
      });
    },

    async replacePermissions({ context, roleId, permissionIds }) {
      await client.applicationRolePermission.deleteMany({
        where: { ...contextOf(context), roleId },
      });
      await client.applicationRolePermission.createMany({
        data: toGrants(context, permissionIds).map((grant) => ({ ...grant, roleId })),
      });
      await client.applicationRole.update({
        where: inContext(context, roleId),
        data: { updatedAt: new Date() },
        select: { id: true },
      });
    },

    /** Also takes the role from everyone who has it. Returns how many had. */
    async remove({ context, roleId }) {
      const { count } = await client.endUserRoleAssignment.deleteMany({
        where: { ...contextOf(context), roleId },
      });
      await client.applicationRole.delete({
        where: inContext(context, roleId),
        select: { id: true },
      });
      return count;
    },

    findPermissionPage({ context, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      return client.applicationPermission.findMany({
        where: { ...where, ...contextOf(context) },
        ...page,
      });
    },

    findPermissionById: ({ context, permissionId }) =>
      client.applicationPermission.findUnique({ where: inContext(context, permissionId) }),

    findPermissionsByIds: ({ context, permissionIds }) =>
      client.applicationPermission.findMany({
        where: { ...contextOf(context), id: { in: permissionIds } },
        orderBy: { key: 'asc' },
      }),

    findPermissionsOfRole: ({ context, roleId }) =>
      client.applicationPermission.findMany({
        where: { ...contextOf(context), roles: { some: { ...contextOf(context), roleId } } },
        orderBy: { key: 'asc' },
      }),

    countPermissions: ({ context }) =>
      client.applicationPermission.count({ where: contextOf(context) }),

    createPermission: ({ context, key, name, description }) =>
      client.applicationPermission.create({
        data: { ...contextOf(context), key, name, description },
      }),

    updatePermission: ({ context, permissionId, changes: { name, description } }) =>
      client.applicationPermission.update({
        where: inContext(context, permissionId),
        data: { name, description },
      }),

    async isPermissionInUse({ context, permissionId }) {
      const where = { ...contextOf(context), permissionId };
      const inRoles = await client.applicationRolePermission.count({ where });
      return inRoles > 0 || (await client.oAuthScope.count({ where })) > 0;
    },

    async removePermission({ context, permissionId }) {
      await client.applicationPermission.delete({
        where: inContext(context, permissionId),
        select: { id: true },
      });
    },
  };
}

/** Which end user has which role, in one application at a time. */
export function createEndUserRoleRepository(client) {
  return {
    /**
     * The roles that count when deciding what an end user may do now, or null
     * when the end user, application or organization is not active, or they do
     * not belong together. Machine-to-machine applications have no users.
     */
    async findActiveAccess({ organizationId, applicationId, endUserId }) {
      const endUser = await client.endUser.findUnique({
        where: {
          organizationId_id: { organizationId, id: endUserId },
          status: 'ACTIVE',
          deletedAt: null,
          organization: {
            status: 'ACTIVE',
            deletedAt: null,
            applications: {
              some: {
                id: applicationId,
                status: 'ACTIVE',
                applicationType: { not: 'MACHINE_TO_MACHINE' },
              },
            },
          },
        },
        select: {
          applicationRoles: {
            where: { organizationId, applicationId },
            select: { role: { select: roleSelect } },
          },
        },
      });
      return endUser && endUser.applicationRoles.map(({ role }) => toRole(role));
    },

    async findAll({ context, endUserId }) {
      const assignments = await client.endUserRoleAssignment.findMany({
        where: { ...contextOf(context), endUserId },
        select: { role: { select: roleSelect } },
        orderBy: { roleId: 'asc' },
      });
      return assignments.map(({ role }) => toRole(role));
    },

    async assign({ context, endUserId, roleId }) {
      await client.endUserRoleAssignment.create({
        data: { ...contextOf(context), endUserId, roleId },
        select: { roleId: true },
      });
    },

    async unassign({ context, endUserId, roleId }) {
      await client.endUserRoleAssignment.delete({
        where: { endUserId_roleId: { endUserId, roleId }, ...contextOf(context) },
        select: { roleId: true },
      });
    },

    /** In every application. Returns how many there were. */
    async removeAll({ organizationId, endUserId }) {
      const { count } = await client.endUserRoleAssignment.deleteMany({
        where: { organizationId, endUserId },
      });
      return count;
    },
  };
}
