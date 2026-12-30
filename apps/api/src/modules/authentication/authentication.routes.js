import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { changePasswordBody, loginBody, refreshBody } from './authentication.schemas.js';
import { getLoginLimits, getRefreshLimits } from './credential-limits.js';

/** Public: mount before the authentication middleware. */
export function createLoginRouter({ controller, rateLimit }) {
  const limits = getLoginLimits({
    name: 'login',
    perSource: 60,
    accountOf: (req) => req.valid.body.email,
  });

  // The dashboard refreshes at every full page load, and an office shares one address.
  const refreshLimits = getRefreshLimits({ name: 'refresh', perSource: 1000 });

  const router = Router();
  router.post('/login', validate({ body: loginBody }), limits.map(rateLimit), controller.login);
  router.post(
    '/refresh',
    validate({ body: refreshBody }),
    refreshLimits.map(rateLimit),
    controller.refresh,
  );
  return router;
}

/** Mount after the authentication middleware. */
export function createPasswordRouter({ passwordChangeService, rateLimit }) {
  // The same limits as for signing in, so that this is no way around them.
  const limits = getLoginLimits({
    name: 'change-password',
    perSource: 60,
    accountOf: (req) => req.auth.userId,
  });
  const router = Router();
  router.post(
    '/password',
    validate({ body: changePasswordBody }),
    limits.map(rateLimit),
    async (req, res) => {
      await passwordChangeService.change({ auth: req.auth, ...req.valid.body });
      res.status(204).end();
    },
  );
  return router;
}
