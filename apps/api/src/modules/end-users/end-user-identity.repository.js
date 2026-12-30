import { pageArguments } from '../../lib/pagination.js';

// The provider's subject is left out. Nobody needs it back, and it identifies
// the person outside this organization as well.
const identitySelect = {
  id: true,
  provider: true,
  ssoConnectionId: true,
  lastAuthenticatedAt: true,
  email: true,
  emailVerifiedAt: true,
  createdAt: true,
};

/** The provider key of identities that belong to a connection. */
export const ssoProviderOf = (ssoConnectionId) => `sso:${ssoConnectionId}`;

export function createEndUserIdentityRepository(client) {
  return {
    findPage({ organizationId, endUserId, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      return client.endUserIdentity.findMany({
        where: { ...where, organizationId, endUserId },
        select: identitySelect,
        ...page,
      });
    },

    findAll({ organizationId, endUserId }) {
      return client.endUserIdentity.findMany({
        where: { organizationId, endUserId },
        select: identitySelect,
        orderBy: { id: 'asc' },
      });
    },

    count: ({ organizationId, endUserId }) =>
      client.endUserIdentity.count({ where: { organizationId, endUserId } }),

    create: ({ email, ...fields }) =>
      client.endUserIdentity.create({
        // The API has already normalized the email.
        data: { ...fields, email, normalizedEmail: email },
        select: identitySelect,
      }),

    /** The identity of someone who signs in through a connection. */
    findForSso: ({ organizationId, ssoConnectionId, issuer, providerSubject }) =>
      client.endUserIdentity.findUnique({
        where: {
          organizationId_provider_providerSubject: {
            organizationId,
            provider: ssoProviderOf(ssoConnectionId),
            providerSubject,
          },
          ssoConnectionId,
          issuer,
        },
        select: { id: true, endUserId: true },
      }),

    async recordSignIn({ organizationId, identityId, email, emailVerifiedAt }) {
      await client.endUserIdentity.update({
        where: { organizationId_id: { organizationId, id: identityId } },
        data: {
          lastAuthenticatedAt: new Date(),
          ...(email && { email, normalizedEmail: email, emailVerifiedAt }),
        },
        select: { id: true },
      });
    },

    countForSsoConnection: ({ organizationId, ssoConnectionId }) =>
      client.endUserIdentity.count({ where: { organizationId, ssoConnectionId } }),

    async removeForSsoConnection({ organizationId, ssoConnectionId }) {
      const { count } = await client.endUserIdentity.deleteMany({
        where: { organizationId, ssoConnectionId },
      });
      return count;
    },

    /** Frees an external account that belonged to an end user who was deleted. */
    async removeOfDeletedEndUser({ organizationId, provider, providerSubject }) {
      await client.endUserIdentity.deleteMany({
        where: {
          organizationId,
          provider,
          providerSubject,
          endUser: { deletedAt: { not: null } },
        },
      });
    },

    /** Deletes one identity, and returns it or null when there is none. */
    async remove({ organizationId, endUserId, identityId }) {
      const identity = await client.endUserIdentity.findUnique({
        where: { id: identityId, organizationId, endUserId },
        select: identitySelect,
      });
      if (identity) await client.endUserIdentity.delete({ where: { id: identityId } });
      return identity;
    },

    /**
     * For an end user who is deleted. Identities of single sign-on stay with the
     * deleted record. Without them, a connection that creates accounts would let
     * the same person straight back in.
     */
    async removeAllButSso({ organizationId, endUserId }) {
      const { count } = await client.endUserIdentity.deleteMany({
        where: { organizationId, endUserId, ssoConnectionId: null },
      });
      return count;
    },
  };
}
