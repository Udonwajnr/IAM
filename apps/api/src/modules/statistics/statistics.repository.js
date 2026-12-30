import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { usableAt } from '../sessions/session-records.js';

/** Numbers about one organization, counted from the records themselves. */
export function createStatisticsRepository(client) {
  return {
    async countEndUsers({ organizationId }) {
      const groups = await client.endUser.groupBy({
        by: ['status'],
        where: { organizationId, deletedAt: null },
        _count: true,
      });
      return toCounts(groups, { active: 'ACTIVE', suspended: 'SUSPENDED' });
    },

    async countApplications({ organizationId }) {
      const groups = await client.application.groupBy({
        by: ['status'],
        where: { organizationId },
        _count: true,
      });
      return toCounts(groups, { active: 'ACTIVE', disabled: 'DISABLED' });
    },

    async countMembers({ organizationId }) {
      const groups = await client.membership.groupBy({
        by: ['status'],
        where: { organizationId },
        _count: true,
      });
      return toCounts(groups, { active: 'ACTIVE', suspended: 'SUSPENDED' });
    },

    countActiveSessions: ({ organizationId }) =>
      client.endUserSession.count({ where: { organizationId, ...usableAt(new Date()) } }),

    countUnresolvedAlerts: ({ organizationId }) =>
      client.securityAlert.count({ where: { organizationId, status: { not: 'RESOLVED' } } }),

    /** Sign-ins of end users for each day (UTC), oldest first. Days without any are missing. */
    findSignIns: ({ organizationId, from }) =>
      client.$queryRaw`
        SELECT
          to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
          count(*) FILTER (WHERE event_type = ${AUDIT_EVENTS.END_USER_LOGIN_SUCCEEDED})::int AS succeeded,
          count(*) FILTER (WHERE event_type <> ${AUDIT_EVENTS.END_USER_LOGIN_SUCCEEDED})::int AS failed
        FROM audit_events
        WHERE organization_id = ${organizationId}::uuid
          AND event_type IN (
            ${AUDIT_EVENTS.END_USER_LOGIN_SUCCEEDED},
            ${AUDIT_EVENTS.END_USER_LOGIN_FAILED},
            ${AUDIT_EVENTS.END_USER_MFA_FAILED},
            ${AUDIT_EVENTS.SSO_LOGIN_FAILED})
          AND created_at >= ${from}
        GROUP BY 1
        ORDER BY 1`,
  };
}

function toCounts(groups, names) {
  const countOf = (status) => groups.find((group) => group.status === status)?._count ?? 0;
  const counts = Object.fromEntries(
    Object.entries(names).map(([name, status]) => [name, countOf(status)]),
  );
  return { total: Object.values(counts).reduce((sum, count) => sum + count, 0), ...counts };
}
