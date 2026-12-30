import { createHash } from 'node:crypto';
import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { getLoginLimits } from '../authentication/credential-limits.js';
import { challengeBody, confirmChallengeBody, verifyChallengeBody } from './mfa.schemas.js';

/**
 * The step after the password. Public, because there is no session yet: the
 * challenge says who it is. Mount before the authentication middleware.
 *
 * @param params The schema of the path, for end users.
 * @param extraFields What finishing also takes, for administrative users.
 */
export function createMfaSignInRouter({
  controller,
  name,
  perSource,
  params,
  extraFields = {},
  rateLimit,
}) {
  const limits = getLoginLimits({
    name,
    perSource,
    // On top of the limits of the challenge and the factor in PostgreSQL.
    accountOf: (req) => createHash('sha256').update(req.valid.body.challengeToken).digest('hex'),
  }).map(rateLimit);
  const withExtra = (schema) => schema.safeExtend(extraFields);

  const router = Router({ mergeParams: true });
  router.post(
    '/verify',
    validate({ ...(params && { params }), body: withExtra(verifyChallengeBody) }),
    limits,
    controller.verify,
  );
  router.post(
    '/setup',
    validate({ ...(params && { params }), body: challengeBody }),
    limits,
    controller.startEnrollment,
  );
  router.post(
    '/setup/verify',
    validate({ ...(params && { params }), body: withExtra(confirmChallengeBody) }),
    limits,
    controller.confirmEnrollment,
  );
  return router;
}
