import { matchesAny } from '../../lib/search.js';
import { pageArguments } from '../../lib/pagination.js';
import { roleSelect, toRole } from '../roles/role.repository.js';
import { OWNER_ROLE_KEY } from '../roles/system-roles.js';

const activeUser = { status: 'ACTIVE', deletedAt: null };
const activeOrganization = { status: 'ACTIVE', deletedAt: null };

const memberSelect = {
  id: true,
  status: true,
  joinedAt: true,
  createdAt: true,
  updatedAt: true,
  user: { select: { id: true, name: true, email: true } },
  roles: { select: { role: { select: roleSelect } } },
};

const toMember = ({ roles, ...membership }) => ({
  ...membership,
  roles: roles.map(({ role }) => toRole(role)),
});

export function createMembershipRepository(client) {
  return {
    /** The membership that lets a user act in an organization, if there is one. */
    async findActiveAccess({ userId, organizationId }) {
      const membership = await client.membership.findUnique({
        where: {
          userId_organizationId: { userId, organizationId },
          status: 'ACTIVE',
          user: activeUser,
          organization: activeOrganization,
        },
        select: memberSelect,
      });
      return membership && toMember(membership);
    },

    /** One page of the organizations a user can act in. */
    async findPageForUser({ userId, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      const memberships = await client.membership.findMany({
        where: { ...where, userId, status: 'ACTIVE', organization: activeOrganization },
        select: { ...memberSelect, organization: true },
        ...page,
      });
      return memberships.map(toMember);
    },

    async findPage({ organizationId, status, search, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      const memberships = await client.membership.findMany({
        where: {
          ...where,
          organizationId,
          status,
          user: { deletedAt: null, ...(search && matchesAny(['name', 'email'], search)) },
        },
        select: memberSelect,
        ...page,
      });
      return memberships.map(toMember);
    },

    async findById({ organizationId, membershipId }) {
      const membership = await client.membership.findUnique({
        where: {
          organizationId_id: { organizationId, id: membershipId },
          user: { deletedAt: null },
        },
        select: memberSelect,
      });
      return membership && toMember(membership);
    },

    /**
     * How a member signs in. Their account and sessions are shared with other
     * organizations, so this selects nothing that would reveal activity elsewhere.
     */
    findAccount({ organizationId, membershipId }) {
      return client.membership.findUnique({
        where: {
          organizationId_id: { organizationId, id: membershipId },
          user: { deletedAt: null },
        },
        select: {
          id: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              status: true,
              emailVerifiedAt: true,
              identities: { select: { provider: true }, orderBy: { provider: 'asc' } },
            },
          },
        },
      });
    },

    async existsForEmail({ organizationId, normalizedEmail }) {
      const count = await client.membership.count({
        where: { organizationId, user: { normalizedEmail } },
      });
      return count > 0;
    },

    /** Active owners whose own account is also usable, other than one member. */
    countOtherActiveOwners({ organizationId, membershipId }) {
      return client.membership.count({
        where: {
          organizationId,
          id: { not: membershipId },
          status: 'ACTIVE',
          user: activeUser,
          roles: { some: { role: { key: OWNER_ROLE_KEY, isSystem: true } } },
        },
      });
    },

    async createActive({ organizationId, userId, roleIds }) {
      const { id } = await client.membership.create({
        data: { organizationId, userId, status: 'ACTIVE', joinedAt: new Date() },
        select: { id: true },
      });
      await client.membershipRole.createMany({
        data: roleIds.map((roleId) => ({ organizationId, membershipId: id, roleId })),
      });
      return id;
    },

    async updateStatus({ organizationId, membershipId, status }) {
      await client.membership.update({
        where: { organizationId_id: { organizationId, id: membershipId } },
        data: { status },
      });
    },

    async replaceRoles({ organizationId, membershipId, roleIds }) {
      await client.membershipRole.deleteMany({ where: { organizationId, membershipId } });
      await client.membershipRole.createMany({
        data: roleIds.map((roleId) => ({ organizationId, membershipId, roleId })),
      });
    },

    async addRole({ organizationId, membershipId, roleId }) {
      await client.membershipRole.create({
        data: { organizationId, membershipId, roleId },
        select: { roleId: true },
      });
    },

    async removeRole({ organizationId, membershipId, roleId }) {
      await client.membershipRole.delete({
        where: { membershipId_roleId: { membershipId, roleId }, organizationId },
        select: { roleId: true },
      });
    },

    /** Also deletes its roles, organization sessions and tokens, by cascade. */
    async remove({ organizationId, membershipId }) {
      await client.membership.delete({
        where: { organizationId_id: { organizationId, id: membershipId } },
      });
    },
  };
}
