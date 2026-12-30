import { LOCAL_PROVIDER } from '../authentication/local-provider.js';

/** The only place that reads or writes the password hashes of end users. */
export function createEndUserCredentialRepository(client) {
  return {
    /** Null without an account. `passwordHash` is undefined without a password. */
    async findForLogin({ organizationId, normalizedEmail }) {
      if (!organizationId || !normalizedEmail) {
        throw new TypeError('organizationId and normalizedEmail are required');
      }
      // Not findUnique: the email is unique among users that are not deleted,
      // through a partial index that Prisma does not know.
      const endUser = await client.endUser.findFirst({
        where: { organizationId, normalizedEmail, deletedAt: null },
        select: {
          id: true,
          status: true,
          identities: {
            where: { provider: LOCAL_PROVIDER },
            select: { id: true, passwordCredential: { select: { passwordHash: true } } },
          },
        },
      });
      if (!endUser) return null;
      const [identity] = endUser.identities;
      return {
        endUserId: endUser.id,
        isActive: endUser.status === 'ACTIVE',
        identityId: identity?.id,
        passwordHash: identity?.passwordCredential?.passwordHash,
      };
    },

    async create({ organizationId, identityId, passwordHash }) {
      await client.endUserPasswordCredential.create({
        data: { organizationId, identityId, passwordHash },
        select: { identityId: true },
      });
    },

    /** Whether this is still the password. Call while the end user is locked. */
    async isCurrentHash({ organizationId, identityId, passwordHash }) {
      const where = { organizationId, identityId, passwordHash };
      return (await client.endUserPasswordCredential.count({ where })) === 1;
    },

    /** Does nothing when the password was changed in the meantime. */
    async replaceHash({ organizationId, identityId, currentHash, newHash }) {
      await client.endUserPasswordCredential.updateMany({
        where: { organizationId, identityId, passwordHash: currentHash },
        data: { passwordHash: newHash },
      });
    },
  };
}
