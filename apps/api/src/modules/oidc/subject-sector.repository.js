/** The groups of applications that share pairwise subject identifiers. */
export function createSubjectSectorRepository(client) {
  return {
    /**
     * The sector with this name in the organization. Of several requests at
     * once, one adds it and the others find it.
     *
     * @param secret Used only when the sector is new.
     */
    async findOrCreate({ organizationId, identifier, secret }) {
      await client.subjectSector.createMany({
        data: { organizationId, identifier, secret },
        skipDuplicates: true,
      });
      return client.subjectSector.findUniqueOrThrow({
        where: { organizationId_identifier: { organizationId, identifier } },
        select: { id: true, identifier: true },
      });
    },
  };
}
