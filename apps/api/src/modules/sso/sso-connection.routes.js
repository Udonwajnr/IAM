import { Router } from 'express';
import { toPage } from '../../lib/pagination.js';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { listQuery, organizationParams } from '../organizations/organization.schemas.js';
import {
  connectionParams,
  createConnectionBody,
  createConnectionMapper,
  updateConnectionBody,
  updateSsoPolicyBody,
} from './sso-connection.schemas.js';

export const SAML_METADATA_TYPE = 'application/samlmetadata+xml';

/** For members managing identity providers. Mounted at those of an organization. */
export function createSsoConnectionRouter({
  connectionService,
  serviceProvider,
  requirePermission,
  rateLimit,
}) {
  const router = Router({ mergeParams: true });
  const connection = validate({ params: connectionParams });
  const canRead = requirePermission(PERMISSIONS.SSO_CONNECTIONS_READ);
  const canManage = requirePermission(PERMISSIONS.SSO_CONNECTIONS_MANAGE);
  const toResponse = createConnectionMapper(serviceProvider);
  // Both make the API call another server.
  const checkLimit = rateLimit({ name: 'sso-check', limit: 30, windowSeconds: 15 * 60 });

  router.get(
    '/',
    validate({ params: organizationParams, query: listQuery }),
    canRead,
    async (req, res) => {
      const { params, query } = req.valid;
      const rows = await connectionService.list({ auth: req.auth, ...params, ...query });
      res.json(toPage(rows, query.limit, toResponse));
    },
  );
  router.post(
    '/',
    validate({ params: organizationParams, body: createConnectionBody }),
    requirePermission(PERMISSIONS.SSO_CONNECTIONS_CREATE),
    async (req, res) => {
      const { params, body } = req.valid;
      const created = await connectionService.create({ auth: req.auth, ...params, input: body });
      res.status(201).json(toResponse(created));
    },
  );
  router.get('/:connectionId', connection, canRead, async (req, res) => {
    res.json(toResponse(await connectionService.get({ auth: req.auth, ...req.valid.params })));
  });
  router.patch(
    '/:connectionId',
    validate({ params: connectionParams, body: updateConnectionBody }),
    canManage,
    async (req, res) => {
      const { params, body } = req.valid;
      const input = { auth: req.auth, ...params, changes: body };
      res.json(toResponse(await connectionService.update(input)));
    },
  );
  router.delete('/:connectionId', connection, canManage, async (req, res) => {
    await connectionService.remove({ auth: req.auth, ...req.valid.params });
    res.status(204).end();
  });
  router.post('/:connectionId/test', connection, canManage, checkLimit, async (req, res) => {
    res.json(await connectionService.test({ auth: req.auth, ...req.valid.params }));
  });
  router.post('/:connectionId/activate', connection, canManage, checkLimit, async (req, res) => {
    const input = { auth: req.auth, ...req.valid.params };
    res.json(toResponse(await connectionService.activate(input)));
  });
  router.post('/:connectionId/disable', connection, canManage, async (req, res) => {
    const input = { auth: req.auth, ...req.valid.params };
    res.json(toResponse(await connectionService.disable(input)));
  });
  router.get('/:connectionId/metadata', connection, canRead, async (req, res) => {
    const xml = await connectionService.getMetadata({ auth: req.auth, ...req.valid.params });
    res.type(SAML_METADATA_TYPE).send(xml);
  });
  return router;
}

/** Whether single sign-on is required. Mounted at `/sso-policy` of an organization. */
export function createSsoPolicyRouter({ policyService, requirePermission }) {
  const router = Router({ mergeParams: true });
  router.get(
    '/',
    validate({ params: organizationParams }),
    requirePermission(PERMISSIONS.SSO_CONNECTIONS_READ),
    async (req, res) => {
      res.json(await policyService.get({ auth: req.auth, ...req.valid.params }));
    },
  );
  router.patch(
    '/',
    validate({ params: organizationParams, body: updateSsoPolicyBody }),
    requirePermission(PERMISSIONS.SSO_POLICY_UPDATE),
    async (req, res) => {
      const { params, body: changes } = req.valid;
      res.json(await policyService.update({ auth: req.auth, ...params, changes }));
    },
  );
  return router;
}
