import { Router } from 'express';
import { toPage } from '../../lib/pagination.js';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { applicationParams } from '../end-user-authentication/end-user-authentication.schemas.js';
import { listQuery, organizationParams } from '../organizations/organization.schemas.js';
import {
  createApplicationBody,
  createScopeBody,
  createSecretBody,
  scopeParams,
  toApplicationResponse,
  toClientSecretResponse,
  toScopeResponse,
  updateApplicationBody,
  updateOAuthBody,
  updateScopeBody,
} from './application.schemas.js';

/** For members managing applications. Mounted at those of an organization. */
export function createApplicationRouter({ applicationService, scopeService, requirePermission }) {
  const router = Router({ mergeParams: true });
  const application = validate({ params: applicationParams });
  const canRead = requirePermission(PERMISSIONS.APPLICATIONS_READ);
  const canManageOAuth = requirePermission(PERMISSIONS.APPLICATIONS_MANAGE_OAUTH);
  const canManageSecrets = requirePermission(PERMISSIONS.APPLICATIONS_MANAGE_SECRETS);
  const canDisable = requirePermission(PERMISSIONS.APPLICATIONS_DISABLE);

  router.get(
    '/',
    validate({ params: organizationParams, query: listQuery }),
    canRead,
    async (req, res) => {
      const { params, query } = req.valid;
      const rows = await applicationService.list({ auth: req.auth, ...params, ...query });
      res.json(toPage(rows, query.limit, toApplicationResponse));
    },
  );
  router.post(
    '/',
    validate({ params: organizationParams, body: createApplicationBody }),
    requirePermission(PERMISSIONS.APPLICATIONS_CREATE),
    async (req, res) => {
      const { params, body } = req.valid;
      const created = await applicationService.create({ auth: req.auth, ...params, input: body });
      res.status(201).json(toApplicationResponse(created));
    },
  );
  router.get('/:applicationId', application, canRead, async (req, res) => {
    const found = await applicationService.get({ auth: req.auth, ...req.valid.params });
    res.json(toApplicationResponse(found));
  });
  router.patch(
    '/:applicationId',
    validate({ params: applicationParams, body: updateApplicationBody }),
    requirePermission(PERMISSIONS.APPLICATIONS_UPDATE),
    async (req, res) => {
      const { params, body } = req.valid;
      const input = { auth: req.auth, ...params, changes: body };
      res.json(toApplicationResponse(await applicationService.update(input)));
    },
  );
  router.patch(
    '/:applicationId/oauth',
    validate({ params: applicationParams, body: updateOAuthBody }),
    canManageOAuth,
    async (req, res) => {
      const { params, body } = req.valid;
      const input = { auth: req.auth, ...params, changes: body };
      res.json(toApplicationResponse(await applicationService.updateOAuth(input)));
    },
  );
  router.post(
    '/:applicationId/client-secret',
    validate({ params: applicationParams, body: createSecretBody }),
    canManageSecrets,
    async (req, res) => {
      const { params, body } = req.valid;
      const result = await applicationService.createSecret({ auth: req.auth, ...params, ...body });
      res.status(201).json(toClientSecretResponse(result));
    },
  );
  router.delete(
    '/:applicationId/client-secret',
    application,
    canManageSecrets,
    async (req, res) => {
      await applicationService.revokeSecret({ auth: req.auth, ...req.valid.params });
      res.status(204).end();
    },
  );
  router.post('/:applicationId/disable', application, canDisable, async (req, res) => {
    const input = { auth: req.auth, ...req.valid.params };
    res.json(toApplicationResponse(await applicationService.disable(input)));
  });
  router.post('/:applicationId/enable', application, canDisable, async (req, res) => {
    const input = { auth: req.auth, ...req.valid.params };
    res.json(toApplicationResponse(await applicationService.enable(input)));
  });

  router.get(
    '/:applicationId/scopes',
    validate({ params: applicationParams, query: listQuery }),
    canRead,
    async (req, res) => {
      const { params: context, query } = req.valid;
      const rows = await scopeService.list({ auth: req.auth, context, ...query });
      res.json(toPage(rows, query.limit, toScopeResponse));
    },
  );
  router.post(
    '/:applicationId/scopes',
    validate({ params: applicationParams, body: createScopeBody }),
    canManageOAuth,
    async (req, res) => {
      const { params: context, body } = req.valid;
      const scope = await scopeService.create({ auth: req.auth, context, ...body });
      res.status(201).json(toScopeResponse(scope));
    },
  );
  router.patch(
    '/:applicationId/scopes/:scopeId',
    validate({ params: scopeParams, body: updateScopeBody }),
    canManageOAuth,
    async (req, res) => {
      const { params, body: changes } = req.valid;
      const { scopeId, ...context } = params;
      const scope = await scopeService.update({ auth: req.auth, context, scopeId, changes });
      res.json(toScopeResponse(scope));
    },
  );
  router.delete(
    '/:applicationId/scopes/:scopeId',
    validate({ params: scopeParams }),
    canManageOAuth,
    async (req, res) => {
      const { scopeId, ...context } = req.valid.params;
      await scopeService.remove({ auth: req.auth, context, scopeId });
      res.status(204).end();
    },
  );
  return router;
}
