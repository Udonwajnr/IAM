import { pageArguments } from '../../lib/pagination.js';

const select = {
  id: true,
  organizationId: true,
  domain: true,
  verificationToken: true,
  verifiedAt: true,
  ssoConnectionId: true,
  createdAt: true,
  updatedAt: true,
};

/** The email domains of organizations. */
export function createDomainRepository(client) {
  const byId = ({ organizationId, domainId }) => ({
    organizationId_id: { organizationId, id: domainId },
  });
  const update = (ids, data) =>
    client.organizationDomain.update({ where: byId(ids), data, select });

  return {
    findById: (ids) => client.organizationDomain.findUnique({ where: byId(ids), select }),

    findPage({ organizationId, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      return client.organizationDomain.findMany({
        where: { ...where, organizationId },
        select,
        ...page,
      });
    },

    count: ({ organizationId }) => client.organizationDomain.count({ where: { organizationId } }),

    /** Whether the organization owns a domain, and its people sign in through a connection. */
    async isRouted({ organizationId, domain, connectionId }) {
      const count = await client.organizationDomain.count({
        where: {
          organizationId,
          domain,
          ssoConnectionId: connectionId,
          verifiedAt: { not: null },
        },
      });
      return count === 1;
    },

    create: ({ organizationId, userId, domain, verificationToken }) =>
      client.organizationDomain.create({
        data: { organizationId, createdByUserId: userId, domain, verificationToken },
        select,
      }),

    markVerified: (ids) => update(ids, { verifiedAt: new Date() }),
    updateRoute: ({ connectionId, ...ids }) => update(ids, { ssoConnectionId: connectionId }),

    /** Takes a connection away from every domain that leads to it. */
    async removeRoutes({ organizationId, connectionId }) {
      await client.organizationDomain.updateMany({
        where: { organizationId, ssoConnectionId: connectionId },
        data: { ssoConnectionId: null },
      });
    },

    async remove(ids) {
      await client.organizationDomain.delete({ where: byId(ids), select: { id: true } });
    },
  };
}
