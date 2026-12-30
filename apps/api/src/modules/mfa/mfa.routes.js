import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import {
  confirmEnrollmentBody,
  factorParams,
  stepUpBody,
  toEnrollmentResponse,
  toFactorsResponse,
  toStepUpResponse,
} from './mfa.schemas.js';

/**
 * The caller's own second factor, for either kind of account. Mount after the
 * middleware that identifies them.
 *
 * @param getCaller Returns `{ owner, sessionId, request }` of the verified caller.
 */
export function createMfaRouter({ management, stepUp, getCaller, name, rateLimit }) {
  const router = Router({ mergeParams: true });
  // On top of the limits of the challenge and the factor in PostgreSQL.
  const limit = rateLimit({
    name,
    limit: 30,
    windowSeconds: 15 * 60,
    keyOf: (req) => Object.values(getCaller(req).owner).join(':'),
    refuseOnFailure: true,
  });

  router.post('/step-up', limit, async (req, res) => {
    res.status(201).json(toStepUpResponse(await stepUp.begin(getCaller(req))));
  });
  router.post('/step-up/verify', validate({ body: stepUpBody }), limit, async (req, res) => {
    const { challengeToken, ...code } = req.valid.body;
    res.json(await stepUp.verify({ ...getCaller(req), challengeToken, code }));
  });

  router.get('/factors', async (req, res) => {
    res.json(toFactorsResponse(await management.list(getCaller(req))));
  });
  router.delete(
    '/factors/:factorId',
    validate({ params: factorParams }),
    limit,
    async (req, res) => {
      const factorId = req.valid.params.factorId.toLowerCase();
      await management.disable({ ...getCaller(req), factorId });
      res.status(204).end();
    },
  );
  router.post('/enroll/totp', limit, async (req, res) => {
    res.status(201).json(toEnrollmentResponse(await management.startEnrollment(getCaller(req))));
  });
  router.post(
    '/enroll/totp/verify',
    validate({ body: confirmEnrollmentBody }),
    limit,
    async (req, res) => {
      const { totpCode } = req.valid.body;
      const { recoveryCodes } = await management.confirmEnrollment({
        ...getCaller(req),
        totpCode,
      });
      res.json({ recoveryCodes });
    },
  );
  router.post('/recovery-codes/regenerate', limit, async (req, res) => {
    res.json(await management.regenerateRecoveryCodes(getCaller(req)));
  });
  router.post('/disable', limit, async (req, res) => {
    await management.disable(getCaller(req));
    res.status(204).end();
  });
  return router;
}
