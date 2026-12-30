import { pageArguments } from '../../lib/pagination.js';

// Leaves out the client secret. Only `findUsable` and `findForCheck` have it.
const select = {
  id: true,
  organizationId: true,
  name: true,
  protocol: true,
  providerType: true,
  status: true,
  issuer: true,
  clientId: true,
  clientSecretUpdatedAt: true,
  clientAuthMethod: true,
  scopes: true,
  usesUserInfo: true,
  ssoUrl: true,
  signingCertificates: true,
  subjectAttribute: true,
  attributeMapping: true,
  createsEndUsers: true,
  updatesProfiles: true,
  trustedMfaMethods: true,
  trustedMfaContexts: true,
  createdAt: true,
  updatedAt: true,
};
const withSecret = { ...select, clientSecretEncrypted: true };
const ACTIVE = { status: 'ACTIVE', deletedAt: null };

export function createSsoConnectionRepository(client) {
  const byId = ({ organizationId, connectionId }) => ({
    organizationId_id: { organizationId, id: connectionId },
  });
  const find = (ids, options) =>
    client.ssoConnection.findUnique({ where: { ...byId(ids), deletedAt: null }, ...options });
  const update = (ids, data) => client.ssoConnection.update({ where: byId(ids), data, select });

  return {
    findById: (ids) => find(ids, { select }),
    findForCheck: (ids) => find(ids, { select: withSecret }),

    /** The connection with its secret, when people can sign in through it. */
    findUsable: (ids) =>
      client.ssoConnection.findUnique({ where: { ...byId(ids), ...ACTIVE }, select: withSecret }),

    /**
     * Where people with an address in a domain sign in. The domain must be
     * verified. Null when none leads to an active connection.
     */
    async findByDomain({ organizationId, domain }) {
      const found = await client.organizationDomain.findUnique({
        where: {
          organizationId_domain: { organizationId, domain },
          verifiedAt: { not: null },
          ssoConnection: ACTIVE,
        },
        select: { ssoConnection: { select: withSecret } },
      });
      return found?.ssoConnection ?? null;
    },

    findPage({ organizationId, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      return client.ssoConnection.findMany({
        where: { ...where, organizationId, deletedAt: null },
        select,
        ...page,
      });
    },

    count: ({ organizationId }) =>
      client.ssoConnection.count({ where: { organizationId, deletedAt: null } }),

    create: ({ organizationId, userId, fields }) =>
      client.ssoConnection.create({
        data: { ...fields, organizationId, createdByUserId: userId, updatedByUserId: userId },
        select,
      }),

    update: ({ userId, fields, ...ids }) => update(ids, { ...fields, updatedByUserId: userId }),

    /** Encrypted client secrets of all organizations, to encrypt them again. */
    findSecrets: ({ after, limit }) =>
      client.ssoConnection.findMany({
        where: { id: { gt: after }, clientSecretEncrypted: { not: null } },
        select: { id: true, organizationId: true, clientSecretEncrypted: true },
        orderBy: { id: 'asc' },
        take: limit,
      }),

    /** Resolves to false when the secret is no longer `from`. */
    async replaceSecret({ id, from, to }) {
      const { count } = await client.ssoConnection.updateMany({
        where: { id, clientSecretEncrypted: from },
        data: { clientSecretEncrypted: to },
      });
      return count === 1;
    },

    /** Keeps the record for the audit log and old sessions, but not its secret. */
    markDeleted: ({ userId, ...ids }) =>
      update(ids, {
        deletedAt: new Date(),
        clientSecretEncrypted: null,
        clientSecretUpdatedAt: null,
        updatedByUserId: userId,
      }),
  };
}

const DEFAULT_POLICY = { enforcement: 'OPTIONAL', defaultConnectionId: null, updatedAt: null };
const policySelect = { enforcement: true, defaultConnectionId: true, updatedAt: true };

/** Whether an organization requires single sign-on, and where it leads. */
export function createSsoPolicyRepository(client) {
  const find = async ({ organizationId }) =>
    (await client.ssoPolicy.findUnique({ where: { organizationId }, select: policySelect })) ??
    DEFAULT_POLICY;
  const countRoutes = ({ organizationId }) =>
    client.organizationDomain.count({
      where: { organizationId, verifiedAt: { not: null }, ssoConnection: ACTIVE },
    });

  return {
    find,

    isPasswordAllowed: async ({ organizationId }) =>
      (await find({ organizationId })).enforcement !== 'REQUIRED',

    save: ({ organizationId, changes }) =>
      client.ssoPolicy.upsert({
        where: { organizationId },
        create: { organizationId, ...changes },
        update: changes,
        select: policySelect,
      }),

    /** Stops a connection from being the default. */
    async clearDefault({ organizationId, connectionId }) {
      await client.ssoPolicy.updateMany({
        where: { organizationId, defaultConnectionId: connectionId },
        data: { defaultConnectionId: null },
      });
    },

    /** How people can sign in now: the active default connection, and by domain. */
    async findWaysToSignIn({ organizationId }) {
      const { enforcement, defaultConnectionId } = await find({ organizationId });
      const [defaultConnection, routes] = await Promise.all([
        defaultConnectionId &&
          client.ssoConnection.findUnique({
            where: {
              organizationId_id: { organizationId, id: defaultConnectionId },
              ...ACTIVE,
            },
            select: { id: true, name: true },
          }),
        countRoutes({ organizationId }),
      ]);
      return {
        isPasswordAllowed: enforcement !== 'REQUIRED',
        defaultConnection: defaultConnection || null,
        hasDomains: routes > 0,
      };
    },
  };
}
