import { pageArguments } from '../../lib/pagination.js';
import { OWNER_ROLE_KEY } from './system-roles.js';

/** Fields of a role, with its permission keys, for use inside other queries. */
export const roleSelect = {
  id: true,
  key: true,
  name: true,
  description: true,
  isSystem: true,
  createdAt: true,
  updatedAt: true,
  permissions: { select: { permission: { select: { key: true } } } },
};

export function toRole({ permissions, ...role }) {
  return { ...role, permissions: permissions.map(({ permission }) => permission.key).sort() };
}

export const isOwnerRole = ({ key, isSystem }) => isSystem && key === OWNER_ROLE_KEY;

export function createRoleRepository(client) {
  return {
    async findPage({ organizationId, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      const roles = await client.role.findMany({
        where: { ...where, organizationId },
        select: roleSelect,
        ...page,
      });
      return roles.map(toRole);
    },

    async findByIds({ organizationId, roleIds }) {
      const roles = await client.role.findMany({
        where: { organizationId, id: { in: roleIds } },
        select: roleSelect,
      });
      return roles.map(toRole);
    },

    async findById({ organizationId, roleId }) {
      const role = await client.role.findUnique({
        where: { organizationId_id: { organizationId, id: roleId } },
        select: roleSelect,
      });
      return role && toRole(role);
    },

    /** Always a custom role. System roles are made by `createSystemRoles`. */
    async create({ organizationId, key, name, description, permissionIds }) {
      const { id } = await client.role.create({
        data: {
          organizationId,
          key,
          name,
          description,
          isSystem: false,
          permissions: { create: permissionIds.map((permissionId) => ({ permissionId })) },
        },
        select: { id: true },
      });
      return id;
    },

    async update({ organizationId, roleId, changes: { name, description } }) {
      await client.role.update({
        where: { organizationId_id: { organizationId, id: roleId }, isSystem: false },
        data: { name, description },
        select: { id: true },
      });
    },

    async replacePermissions({ organizationId, roleId, permissionIds }) {
      await client.role.update({
        where: { organizationId_id: { organizationId, id: roleId }, isSystem: false },
        data: {
          updatedAt: new Date(),
          permissions: {
            deleteMany: {},
            create: permissionIds.map((permissionId) => ({ permissionId })),
          },
        },
        select: { id: true },
      });
    },

    /** Whether a member has the role, or someone was offered it and may still accept. */
    async isInUse({ organizationId, roleId }) {
      const members = await client.membershipRole.count({ where: { organizationId, roleId } });
      if (members > 0) return true;
      const invitations = await client.invitationRole.count({
        where: {
          organizationId,
          roleId,
          invitation: { status: 'PENDING', expiresAt: { gt: new Date() } },
        },
      });
      return invitations > 0;
    },

    async remove({ organizationId, roleId }) {
      await client.role.delete({
        where: { organizationId_id: { organizationId, id: roleId }, isSystem: false },
        select: { id: true },
      });
    },

    /** The whole catalog. It is the same for every organization. */
    findAllPermissions: () => client.permission.findMany({ orderBy: { key: 'asc' } }),

    findPermissionsByIds: (permissionIds) =>
      client.permission.findMany({ where: { id: { in: permissionIds } }, orderBy: { key: 'asc' } }),

    findPermissionsOfRole: ({ organizationId, roleId }) =>
      client.permission.findMany({
        where: { roles: { some: { role: { organizationId, id: roleId } } } },
        orderBy: { key: 'asc' },
      }),

    /** Creates roles from definitions that name their permissions by key. */
    async createSystemRoles({ organizationId, definitions }) {
      const catalog = await client.permission.findMany({ select: { id: true, key: true } });
      const permissionIds = new Map(catalog.map(({ id, key }) => [key, id]));

      const roles = [];
      for (const { permissions, ...definition } of definitions) {
        const role = await client.role.create({
          data: {
            ...definition,
            organizationId,
            isSystem: true,
            permissions: {
              create: permissions.map((key) => {
                const permissionId = permissionIds.get(key);
                if (!permissionId) throw new Error(`Permission "${key}" is not in the catalog`);
                return { permissionId };
              }),
            },
          },
          select: roleSelect,
        });
        roles.push(toRole(role));
      }
      return roles;
    },
  };
}
