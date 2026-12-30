import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from './permissions.js';

/**
 * What also needs a recent proof of who is asking, because a stolen session
 * could otherwise be used to keep access, or to let others in.
 */
export const STEP_UP_PERMISSIONS = new Set([
  PERMISSIONS.SSO_CONNECTIONS_CREATE,
  PERMISSIONS.SSO_CONNECTIONS_MANAGE,
  PERMISSIONS.SSO_POLICY_UPDATE,
  PERMISSIONS.MFA_POLICY_UPDATE,
  PERMISSIONS.END_USERS_RESET_MFA,
  PERMISSIONS.DOMAINS_MANAGE,
  PERMISSIONS.APPLICATIONS_MANAGE_SECRETS,
  PERMISSIONS.ORGANIZATIONS_DEACTIVATE,
]);

const KNOWN_PERMISSIONS = new Set(Object.values(PERMISSIONS));

/**
 * Route guards for members. Mount after `validate`, which checks the
 * organization ID in the path, and after `createRequireAuthentication`.
 *
 * A guard refuses early and shows in the route what it needs. Services check
 * again: reads use the same result, and changes look again under a lock.
 */
export function createRequirePermission({ store, authorization, stepUp }) {
  return (permission) => {
    if (!KNOWN_PERMISSIONS.has(permission)) {
      throw new TypeError(`Unknown permission: ${permission}`);
    }
    return async (req, _res, next) => {
      const { organizationId } = req.valid.params;
      await authorization.authorize(store, { auth: req.auth, organizationId, permission });
      // After the permission, so that nobody is asked for nothing. The request
      // has not done anything yet, and can be sent again as it is.
      if (STEP_UP_PERMISSIONS.has(permission)) {
        const { userId, sessionId } = req.auth;
        await stepUp.requireRecent(store, { owner: { userId }, sessionId });
      }
      next();
    };
  };
}

/**
 * Route guards for end users. Mount after `createRequireEndUser`. The
 * permission is one that the application defined, so it cannot be checked here.
 */
export function createRequireApplicationPermission({ store, applicationAuthorization }) {
  return (permission) => async (req, _res, next) => {
    await applicationAuthorization.authorize(store, { endUser: req.endUser, permission });
    next();
  };
}

/**
 * Records changes that a member tried to make without permission. Mount after
 * the routes. It is an error handler because a refused transaction is rolled
 * back, and would take the event with it.
 *
 * Refused reads are left out: an interface causes them by showing too much.
 * Outsiders are too, or anyone could write to the audit log of any organization.
 */
export function createDenialRecorder({ store, logger }) {
  // Express recognises error handlers by their four parameters.
  return async (err, req, _res, next) => {
    if (err?.denial && req.method !== 'GET') {
      const { organizationId, permission, reason, policies, resource } = err.denial;
      try {
        await store.auditEvents.record({
          auth: req.auth,
          organizationId,
          eventType: AUDIT_EVENTS.AUTHORIZATION_DENIED,
          resourceType: resource?.type ?? 'organization',
          resourceId: resource?.id ?? organizationId,
          metadata: { permission, reason, ...(policies && { policies }) },
        });
      } catch (recordingError) {
        // The answer stays 403.
        logger.error({ err: recordingError }, 'Denied request could not be recorded');
      }
    }
    next(err);
  };
}
