const active = { status: 'ACTIVE', deletedAt: null };

export function createOrganizationRepository(client) {
  return {
    findActiveById(id) {
      return client.organization.findUnique({ where: { id, ...active } });
    },

    /**
     * Locks an active organization until the transaction ends, and returns
     * whether it exists. NO KEY UPDATE makes other changes wait, without
     * blocking inserts of rows that merely reference the organization.
     */
    async lockActive(id) {
      const rows = await client.$queryRaw`
        SELECT id FROM organizations
        WHERE id = ${id}::uuid AND status = 'ACTIVE' AND deleted_at IS NULL
        FOR NO KEY UPDATE`;
      return rows.length === 1;
    },

    /** As `lockActive`, but any number of transactions can hold it together. */
    async lockActiveShared(id) {
      const rows = await client.$queryRaw`
        SELECT id FROM organizations
        WHERE id = ${id}::uuid AND status = 'ACTIVE' AND deleted_at IS NULL
        FOR SHARE`;
      return rows.length === 1;
    },

    create({ name, slug, metadata }) {
      return client.organization.create({ data: { name, slug, metadata } });
    },

    update({ organizationId, changes: { name, slug, metadata } }) {
      return client.organization.update({
        where: { id: organizationId },
        data: { name, slug, metadata },
      });
    },

    async deactivate(id) {
      await client.organization.update({ where: { id }, data: { deletedAt: new Date() } });
    },

    async hasActiveApplications(organizationId) {
      return (await client.application.count({ where: { organizationId, status: 'ACTIVE' } })) > 0;
    },
  };
}
