import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import {
  createOrganizationBody,
  listQuery,
  organizationParams,
  updateOrganizationBody,
} from './organization.schemas.js';

const HOUR = 60 * 60;

export function createOrganizationRouter({ controller, requirePermission, rateLimit }) {
  const router = Router();

  router.post(
    '/',
    rateLimit({ name: 'organizations:create', limit: 10, windowSeconds: HOUR }),
    validate({ body: createOrganizationBody }),
    controller.create,
  );
  router.get('/', validate({ query: listQuery }), controller.list);
  router.get(
    '/:organizationId',
    validate({ params: organizationParams }),
    requirePermission(PERMISSIONS.ORGANIZATIONS_READ),
    controller.get,
  );
  router.patch(
    '/:organizationId',
    validate({ params: organizationParams, body: updateOrganizationBody }),
    requirePermission(PERMISSIONS.ORGANIZATIONS_UPDATE),
    controller.update,
  );
  router.delete(
    '/:organizationId',
    validate({ params: organizationParams }),
    requirePermission(PERMISSIONS.ORGANIZATIONS_DEACTIVATE),
    controller.deactivate,
  );

  return router;
}
