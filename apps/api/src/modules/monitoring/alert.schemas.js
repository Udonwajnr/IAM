import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';
import { pageOf, timestamp } from '../../lib/schemas.js';
import { SEVERITIES } from '../audit/audit-catalog.js';
import { ALERT_RULES, findRule } from './alert-rules.js';

const ALERT_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'];

export const alertParams = z.strictObject({ organizationId: z.uuid(), alertId: z.uuid() });

export const listAlertsQuery = z.strictObject({
  ...paginationQuery,
  status: z.enum(ALERT_STATUSES).optional(),
});

const person = z
  .strictObject({ id: z.uuid(), name: z.string().nullable(), email: z.string() })
  .nullable();

export const alertResponse = z.strictObject({
  id: z.uuid(),
  rule: z.enum(ALERT_RULES.map(({ key }) => key)),
  title: z.string(),
  description: z.string(),
  severity: z.enum(SEVERITIES),
  status: z.enum(ALERT_STATUSES),
  subject: z.strictObject({ type: z.string(), id: z.string() }).describe('What it is about.'),
  eventCount: z.number().int().describe('The most events that were found within one window.'),
  windowSeconds: z.number().int(),
  threshold: z.number().int(),
  firstEventAt: timestamp,
  lastEventAt: timestamp,
  lastEventId: z.uuid().describe('The newest of the audit events that caused it.'),
  detectedAt: timestamp,
  acknowledgedAt: timestamp.nullable(),
  acknowledgedBy: person,
  resolvedAt: timestamp.nullable(),
  resolvedBy: person,
});

export const alertPageResponse = pageOf(alertResponse);

const toPerson = (user) => user && { id: user.id, name: user.name, email: user.email };

export function toAlertResponse(alert) {
  const { title, description, windowSeconds, threshold } = findRule(alert.rule);
  return {
    id: alert.id,
    rule: alert.rule,
    title,
    description,
    severity: alert.severity,
    status: alert.status,
    subject: { type: alert.subjectType, id: alert.subjectId },
    eventCount: alert.eventCount,
    windowSeconds,
    threshold,
    firstEventAt: alert.firstEventAt,
    lastEventAt: alert.lastEventAt,
    lastEventId: alert.lastEventId,
    detectedAt: alert.detectedAt,
    acknowledgedAt: alert.acknowledgedAt,
    acknowledgedBy: toPerson(alert.acknowledgedBy),
    resolvedAt: alert.resolvedAt,
    resolvedBy: toPerson(alert.resolvedBy),
  };
}
