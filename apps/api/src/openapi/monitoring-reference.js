import { ERROR_CODES as E } from '@identityhub/shared';
import {
  auditEventPageResponse,
  auditEventParams,
  auditEventResponse,
  exportAuditEventsQuery,
  listAuditEventsQuery,
} from '../modules/audit/audit.schemas.js';
import { authenticationSettingsResponse } from '../modules/authentication/authentication-settings.routes.js';
import { PERMISSIONS } from '../modules/authorization/permissions.js';
import { ALERT_RULES } from '../modules/monitoring/alert-rules.js';
import {
  alertPageResponse,
  alertParams,
  alertResponse,
  listAlertsQuery,
} from '../modules/monitoring/alert.schemas.js';
import { organizationParams } from '../modules/organizations/organization.schemas.js';
import { statisticsQuery, statisticsResponse } from '../modules/statistics/statistics.routes.js';

export const AUDIT_GUIDE = [
  'Who did what in an organization and its applications, newest first. Events are written in the same transaction as the change they describe, and there is no way to change or delete one through the API.',
  '`actor.type` tells the two kinds of accounts apart: `USER` for members, and `END_USER` for the people who sign in to applications. `API_CLIENT` is an OAuth client, `SYSTEM` is IdentityHub or its operator, and `ANONYMOUS` means that nobody proved who they are.',
  'Sign-ins of administrative users concern no single organization, so they are not part of any organization’s log.',
].join('\n\n');

export const ALERT_GUIDE = [
  'What fixed rules found in the audit log. There is at most one alert that is not resolved for each rule and subject. The same thing raises a new one only when it happens again after that.',
  '| Rule | Raised after | Within |\n| --- | --- | --- |',
  ...ALERT_RULES.map(
    ({ key, threshold, windowSeconds }) =>
      `| \`${key}\` | ${threshold} ${threshold === 1 ? 'event' : 'events'} | ${windowSeconds / 60} minutes |`,
  ),
]
  .join('\n')
  .replace('that.\n|', 'that.\n\n|');

const AUDIT = '/organizations/{organizationId}/audit-logs';
const ALERTS = '/organizations/{organizationId}/security-alerts';

export const MONITORING_OPERATIONS = [
  {
    operationId: 'listAuditEvents',
    method: 'get',
    path: AUDIT,
    tag: 'Audit log',
    summary: 'List audit events',
    description: 'All filters must match.',
    permission: PERMISSIONS.AUDIT_LOGS_READ,
    params: organizationParams,
    query: listAuditEventsQuery,
    success: { status: 200, description: 'A page', schema: auditEventPageResponse },
  },
  {
    operationId: 'exportAuditEvents',
    method: 'get',
    path: `${AUDIT}/export`,
    tag: 'Audit log',
    summary: 'Export audit events',
    description:
      'Streams a file with every event that matches, as CSV or as one JSON object on each line. At most 100,000: with more it is refused, and nothing is left out without saying so. If something fails while it is sent, the connection is broken off, so check that the download was complete. The export itself is recorded. At most 10 in 10 minutes.',
    permission: PERMISSIONS.AUDIT_LOGS_EXPORT,
    params: organizationParams,
    query: exportAuditEventsQuery,
    success: { status: 200, description: 'The file', contentType: 'text/csv' },
    errors: { 409: [E.EXPORT_TOO_LARGE] },
  },
  {
    operationId: 'getAuditEvent',
    method: 'get',
    path: `${AUDIT}/{eventId}`,
    tag: 'Audit log',
    summary: 'Get an audit event',
    permission: PERMISSIONS.AUDIT_LOGS_READ,
    params: auditEventParams,
    success: { status: 200, description: 'The event', schema: auditEventResponse },
  },
  {
    operationId: 'listSecurityAlerts',
    method: 'get',
    path: ALERTS,
    tag: 'Security alerts',
    summary: 'List security alerts',
    description: 'Newest first.',
    permission: PERMISSIONS.SECURITY_ALERTS_READ,
    params: organizationParams,
    query: listAlertsQuery,
    success: { status: 200, description: 'A page', schema: alertPageResponse },
  },
  {
    operationId: 'getSecurityAlert',
    method: 'get',
    path: `${ALERTS}/{alertId}`,
    tag: 'Security alerts',
    summary: 'Get a security alert',
    permission: PERMISSIONS.SECURITY_ALERTS_READ,
    params: alertParams,
    success: { status: 200, description: 'The alert', schema: alertResponse },
  },
  {
    operationId: 'acknowledgeSecurityAlert',
    method: 'post',
    path: `${ALERTS}/{alertId}/acknowledge`,
    tag: 'Security alerts',
    summary: 'Acknowledge a security alert',
    description: 'Shows others that someone is looking into it.',
    permission: PERMISSIONS.SECURITY_ALERTS_MANAGE,
    params: alertParams,
    success: { status: 200, description: 'Acknowledged', schema: alertResponse },
    errors: { 409: [E.INVALID_STATUS_CHANGE] },
  },
  {
    operationId: 'resolveSecurityAlert',
    method: 'post',
    path: `${ALERTS}/{alertId}/resolve`,
    tag: 'Security alerts',
    summary: 'Resolve a security alert',
    description: 'Cannot be undone. Events from before this do not raise it again.',
    permission: PERMISSIONS.SECURITY_ALERTS_MANAGE,
    params: alertParams,
    success: { status: 200, description: 'Resolved', schema: alertResponse },
    errors: { 409: [E.INVALID_STATUS_CHANGE] },
  },
  {
    operationId: 'getStatistics',
    method: 'get',
    path: '/organizations/{organizationId}/statistics',
    tag: 'Organizations',
    summary: 'Get the numbers of an organization',
    permission: PERMISSIONS.ORGANIZATIONS_READ,
    params: organizationParams,
    query: statisticsQuery,
    success: { status: 200, description: 'The numbers', schema: statisticsResponse },
  },
  {
    operationId: 'getAuthenticationSettings',
    method: 'get',
    path: '/organizations/{organizationId}/authentication-settings',
    tag: 'Organizations',
    summary: 'Get the settings for signing in',
    permission: PERMISSIONS.ORGANIZATIONS_READ,
    params: organizationParams,
    success: { status: 200, description: 'The settings', schema: authenticationSettingsResponse },
  },
];
