import { PERMISSIONS } from '../authorization/permissions.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const toDate = (time) => new Date(time).toISOString().slice(0, 10);

/** Every day of the period, with zero where nothing happened. */
function fillDays(rows, { from, days }) {
  const byDate = new Map(rows.map((row) => [row.date, row]));
  return Array.from({ length: days }, (_, index) => {
    const date = toDate(from.getTime() + index * DAY_MS);
    const { succeeded = 0, failed = 0 } = byDate.get(date) ?? {};
    return { date, succeeded, failed };
  });
}

/**
 * The numbers of the dashboard. A number that the member may not look up in
 * detail is null: how many end users there are is also information.
 */
export function createStatisticsService({ store, authorization }) {
  return {
    async get({ auth, organizationId, days }) {
      const { permissions } = await authorization.authorize(store, {
        auth,
        organizationId,
        permission: PERMISSIONS.ORGANIZATIONS_READ,
      });
      // Whole days, so that the first one is not a smaller part of its day.
      const from = new Date(Date.parse(toDate(Date.now())) - (days - 1) * DAY_MS);
      const { statistics } = store;
      const ifAllowed = (permission, load) => (permissions.has(permission) ? load() : null);
      const [endUsers, applications, members, activeSessions, unresolvedAlerts, signIns] =
        await Promise.all([
          ifAllowed(PERMISSIONS.END_USERS_READ, () => statistics.countEndUsers({ organizationId })),
          ifAllowed(PERMISSIONS.APPLICATIONS_READ, () =>
            statistics.countApplications({ organizationId }),
          ),
          ifAllowed(PERMISSIONS.MEMBERS_READ, () => statistics.countMembers({ organizationId })),
          ifAllowed(PERMISSIONS.END_USERS_READ, () =>
            statistics.countActiveSessions({ organizationId }),
          ),
          ifAllowed(PERMISSIONS.SECURITY_ALERTS_READ, () =>
            statistics.countUnresolvedAlerts({ organizationId }),
          ),
          ifAllowed(PERMISSIONS.AUDIT_LOGS_READ, async () =>
            fillDays(await statistics.findSignIns({ organizationId, from }), { from, days }),
          ),
        ]);
      return { endUsers, applications, members, activeSessions, unresolvedAlerts, signIns };
    },
  };
}
