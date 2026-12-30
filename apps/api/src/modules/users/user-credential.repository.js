import { LOCAL_PROVIDER } from '../authentication/local-provider.js';

/** The only place that reads or writes the password hashes of administrative users. */
export function createUserCredentialRepository(client) {
  return {
    /** Null without an account. `passwordHash` is undefined without a password. */
    async findForLogin(normalizedEmail) {
      const user = await client.user.findUnique({
        where: { normalizedEmail },
        select: {
          id: true,
          status: true,
          deletedAt: true,
          identities: {
            where: { provider: LOCAL_PROVIDER },
            select: { id: true, passwordCredential: { select: { passwordHash: true } } },
          },
        },
      });
      if (!user) return null;
      const [identity] = user.identities;
      return {
        userId: user.id,
        isActive: user.status === 'ACTIVE' && user.deletedAt === null,
        identityId: identity?.id,
        passwordHash: identity?.passwordCredential?.passwordHash,
      };
    },

    /** Creates or replaces a user's password. */
    async setPassword({ userId, passwordHash }) {
      const { id: identityId } = await client.identity.upsert({
        where: {
          provider_providerSubject: { provider: LOCAL_PROVIDER, providerSubject: userId },
        },
        create: { userId, provider: LOCAL_PROVIDER, providerSubject: userId },
        update: {},
        select: { id: true },
      });
      await client.userPasswordCredential.upsert({
        where: { identityId },
        create: { identityId, passwordHash },
        update: { passwordHash },
      });
    },

    /** Whether this is still the password. Call while the user is locked. */
    async isCurrentHash({ identityId, passwordHash }) {
      return (
        (await client.userPasswordCredential.count({ where: { identityId, passwordHash } })) === 1
      );
    },

    /** Does nothing when the password was changed in the meantime. */
    async replaceHash({ identityId, currentHash, newHash }) {
      await client.userPasswordCredential.updateMany({
        where: { identityId, passwordHash: currentHash },
        data: { passwordHash: newHash },
      });
    },

    async markUsed(identityId) {
      await client.identity.updateMany({
        where: { id: identityId },
        data: { lastUsedAt: new Date() },
      });
    },
  };
}
