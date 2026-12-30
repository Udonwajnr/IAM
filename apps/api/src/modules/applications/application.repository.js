import { pageArguments } from '../../lib/pagination.js';
import { OIDC_SCOPES, sortOidcScopes } from '../oidc/oidc-scopes.js';

// Leaves out the hashes of client secrets, and the secret of the sector.
const select = {
  id: true,
  organizationId: true,
  name: true,
  clientId: true,
  applicationType: true,
  status: true,
  redirectUris: true,
  grantTypes: true,
  tokenEndpointAuthMethod: true,
  clientSecretCreatedAt: true,
  previousClientSecretExpiresAt: true,
  clientSecretLastUsedAt: true,
  subjectSector: { select: { identifier: true } },
  scopes: { where: { key: { in: OIDC_SCOPES } }, select: { key: true } },
  createdAt: true,
  updatedAt: true,
};

const toApplication = ({ scopes, ...application }) => ({
  ...application,
  oidcScopes: sortOidcScopes(scopes.map(({ key }) => key)),
});

const HAS_USERS = { applicationType: { not: 'MACHINE_TO_MACHINE' } };
const ACTIVE_ORGANIZATION = { status: 'ACTIVE', deletedAt: null };

export function createApplicationRepository(client) {
  const byId = ({ organizationId, applicationId }) => ({
    organizationId_id: { organizationId, id: applicationId },
  });
  async function findById(ids) {
    const application = await client.application.findUnique({ where: byId(ids), select });
    return application && toApplication(application);
  }
  const update = async (ids, data) =>
    toApplication(await client.application.update({ where: byId(ids), data, select }));

  return {
    findById,

    async findPage({ organizationId, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      const applications = await client.application.findMany({
        where: { ...where, organizationId },
        select,
        ...page,
      });
      return applications.map(toApplication);
    },

    create: async ({ organizationId, ...fields }) =>
      toApplication(
        await client.application.create({ data: { ...fields, organizationId }, select }),
      ),

    /** Locks the application until the transaction ends, then returns it. */
    async findByIdForUpdate({ organizationId, applicationId }) {
      await client.$queryRaw`
        SELECT id FROM applications
        WHERE organization_id = ${organizationId}::uuid AND id = ${applicationId}::uuid
        FOR NO KEY UPDATE`;
      return findById({ organizationId, applicationId });
    },

    /** Each caller names the fields it may change. */
    updateName: ({ name, ...ids }) => update(ids, { name }),
    updateStatus: ({ status, ...ids }) => update(ids, { status }),
    updateOAuth: ({ redirectUris, grantTypes, tokenEndpointAuthMethod, ...ids }) =>
      update(ids, { redirectUris, grantTypes, tokenEndpointAuthMethod }),

    /**
     * Replaces the client secret. The current one stays valid until
     * `previousExpiresAt`, or ends now when that is null.
     */
    async replaceSecret({ secretHash, previousExpiresAt, now, ...ids }) {
      const { clientSecretHash } = await client.application.findUniqueOrThrow({
        where: byId(ids),
        select: { clientSecretHash: true },
      });
      const isKept = clientSecretHash !== null && previousExpiresAt !== null;
      return update(ids, {
        clientSecretHash: secretHash,
        clientSecretCreatedAt: now,
        previousClientSecretHash: isKept ? clientSecretHash : null,
        previousClientSecretExpiresAt: isKept ? previousExpiresAt : null,
      });
    },

    /** Does nothing when another request was faster. */
    async recordSecretUse({ organizationId, applicationId, now, before }) {
      await client.application.updateMany({
        where: {
          organizationId,
          id: applicationId,
          OR: [{ clientSecretLastUsedAt: null }, { clientSecretLastUsedAt: { lt: before } }],
        },
        data: { clientSecretLastUsedAt: now },
      });
    },

    removeSecrets: (ids) =>
      update(ids, {
        clientSecretLastUsedAt: null,
        clientSecretHash: null,
        clientSecretCreatedAt: null,
        previousClientSecretHash: null,
        previousClientSecretExpiresAt: null,
      }),

    /** Whatever its status, so that it can be prepared before people use it. */
    async exists({ organizationId, applicationId }) {
      const application = await client.application.findUnique({
        where: { organizationId_id: { organizationId, id: applicationId } },
        select: { id: true },
      });
      return application !== null;
    },

    /**
     * The application, when people can sign in to it: it is active, belongs to
     * the organization, and that organization is active. Machine-to-machine
     * applications have no users.
     */
    findForSignIn({ organizationId, applicationId }) {
      return client.application.findUnique({
        where: {
          ...byId({ organizationId, applicationId }),
          status: 'ACTIVE',
          ...HAS_USERS,
          organization: ACTIVE_ORGANIZATION,
        },
        select: { id: true, organizationId: true },
      });
    },

    /**
     * The application as an OAuth client, with the hashes of its secrets and
     * the key of its pairwise identifiers. Only
     * for the OAuth endpoints. `isUsable` tells whether people can sign in to it.
     */
    async findClient({ clientId }) {
      const found = await client.application.findUnique({
        where: { clientId },
        select: {
          ...select,
          clientSecretHash: true,
          previousClientSecretHash: true,
          subjectSector: { select: { secret: true } },
          organization: { select: { name: true, status: true, deletedAt: true } },
        },
      });
      if (!found) return null;
      const { organization, ...application } = found;
      return {
        ...toApplication(application),
        organizationName: organization.name,
        isUsable:
          application.status === 'ACTIVE' &&
          application.applicationType !== 'MACHINE_TO_MACHINE' &&
          organization.status === 'ACTIVE' &&
          organization.deletedAt === null,
      };
    },
  };
}
