import { Prisma } from '@prisma/client';
import { pageArguments } from '../../lib/pagination.js';

const versionSelect = { id: true, version: true, effect: true, condition: true };

/** Prisma has two kinds of null for JSON. This is the one of the database. */
const toJson = (condition) => (condition === null ? Prisma.DbNull : condition);

export function createPolicyRepository(client) {
  const byId = ({ organizationId, policyId }) => ({
    organizationId_id: { organizationId, id: policyId },
    deletedAt: null,
  });

  return {
    /**
     * The versions in force for one operation: of the organization for members,
     * and of exactly one application for end users.
     */
    async findInForce({ organizationId, applicationId, domain, action }) {
      const policies = await client.authorizationPolicy.findMany({
        where: {
          organizationId,
          // Prisma would ignore undefined, and return those of every application.
          applicationId: applicationId ?? null,
          domain,
          action,
          status: 'ACTIVE',
          deletedAt: null,
        },
        select: { id: true, key: true, activeVersion: { select: versionSelect } },
        orderBy: { id: 'asc' },
      });
      return policies.map(({ id, key, activeVersion: { version, effect, condition } }) => ({
        id,
        key,
        domain,
        action,
        version,
        effect,
        condition,
      }));
    },

    findPage({ organizationId, applicationId, domain, status, action, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      return client.authorizationPolicy.findMany({
        where: { ...where, organizationId, applicationId, domain, status, action, deletedAt: null },
        include: { activeVersion: { select: versionSelect } },
        ...page,
      });
    },

    findById: ({ organizationId, policyId }) =>
      client.authorizationPolicy.findUnique({
        where: byId({ organizationId, policyId }),
        include: { activeVersion: { select: versionSelect } },
      }),

    count: ({ organizationId }) =>
      client.authorizationPolicy.count({ where: { organizationId, deletedAt: null } }),

    async create({ organizationId, userId, condition, ...fields }) {
      const { id } = await client.authorizationPolicy.create({
        data: {
          organizationId,
          domain: fields.domain,
          applicationId: fields.applicationId,
          key: fields.key,
          name: fields.name,
          description: fields.description,
          action: fields.action,
          effect: fields.effect,
          condition: toJson(condition),
          createdByUserId: userId,
          updatedByUserId: userId,
        },
        select: { id: true },
      });
      return id;
    },

    /** Changes the draft only. What is in force stays as it is. */
    async updateDraft({ organizationId, policyId, userId, changes }) {
      const { name, description, effect, condition } = changes;
      await client.authorizationPolicy.update({
        where: byId({ organizationId, policyId }),
        data: {
          name,
          description,
          effect,
          condition: condition === undefined ? undefined : toJson(condition),
          revision: { increment: 1 },
          updatedByUserId: userId,
        },
        select: { id: true },
      });
    },

    findLatestVersion: ({ organizationId, policyId }) =>
      client.authorizationPolicyVersion.findFirst({
        where: { organizationId, policyId },
        orderBy: { version: 'desc' },
        select: versionSelect,
      }),

    createVersion: ({ organizationId, policyId, userId, version, effect, condition }) =>
      client.authorizationPolicyVersion.create({
        data: {
          organizationId,
          policyId,
          version,
          effect,
          condition: toJson(condition),
          activatedByUserId: userId,
        },
        select: versionSelect,
      }),

    async activate({ organizationId, policyId, versionId }) {
      await client.authorizationPolicy.update({
        where: byId({ organizationId, policyId }),
        data: { status: 'ACTIVE', activeVersionId: versionId },
        select: { id: true },
      });
    },

    async disable({ organizationId, policyId }) {
      await client.authorizationPolicy.update({
        where: byId({ organizationId, policyId }),
        data: { status: 'DISABLED', activeVersionId: null },
        select: { id: true },
      });
    },

    /** Keeps the record and its versions, which explain past decisions. */
    async markDeleted({ organizationId, policyId }) {
      await client.authorizationPolicy.update({
        where: byId({ organizationId, policyId }),
        data: { deletedAt: new Date() },
        select: { id: true },
      });
    },

    findVersionPage({ organizationId, policyId, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit, order: 'desc' });
      return client.authorizationPolicyVersion.findMany({
        where: { ...where, organizationId, policyId },
        ...page,
      });
    },
  };
}
