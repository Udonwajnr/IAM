import { isIP } from 'node:net';
import { AUDIT_CATALOG } from './audit-catalog.js';
import { toAuditRecord } from './audit-record.js';

const NEWEST_FIRST = [{ createdAt: 'desc' }, { id: 'desc' }];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * What a search looks at: part of the name of an action, or a whole identifier.
 * The names are looked up here, not in the rows, so an index can be used.
 */
function matching(search) {
  const name = search.toLowerCase().replaceAll(' ', '_');
  const eventTypes = Object.keys(AUDIT_CATALOG).filter((eventType) => eventType.includes(name));
  return [
    { eventType: { in: eventTypes } },
    { requestId: search },
    { resourceId: search.toLowerCase() },
    ...(UUID.test(search) ? [{ actorId: search }, { applicationId: search }] : []),
    ...(isIP(search) ? [{ ipAddress: search }] : []),
  ];
}

/** Always limited to one organization. Prisma would ignore an undefined ID. */
function toWhere({ organizationId, from, to, search, ...filters }) {
  if (!organizationId) throw new TypeError('An organization is required');
  return {
    organizationId,
    ...filters,
    createdAt: { gte: from, lte: to },
    ...(search && { OR: matching(search) }),
  };
}

/** Rows after the last one seen, in the order of the page. */
const after = (cursor) =>
  cursor
    ? {
        createdAt: { lte: cursor.createdAt },
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      }
    : {};

/**
 * @param onRecorded Receives every event. The store passes them on once the
 *   transaction has committed.
 * @param onFailure Called when an event could not be stored.
 */
export function createAuditRepository(client, { onRecorded, onFailure }) {
  return {
    /**
     * Records an event. Call it inside the transaction it describes, so that
     * neither exists without the other: when the event cannot be stored, the
     * operation is undone. Never put secrets or email addresses in `metadata`,
     * because events cannot be edited later.
     *
     * Leave `organizationId` out only for events that concern no single one, and
     * `auth.userId` only when no administrative user acted: a failed sign-in, an
     * end user, or the command line. See audit-record.js for who counts as the
     * actor then.
     */
    async record(event) {
      try {
        const data = toAuditRecord(event);
        await client.auditEvent.create({ data, select: { id: true } });
        onRecorded(data);
      } catch (err) {
        onFailure(err);
        throw err;
      }
    },

    findPage: ({ cursor, limit, ...filters }) =>
      client.auditEvent.findMany({
        where: { AND: [toWhere(filters), after(cursor)] },
        orderBy: NEWEST_FIRST,
        take: limit + 1,
      }),

    /** Counts no further than `limit`, however many there are. */
    countUpTo: ({ limit, ...filters }) =>
      client.auditEvent.count({ where: toWhere(filters), take: limit }),

    findById: ({ organizationId, eventId }) =>
      client.auditEvent.findUnique({ where: { id: eventId, organizationId } }),

    /** Makes processes that start together record signing keys one after another. */
    async lockSigningKeys() {
      await client.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('signing_keys'))`;
    },

    /** The key that was last recorded for a purpose, or undefined. */
    async findLastSigningKeyId({ purpose }) {
      const event = await client.auditEvent.findFirst({
        where: {
          organizationId: null,
          resourceType: 'signing_key',
          metadata: { path: ['purpose'], equals: purpose },
        },
        orderBy: NEWEST_FIRST,
        select: { resourceId: true },
      });
      return event?.resourceId;
    },

    /**
     * Names for the actors and applications of some events, so that a page needs
     * one query for each kind and not one for each row. End users and
     * applications are looked up within the organization only.
     */
    async findNames({ organizationId, events, withEndUsers }) {
      if (!organizationId) throw new TypeError('An organization is required');
      const idsOf = (type) => [
        ...new Set(events.filter((e) => e.actorType === type).map((e) => e.actorId)),
      ];
      const userIds = idsOf('USER');
      const endUserIds = withEndUsers ? idsOf('END_USER') : [];
      const applicationIds = [
        ...new Set(events.map(({ applicationId }) => applicationId).filter(Boolean)),
      ];
      const select = { id: true, name: true, email: true };
      const [users, endUsers, applications] = await Promise.all([
        userIds.length && client.user.findMany({ where: { id: { in: userIds } }, select }),
        endUserIds.length &&
          client.endUser.findMany({ where: { organizationId, id: { in: endUserIds } }, select }),
        applicationIds.length &&
          client.application.findMany({
            where: { organizationId, id: { in: applicationIds } },
            select: { id: true, name: true },
          }),
      ]);
      const byId = (rows) => new Map((rows || []).map((row) => [row.id, row]));
      return {
        USER: byId(users),
        END_USER: byId(endUsers),
        applications: byId(applications),
      };
    },
  };
}
