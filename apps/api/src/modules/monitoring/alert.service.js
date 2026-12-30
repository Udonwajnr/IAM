import { ERROR_CODES } from '@identityhub/shared';
import { conflictError, notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';

/** What members do with the alerts of their organization. */
export function createAlertService({ store, authorization }) {
  function change({ auth, organizationId, alertId, from, eventType, toFields }) {
    return store.transaction(async (tx) => {
      const permission = PERMISSIONS.SECURITY_ALERTS_MANAGE;
      await authorization.authorizeDataChange(tx, { auth, organizationId, permission });
      const alert = await tx.securityAlerts.findByIdForUpdate({ organizationId, alertId });
      if (!alert) throw notFoundError();
      if (!from.includes(alert.status)) {
        throw conflictError(
          ERROR_CODES.INVALID_STATUS_CHANGE,
          `This alert is already ${alert.status.toLowerCase()}.`,
        );
      }
      const fields = toFields(auth.userId, new Date());
      const updated = await tx.securityAlerts.update({ organizationId, alertId, fields });
      await tx.auditEvents.record({
        auth,
        organizationId,
        eventType,
        resourceType: 'security_alert',
        resourceId: alertId,
        metadata: { rule: alert.rule },
      });
      return updated;
    });
  }

  const authorizeRead = ({ auth, organizationId }) =>
    authorization.authorize(store, {
      auth,
      organizationId,
      permission: PERMISSIONS.SECURITY_ALERTS_READ,
    });

  return {
    async list({ auth, organizationId, ...query }) {
      await authorizeRead({ auth, organizationId });
      return store.securityAlerts.findPage({ organizationId, ...query });
    },

    async get({ auth, organizationId, alertId }) {
      await authorizeRead({ auth, organizationId });
      const alert = await store.securityAlerts.findById({ organizationId, alertId });
      if (!alert) throw notFoundError();
      return alert;
    },

    /** Someone is looking into it. */
    acknowledge: (input) =>
      change({
        ...input,
        from: ['OPEN'],
        eventType: AUDIT_EVENTS.SECURITY_ALERT_ACKNOWLEDGED,
        toFields: (userId, now) => ({
          status: 'ACKNOWLEDGED',
          acknowledgedAt: now,
          acknowledgedByUserId: userId,
        }),
      }),

    /** Dealt with. The same thing raises a new alert only when it happens again. */
    resolve: (input) =>
      change({
        ...input,
        from: ['OPEN', 'ACKNOWLEDGED'],
        eventType: AUDIT_EVENTS.SECURITY_ALERT_RESOLVED,
        toFields: (userId, now) => ({
          status: 'RESOLVED',
          resolvedAt: now,
          resolvedByUserId: userId,
        }),
      }),
  };
}
