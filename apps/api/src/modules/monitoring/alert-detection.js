import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { ALERT_RULES } from './alert-rules.js';

/**
 * Looks for alerts in the audit events. Meant to run again and again: a finding
 * that already has an alert only updates it. Several processes can run this,
 * because only one of them works at a time.
 *
 * @param onRaised Called with every new alert, once it is stored.
 */
export function createAlertDetection({ store, onRaised = () => {}, rules = ALERT_RULES }) {
  return async function detect(now = new Date()) {
    const raised = await store.transaction(async (tx) => {
      const alerts = [];
      if (!(await tx.securityAlerts.tryLockDetection())) return alerts;
      for (const rule of rules) {
        for (const match of await tx.securityAlerts.findMatches(rule, now)) {
          const { organizationId, subjectType, subjectId } = match;
          const existing = await tx.securityAlerts.findUnresolved({ ...match, rule: rule.key });
          if (existing) {
            if (existing.lastEventId === match.lastEventId) continue;
            const eventCount = Math.max(existing.eventCount, match.eventCount);
            await tx.securityAlerts.extend({ ...match, id: existing.id, eventCount });
            continue;
          }
          const alert = await tx.securityAlerts.create({
            ...match,
            rule: rule.key,
            severity: rule.severity,
          });
          await tx.auditEvents.record({
            auth: { request: {} },
            organizationId: organizationId ?? undefined,
            eventType: AUDIT_EVENTS.SECURITY_ALERT_RAISED,
            resourceType: 'security_alert',
            resourceId: alert.id,
            metadata: { rule: rule.key, subjectType, subjectId, eventCount: match.eventCount },
          });
          alerts.push(alert);
        }
      }
      return alerts;
    });
    raised.forEach(onRaised);
    return raised;
  };
}
