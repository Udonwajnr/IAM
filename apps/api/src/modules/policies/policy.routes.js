import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { listQuery, organizationParams } from '../organizations/organization.schemas.js';
import {
  activatePolicyBody,
  createPolicyBody,
  evaluateBody,
  listPoliciesQuery,
  policyParams,
  toPolicyOperations,
  updatePolicyBody,
  validatePolicyBody,
} from './policy.schemas.js';

/** Mounted below an organization. */
export function createPolicyRouter({ controller, requirePermission }) {
  const router = Router({ mergeParams: true });
  const canRead = requirePermission(PERMISSIONS.POLICIES_READ);
  const canCreate = requirePermission(PERMISSIONS.POLICIES_CREATE);

  router.get(
    '/',
    validate({ params: organizationParams, query: listPoliciesQuery }),
    canRead,
    controller.list,
  );
  router.post(
    '/',
    validate({ params: organizationParams, body: createPolicyBody }),
    canCreate,
    controller.create,
  );
  router.post(
    '/validate',
    validate({ params: organizationParams, body: validatePolicyBody }),
    canCreate,
    controller.validate,
  );
  router.post(
    '/evaluate',
    validate({ params: organizationParams, body: evaluateBody }),
    requirePermission(PERMISSIONS.POLICIES_EVALUATE),
    controller.evaluate,
  );
  router.get('/operations', validate({ params: organizationParams }), canRead, (_req, res) => {
    res.json(toPolicyOperations());
  });
  router.get('/:policyId', validate({ params: policyParams }), canRead, controller.get);
  router.patch(
    '/:policyId',
    validate({ params: policyParams, body: updatePolicyBody }),
    requirePermission(PERMISSIONS.POLICIES_UPDATE),
    controller.update,
  );
  router.delete(
    '/:policyId',
    validate({ params: policyParams }),
    requirePermission(PERMISSIONS.POLICIES_DELETE),
    controller.remove,
  );
  router.post(
    '/:policyId/activate',
    validate({ params: policyParams, body: activatePolicyBody }),
    requirePermission(PERMISSIONS.POLICIES_ACTIVATE),
    controller.activate,
  );
  router.post(
    '/:policyId/disable',
    validate({ params: policyParams }),
    requirePermission(PERMISSIONS.POLICIES_DISABLE),
    controller.disable,
  );
  router.get(
    '/:policyId/versions',
    validate({ params: policyParams, query: listQuery }),
    canRead,
    controller.listVersions,
  );
  return router;
}
