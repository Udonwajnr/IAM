import { ERROR_CODES } from '@identityhub/shared';
import { AppError, notFoundError } from '../../lib/errors.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { AUDIT_EVENTS } from './audit-events.js';

const MAX_EXPORT = 100_000;
const EXPORT_BATCH = 500;

/**
 * Reads the audit log of one organization. Nothing here, or anywhere else, can
 * change or delete an event.
 */
export function createAuditService({ store, authorization, maxExport = MAX_EXPORT }) {
  const authorize = (repositories, { auth, organizationId, permission }) =>
    authorization.authorize(repositories, { auth, organizationId, permission });

  /** The names of end users are personal data, which needs its own permission. */
  const findNames = (access, events) =>
    store.auditEvents.findNames({
      organizationId: access.organizationId,
      events,
      withEndUsers: access.permissions.has(PERMISSIONS.END_USERS_READ),
    });

  async function* readBatches(access, filters) {
    let cursor;
    do {
      const events = await store.auditEvents.findPage({ ...filters, cursor, limit: EXPORT_BATCH });
      const page = events.slice(0, EXPORT_BATCH);
      if (page.length > 0) yield { events: page, names: await findNames(access, page) };
      cursor = events.length > EXPORT_BATCH ? page.at(-1) : null;
    } while (cursor);
  }

  return {
    async list({ auth, organizationId, limit, cursor, ...filters }) {
      const permission = PERMISSIONS.AUDIT_LOGS_READ;
      const access = await authorize(store, { auth, organizationId, permission });
      const events = await store.auditEvents.findPage({
        organizationId,
        cursor,
        limit,
        ...toColumns(filters),
      });
      return { events, names: await findNames(access, events.slice(0, limit)) };
    },

    async get({ auth, organizationId, eventId }) {
      const permission = PERMISSIONS.AUDIT_LOGS_READ;
      const access = await authorize(store, { auth, organizationId, permission });
      const event = await store.auditEvents.findById({ organizationId, eventId });
      if (!event) throw notFoundError();
      return { event, names: await findNames(access, [event]) };
    },

    /**
     * Prepares an export and records it. Returns the batches as an async
     * iterable, so that they are never in memory together. It ends with the
     * events that exist now, and refuses instead of leaving any out.
     */
    async export({ auth, organizationId, format, ...query }) {
      const permission = PERMISSIONS.AUDIT_LOGS_EXPORT;
      const access = await authorize(store, { auth, organizationId, permission });
      const now = new Date();
      const to = query.to && query.to < now ? query.to : now;
      const filters = { organizationId, ...toColumns({ ...query, to }) };
      const eventCount = await store.auditEvents.countUpTo({ ...filters, limit: maxExport + 1 });
      if (eventCount > maxExport) {
        throw new AppError({
          statusCode: 409,
          code: ERROR_CODES.EXPORT_TOO_LARGE,
          message: `More than ${maxExport} events match. Choose a shorter period or add filters.`,
        });
      }
      await store.auditEvents.record({
        auth,
        organizationId,
        eventType: AUDIT_EVENTS.AUDIT_LOG_EXPORTED,
        resourceType: 'organization',
        resourceId: organizationId,
        metadata: {
          format,
          eventCount,
          from: query.from,
          to,
          // Not their values: a search can be someone's personal data.
          filters: Object.keys(query).filter((key) => !['from', 'to'].includes(key)),
        },
      });
      return readBatches(access, filters);
    },
  };
}

/** `action` is the name in the API, and `eventType` the column. */
const toColumns = ({ action, ...filters }) => ({ ...filters, eventType: action });
