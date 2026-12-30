const active = { status: 'ACTIVE', deletedAt: null };

const accountSelect = {
  id: true,
  email: true,
  name: true,
  emailVerifiedAt: true,
  createdAt: true,
  updatedAt: true,
  identities: {
    select: { id: true, provider: true, providerIdentifier: true, lastUsedAt: true },
    orderBy: { id: 'asc' },
  },
};

export function createUserRepository(client) {
  // findUnique throughout, because findFirst would ignore an undefined ID and
  // return some other user.
  return {
    findActiveById(id) {
      return client.user.findUnique({
        where: { id, ...active },
        select: { id: true, normalizedEmail: true, emailVerifiedAt: true },
      });
    },

    findAccount(id) {
      return client.user.findUnique({ where: { id, ...active }, select: accountSelect });
    },

    /** Keeps an active user from being suspended or deleted until the transaction ends. */
    async lockActiveShared(id) {
      const rows = await client.$queryRaw`
        SELECT id FROM users
        WHERE id = ${id}::uuid AND status = 'ACTIVE' AND deleted_at IS NULL
        FOR SHARE`;
      return rows.length === 1;
    },

    /** Locks a user until the transaction ends. Returns `{ id, status }`, or null. */
    async findByEmailForUpdate(normalizedEmail) {
      const [user] = await client.$queryRaw`
        SELECT id, status::text AS status FROM users
        WHERE normalized_email = ${normalizedEmail} AND deleted_at IS NULL
        FOR NO KEY UPDATE`;
      return user ?? null;
    },

    async updateStatus({ id, status }) {
      await client.user.update({ where: { id }, data: { status }, select: { id: true } });
    },

    create({ email, name, isEmailVerified }) {
      return client.user.create({
        // The caller has already normalized the email.
        data: {
          email,
          normalizedEmail: email,
          name,
          emailVerifiedAt: isEmailVerified ? new Date() : null,
        },
        select: { id: true },
      });
    },

    updateName({ id, name }) {
      return client.user.update({
        where: { id, ...active },
        data: { name },
        select: accountSelect,
      });
    },
  };
}
