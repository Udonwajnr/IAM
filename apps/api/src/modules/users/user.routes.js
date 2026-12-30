import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { updateCurrentUserBody } from './user.schemas.js';

/** `GET /auth/me`. The same account as `/me`, where it can also be changed. */
export function createAuthenticatedUserRouter({ controller }) {
  const router = Router();
  router.get('/me', controller.getCurrent);
  return router;
}

/** The caller's own account, which no path or body can change to someone else's. */
export function createCurrentUserRouter({ controller }) {
  const router = Router();
  router.get('/', controller.getCurrent);
  router.patch('/', validate({ body: updateCurrentUserBody }), controller.updateCurrent);
  return router;
}
