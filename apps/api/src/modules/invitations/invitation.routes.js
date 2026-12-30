import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { organizationParams } from '../organizations/organization.schemas.js';
import {
  createInvitationBody,
  invitationParams,
  invitationTokenParams,
  listInvitationsQuery,
} from './invitation.schemas.js';

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** Managing invitations. Mounted below an organization. */
export function createInvitationRouter({ controller, requirePermission, rateLimit }) {
  const router = Router({ mergeParams: true });
  // Shared by both endpoints that send a message.
  const sendLimit = rateLimit({ name: 'invitations:send', limit: 50, windowSeconds: HOUR });

  router.post(
    '/',
    sendLimit,
    validate({ params: organizationParams, body: createInvitationBody }),
    requirePermission(PERMISSIONS.INVITATIONS_CREATE),
    controller.create,
  );
  router.get(
    '/',
    validate({ params: organizationParams, query: listInvitationsQuery }),
    requirePermission(PERMISSIONS.INVITATIONS_READ),
    controller.list,
  );
  router.post(
    '/:invitationId/revoke',
    validate({ params: invitationParams }),
    requirePermission(PERMISSIONS.INVITATIONS_REVOKE),
    controller.revoke,
  );
  router.post(
    '/:invitationId/resend',
    sendLimit,
    validate({ params: invitationParams }),
    requirePermission(PERMISSIONS.INVITATIONS_CREATE),
    controller.resend,
  );

  return router;
}

/** Accepting an invitation, which only needs its token. */
export function createInvitationAcceptanceRouter({ controller, rateLimit }) {
  const router = Router();

  router.post(
    '/:token/accept',
    rateLimit({ name: 'invitations:accept', limit: 10, windowSeconds: MINUTE }),
    validate({ params: invitationTokenParams }),
    controller.accept,
  );

  return router;
}
