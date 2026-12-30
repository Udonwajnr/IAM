import { Router } from 'express';
import { toPage } from '../../lib/pagination.js';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { listQuery, organizationParams } from '../organizations/organization.schemas.js';
import {
  createDomainBody,
  domainParams,
  toDomainResponse,
  updateDomainBody,
} from './domain.schemas.js';

/** For members managing email domains. Mounted at those of an organization. */
export function createDomainRouter({ domainService, requirePermission, rateLimit }) {
  const router = Router({ mergeParams: true });
  const domain = validate({ params: domainParams });
  const canRead = requirePermission(PERMISSIONS.DOMAINS_READ);
  const canManage = requirePermission(PERMISSIONS.DOMAINS_MANAGE);

  router.get(
    '/',
    validate({ params: organizationParams, query: listQuery }),
    canRead,
    async (req, res) => {
      const { params, query } = req.valid;
      const rows = await domainService.list({ auth: req.auth, ...params, ...query });
      res.json(toPage(rows, query.limit, toDomainResponse));
    },
  );
  router.post(
    '/',
    validate({ params: organizationParams, body: createDomainBody }),
    canManage,
    async (req, res) => {
      const { params, body } = req.valid;
      const created = await domainService.create({ auth: req.auth, ...params, ...body });
      res.status(201).json(toDomainResponse(created));
    },
  );
  router.get('/:domainId', domain, canRead, async (req, res) => {
    const found = await domainService.get({ auth: req.auth, ...req.valid.params });
    res.json(toDomainResponse(found));
  });
  router.patch(
    '/:domainId',
    validate({ params: domainParams, body: updateDomainBody }),
    canManage,
    async (req, res) => {
      const { params, body } = req.valid;
      const updated = await domainService.updateRoute({ auth: req.auth, ...params, ...body });
      res.json(toDomainResponse(updated));
    },
  );
  router.post(
    '/:domainId/verify',
    domain,
    canManage,
    rateLimit({ name: 'domain-verify', limit: 30, windowSeconds: 15 * 60 }),
    async (req, res) => {
      const verified = await domainService.verify({ auth: req.auth, ...req.valid.params });
      res.json(toDomainResponse(verified));
    },
  );
  router.delete('/:domainId', domain, canManage, async (req, res) => {
    await domainService.remove({ auth: req.auth, ...req.valid.params });
    res.status(204).end();
  });
  return router;
}
