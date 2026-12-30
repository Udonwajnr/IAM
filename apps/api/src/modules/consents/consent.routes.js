import { Router } from 'express';
import { toPage } from '../../lib/pagination.js';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { endUserParams } from '../end-users/end-user.schemas.js';
import { listQuery } from '../organizations/organization.schemas.js';
import { consentParams, toConsentResponse } from './consent.schemas.js';

/** For administrators. Mounted at one end user of an organization. */
export function createConsentRouter({ consentService, requirePermission }) {
  const router = Router({ mergeParams: true });
  const canManage = requirePermission(PERMISSIONS.END_USERS_MANAGE_CONSENTS);

  router.get(
    '/',
    validate({ params: endUserParams, query: listQuery }),
    canManage,
    async (req, res) => {
      const { params, query } = req.valid;
      const rows = await consentService.list({ auth: req.auth, ...params, ...query });
      res.json(toPage(rows, query.limit, toConsentResponse));
    },
  );
  router.delete('/:consentId', validate({ params: consentParams }), canManage, async (req, res) => {
    await consentService.revokeForMember({ auth: req.auth, ...req.valid.params });
    res.status(204).end();
  });
  return router;
}

/** For end users themselves. Mount after `createRequireEndUser`. */
export function createOwnConsentRouter({ consentService }) {
  const router = Router();
  router.get('/', async (req, res) => {
    res.json(toConsentResponse(await consentService.getOwn({ endUser: req.endUser })));
  });
  router.delete('/', async (req, res) => {
    await consentService.revokeOwn({ endUser: req.endUser });
    res.status(204).end();
  });
  return router;
}
