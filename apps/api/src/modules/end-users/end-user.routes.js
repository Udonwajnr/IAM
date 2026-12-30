import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { listSessionsQuery } from '../sessions/session.schemas.js';
import { organizationParams } from '../organizations/organization.schemas.js';
import {
  addIdentityBody,
  createEndUserBody,
  endUserIdentityParams,
  endUserParams,
  endUserSessionParams,
  listEndUsersQuery,
  listIdentitiesQuery,
  updateEndUserBody,
} from './end-user.schemas.js';

/** For administrators managing end users. Mounted below an organization. */
export function createEndUserRouter({ controller, requirePermission }) {
  const router = Router({ mergeParams: true });
  const endUser = validate({ params: endUserParams });

  router.post(
    '/',
    validate({ params: organizationParams, body: createEndUserBody }),
    requirePermission(PERMISSIONS.END_USERS_CREATE),
    controller.create,
  );
  router.get(
    '/',
    validate({ params: organizationParams, query: listEndUsersQuery }),
    requirePermission(PERMISSIONS.END_USERS_READ),
    controller.list,
  );
  router.get('/:endUserId', endUser, requirePermission(PERMISSIONS.END_USERS_READ), controller.get);
  router.patch(
    '/:endUserId',
    validate({ params: endUserParams, body: updateEndUserBody }),
    requirePermission(PERMISSIONS.END_USERS_UPDATE),
    controller.update,
  );
  router.delete(
    '/:endUserId',
    endUser,
    requirePermission(PERMISSIONS.END_USERS_DELETE),
    controller.remove,
  );
  router.post(
    '/:endUserId/suspend',
    endUser,
    requirePermission(PERMISSIONS.END_USERS_SUSPEND),
    controller.suspend,
  );
  router.post(
    '/:endUserId/reactivate',
    endUser,
    requirePermission(PERMISSIONS.END_USERS_SUSPEND),
    controller.reactivate,
  );
  router.post(
    '/:endUserId/reset-mfa',
    endUser,
    requirePermission(PERMISSIONS.END_USERS_RESET_MFA),
    controller.resetMfa,
  );

  router.get(
    '/:endUserId/sessions',
    validate({ params: endUserParams, query: listSessionsQuery }),
    requirePermission(PERMISSIONS.END_USERS_READ),
    controller.listSessions,
  );
  router.post(
    '/:endUserId/sessions/revoke-all',
    endUser,
    requirePermission(PERMISSIONS.END_USERS_MANAGE_SESSIONS),
    controller.revokeAllSessions,
  );
  router.delete(
    '/:endUserId/sessions/:sessionId',
    validate({ params: endUserSessionParams }),
    requirePermission(PERMISSIONS.END_USERS_MANAGE_SESSIONS),
    controller.revokeSession,
  );

  router.get(
    '/:endUserId/identities',
    validate({ params: endUserParams, query: listIdentitiesQuery }),
    requirePermission(PERMISSIONS.END_USERS_READ),
    controller.listIdentities,
  );
  router.post(
    '/:endUserId/identities',
    validate({ params: endUserParams, body: addIdentityBody }),
    requirePermission(PERMISSIONS.END_USERS_MANAGE_IDENTITIES),
    controller.addIdentity,
  );
  router.delete(
    '/:endUserId/identities/:identityId',
    validate({ params: endUserIdentityParams }),
    requirePermission(PERMISSIONS.END_USERS_MANAGE_IDENTITIES),
    controller.removeIdentity,
  );

  return router;
}
