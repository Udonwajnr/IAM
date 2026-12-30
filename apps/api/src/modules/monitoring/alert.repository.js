import { Prisma } from '@prisma/client';
import { pageArguments } from '../../lib/pagination.js';
import { COUNT_BY } from './alert-rules.js';

/** The type and ID that events are counted by. Constants, never input. */
const SUBJECTS = {
  [COUNT_BY.RESOURCE]: Prisma.sql`resource_type AS subject_type, resource_id AS subject_id`,
  [COUNT_BY.APPLICATION]: Prisma.sql`'application' AS subject_type, application_id::text AS subject_id`,
  [COUNT_BY.ADDRESS]: Prisma.sql`'ip_address' AS subject_type, host(ip_address) AS subject_id`,
  [COUNT_BY.USER]: Prisma.sql`'user' AS subject_type, actor_user_id::text AS subject_id`,
};

const people = {
  acknowledgedBy: { select: { id: true, name: true, email: true } },
  resolvedBy: { select: { id: true, name: true, email: true } },
};

export function createAlertRepository(client) {
  return {
    /** Whether this process may look for alerts now. Held until the transaction ends. */
    async tryLockDetection() {
      const [{ locked }] = await client.$queryRaw`
        SELECT pg_try_advisory_xact_lock(hashtext('security_alert_detection')) AS locked`;
      return locked;
    },

    /**
     * What a rule finds at this moment. Events from before an alert about the
     * same thing was resolved do not count again.
     */
    findMatches: ({ key, eventTypes, countBy, threshold, windowSeconds }, now) =>
      client.$queryRaw`
        WITH found AS (
          SELECT id, organization_id, created_at, ${SUBJECTS[countBy]}
          FROM audit_events
          WHERE event_type IN (${Prisma.join(eventTypes)})
            AND created_at > ${new Date(now.getTime() - windowSeconds * 1000)}
        )
        SELECT
          organization_id AS "organizationId",
          subject_type AS "subjectType",
          subject_id AS "subjectId",
          count(*)::int AS "eventCount",
          min(created_at) AS "firstEventAt",
          max(created_at) AS "lastEventAt",
          (array_agg(id ORDER BY created_at DESC, id DESC))[1] AS "lastEventId"
        FROM found
        WHERE subject_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM security_alerts a
          WHERE a.organization_id IS NOT DISTINCT FROM found.organization_id
            AND a.rule = ${key}
            AND a.subject_type = found.subject_type AND a.subject_id = found.subject_id
            AND a.resolved_at >= found.created_at
        )
        GROUP BY 1, 2, 3
        HAVING count(*) >= ${threshold}`,

    findUnresolved: ({ organizationId, rule, subjectType, subjectId }) =>
      client.securityAlert.findFirst({
        // Null means an alert without an organization, so it must not be left out.
        where: {
          organizationId: organizationId ?? null,
          rule,
          subjectType,
          subjectId,
          status: { not: 'RESOLVED' },
        },
      }),

    create: (data) => client.securityAlert.create({ data }),

    /** Adds newer events, unless someone resolved it in the meantime. */
    async extend({ id, eventCount, lastEventAt, lastEventId }) {
      await client.securityAlert.updateMany({
        where: { id, status: { not: 'RESOLVED' } },
        data: { eventCount, lastEventAt, lastEventId },
      });
    },

    findPage({ organizationId, status, cursor, limit }) {
      if (!organizationId) throw new TypeError('An organization is required');
      const { where, ...page } = pageArguments({ cursor, limit, order: 'desc' });
      return client.securityAlert.findMany({
        where: { ...where, organizationId, status },
        include: people,
        ...page,
      });
    },

    findById: ({ organizationId, alertId }) =>
      client.securityAlert.findUnique({ where: { id: alertId, organizationId }, include: people }),

    async findByIdForUpdate({ organizationId, alertId }) {
      await client.$queryRaw`
        SELECT id FROM security_alerts
        WHERE organization_id = ${organizationId}::uuid AND id = ${alertId}::uuid
        FOR NO KEY UPDATE`;
      return client.securityAlert.findUnique({ where: { id: alertId, organizationId } });
    },

    update: ({ organizationId, alertId, fields }) =>
      client.securityAlert.update({
        where: { id: alertId, organizationId },
        data: fields,
        include: people,
      }),
  };
}
