import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { applicationParams } from '../end-user-authentication/end-user-authentication.schemas.js';
import { organizationParams } from '../organizations/organization.schemas.js';
import {
  applicationMfaPolicyBody,
  organizationMfaPolicyBody,
  toApplicationColumns,
  toApplicationMfaPolicyResponse,
  toOrganizationColumns,
  toOrganizationMfaPolicyResponse,
} from './mfa-policy.schemas.js';

/** Who must have a second factor. Mounted below one organization. */
export function createMfaPolicyRouter({ policyService, requirePermission }) {
  const router = Router({ mergeParams: true });
  const canRead = requirePermission(PERMISSIONS.MFA_POLICY_READ);
  const canUpdate = requirePermission(PERMISSIONS.MFA_POLICY_UPDATE);

  router.get('/mfa-policy', validate({ params: organizationParams }), canRead, async (req, res) => {
    const input = { auth: req.auth, ...req.valid.params };
    res.json(toOrganizationMfaPolicyResponse(await policyService.getForOrganization(input)));
  });
  router.put(
    '/mfa-policy',
    validate({ params: organizationParams, body: organizationMfaPolicyBody }),
    canUpdate,
    async (req, res) => {
      const { params, body } = req.valid;
      const input = { auth: req.auth, ...params, fields: toOrganizationColumns(body) };
      res.json(toOrganizationMfaPolicyResponse(await policyService.replaceForOrganization(input)));
    },
  );
  router.get(
    '/applications/:applicationId/mfa-policy',
    validate({ params: applicationParams }),
    canRead,
    async (req, res) => {
      const input = { auth: req.auth, ...req.valid.params };
      res.json(toApplicationMfaPolicyResponse(await policyService.getForApplication(input)));
    },
  );
  router.put(
    '/applications/:applicationId/mfa-policy',
    validate({ params: applicationParams, body: applicationMfaPolicyBody }),
    canUpdate,
    async (req, res) => {
      const { params, body } = req.valid;
      const input = { auth: req.auth, ...params, fields: toApplicationColumns(body) };
      res.json(toApplicationMfaPolicyResponse(await policyService.replaceForApplication(input)));
    },
  );
  return router;
}
