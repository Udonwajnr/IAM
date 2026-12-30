import { Router } from 'express';
import { toPage } from '../../lib/pagination.js';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { organizationParams } from '../organizations/organization.schemas.js';
import { alertParams, listAlertsQuery, toAlertResponse } from './alert.schemas.js';

/** Mounted below an organization. */
export function createAlertRouter({ alertService, requirePermission }) {
  const router = Router({ mergeParams: true });
  const alert = validate({ params: alertParams });
  const canRead = requirePermission(PERMISSIONS.SECURITY_ALERTS_READ);
  const canManage = requirePermission(PERMISSIONS.SECURITY_ALERTS_MANAGE);

  router.get(
    '/',
    validate({ params: organizationParams, query: listAlertsQuery }),
    canRead,
    async (req, res) => {
      const { params, query } = req.valid;
      const alerts = await alertService.list({ auth: req.auth, ...params, ...query });
      res.json(toPage(alerts, query.limit, toAlertResponse));
    },
  );
  router.get('/:alertId', alert, canRead, async (req, res) => {
    res.json(toAlertResponse(await alertService.get({ auth: req.auth, ...req.valid.params })));
  });
  for (const action of ['acknowledge', 'resolve']) {
    router.post(`/:alertId/${action}`, alert, canManage, async (req, res) => {
      const input = { auth: req.auth, ...req.valid.params };
      res.json(toAlertResponse(await alertService[action](input)));
    });
  }
  return router;
}
