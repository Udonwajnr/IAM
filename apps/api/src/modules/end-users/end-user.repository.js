import { pageArguments } from '../../lib/pagination.js';
import { matchesAny } from '../../lib/search.js';

export function createEndUserRepository(client) {
  const findById = ({ organizationId, endUserId }) =>
    client.endUser.findUnique({
      where: { organizationId_id: { organizationId, id: endUserId }, deletedAt: null },
    });

  const update = ({ organizationId, endUserId }, data) =>
    client.endUser.update({
      where: { organizationId_id: { organizationId, id: endUserId } },
      data,
    });

  return {
    findById,

    /** The end user, unless they are suspended or deleted. */
    findActiveById: ({ organizationId, endUserId }) =>
      client.endUser.findUnique({
        where: {
          organizationId_id: { organizationId, id: endUserId },
          status: 'ACTIVE',
          deletedAt: null,
        },
      }),

    /**
     * Locks an end user until the transaction ends, then returns the current
     * record. Changes to one person therefore happen one after another.
     */
    async findByIdForUpdate({ organizationId, endUserId }) {
      await client.$queryRaw`
        SELECT id FROM end_users
        WHERE organization_id = ${organizationId}::uuid AND id = ${endUserId}::uuid
        FOR NO KEY UPDATE`;
      return findById({ organizationId, endUserId });
    },

    /** Keeps an active end user from being suspended or deleted until the transaction ends. */
    async lockActiveShared({ organizationId, endUserId }) {
      const rows = await client.$queryRaw`
        SELECT id FROM end_users
        WHERE organization_id = ${organizationId}::uuid AND id = ${endUserId}::uuid
          AND status = 'ACTIVE' AND deleted_at IS NULL
        FOR SHARE`;
      return rows.length === 1;
    },

    /** Whether someone who is not deleted has an email address, in normal form. */
    async isEmailTaken({ organizationId, email }) {
      const count = await client.endUser.count({
        where: { organizationId, normalizedEmail: email, deletedAt: null },
      });
      return count > 0;
    },

    async isUsernameTaken({ organizationId, username }) {
      const count = await client.endUser.count({
        where: { organizationId, username, deletedAt: null },
      });
      return count > 0;
    },

    findPage({ organizationId, status, search, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      return client.endUser.findMany({
        where: {
          ...where,
          organizationId,
          deletedAt: null,
          status,
          ...(search && matchesAny(['name', 'email', 'username'], search)),
        },
        ...page,
      });
    },

    create: ({ organizationId, fields }) =>
      client.endUser.create({ data: { ...fields, organizationId } }),

    updateFields: ({ organizationId, endUserId, fields }) =>
      update({ organizationId, endUserId }, fields),

    updateStatus: ({ organizationId, endUserId, status }) =>
      update({ organizationId, endUserId }, { status }),

    markDeleted: ({ organizationId, endUserId }) =>
      update({ organizationId, endUserId }, { deletedAt: new Date() }),
  };
}
