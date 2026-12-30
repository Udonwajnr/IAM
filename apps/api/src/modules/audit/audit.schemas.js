import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';
import { pageOf, text, timestamp } from '../../lib/schemas.js';
import { ACTOR_TYPES, CATEGORIES, OUTCOMES, SEVERITIES } from './audit-catalog.js';

const SEPARATOR = '|';

/** The order is by time and then by ID, so a cursor needs both. */
const encodeCursor = ({ createdAt, id }) =>
  Buffer.from([createdAt.toISOString(), id].join(SEPARATOR)).toString('base64url');

const cursorInput = z
  .string()
  .max(120)
  .transform((value, context) => {
    const [time, id] = Buffer.from(value, 'base64url').toString().split(SEPARATOR);
    const isValid = timestamp.safeParse(time).success && z.uuid().safeParse(id).success;
    if (isValid) return { createdAt: new Date(time), id };
    context.addIssue({ code: 'custom', message: 'Invalid cursor' });
    return z.NEVER;
  });

const dateInput = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

const filters = {
  from: dateInput.optional().describe('Events at or after this time.'),
  to: dateInput.optional().describe('Events at or before this time.'),
  actorType: z.enum(ACTOR_TYPES).optional(),
  actorId: z.uuid().optional(),
  action: z
    .string()
    .max(100)
    .regex(/^[a-z_.]+$/, 'Must be the name of an action, such as application.registered')
    .optional()
    .describe('The exact name, such as `application.registered`.'),
  category: z.enum(CATEGORIES).optional(),
  resourceType: z
    .string()
    .max(100)
    .regex(/^[a-z_]+$/)
    .optional(),
  resourceId: text({ max: 255 }).optional(),
  outcome: z.enum(OUTCOMES).optional(),
  severity: z.enum(SEVERITIES).optional(),
  applicationId: z.uuid().optional(),
  search: text({ max: 100 })
    .optional()
    .describe(
      'Part of the name of an action, or a whole request ID, resource ID, actor ID, application ID or IP address.',
    ),
};
const isRangeValid = ({ from, to }) => !from || !to || from <= to;
const RANGE_ERROR = { path: ['from'], message: 'Must not be after `to`' };

export const auditEventParams = z.strictObject({ organizationId: z.uuid(), eventId: z.uuid() });

export const listAuditEventsQuery = z
  .strictObject({ limit: paginationQuery.limit, cursor: cursorInput.optional(), ...filters })
  .refine(isRangeValid, RANGE_ERROR);

export const exportAuditEventsQuery = z
  .strictObject({ format: z.enum(['csv', 'ndjson']).default('csv'), ...filters })
  .refine(isRangeValid, RANGE_ERROR);

export const auditEventResponse = z.strictObject({
  id: z.uuid(),
  action: z.string(),
  category: z.enum(CATEGORIES),
  outcome: z.enum(OUTCOMES),
  severity: z.enum(SEVERITIES),
  actor: z.strictObject({
    type: z
      .enum(ACTOR_TYPES)
      .describe('`ANONYMOUS` when nobody proved who they are, as in a failed sign-in.'),
    id: z.uuid().nullable(),
    name: z.string().nullable(),
    email: z
      .string()
      .nullable()
      .describe('Of an end user only for members with the permission `end-users:read`.'),
  }),
  resource: z.strictObject({ type: z.string(), id: z.string().nullable() }).nullable(),
  application: z.strictObject({ id: z.uuid(), name: z.string().nullable() }).nullable(),
  sessionId: z.uuid().nullable(),
  requestId: z.string().nullable(),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: timestamp,
});

export const auditEventPageResponse = pageOf(auditEventResponse);

export const toAuditEventResponse = (names) => (event) => {
  const actor = names[event.actorType]?.get(event.actorId);
  return {
    id: event.id,
    action: event.eventType,
    category: event.category,
    outcome: event.outcome,
    severity: event.severity,
    actor: {
      type: event.actorType,
      id: event.actorId,
      name: actor?.name ?? null,
      email: actor?.email ?? null,
    },
    resource: event.resourceType && { type: event.resourceType, id: event.resourceId },
    application: event.applicationId && {
      id: event.applicationId,
      name: names.applications.get(event.applicationId)?.name ?? null,
    },
    sessionId: event.sessionId,
    requestId: event.requestId,
    ipAddress: event.ipAddress,
    userAgent: event.userAgent,
    metadata: event.metadata,
    createdAt: event.createdAt,
  };
};

export const toAuditEventPage = ({ events, names }, limit) => {
  const page = events.slice(0, limit);
  return {
    data: page.map(toAuditEventResponse(names)),
    nextCursor: events.length > limit ? encodeCursor(page.at(-1)) : null,
  };
};
