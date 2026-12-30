import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { organizationParams } from '../organizations/organization.schemas.js';

const seconds = z.number().int();
const lifetime = z.strictObject({
  idleSeconds: seconds.describe('Ends earlier when it is not refreshed for this long.'),
  absoluteSeconds: seconds.describe('Ends then in any case.'),
});

export const authenticationSettingsResponse = z
  .strictObject({
    password: z.strictObject({ minLength: z.number().int() }),
    tokens: z.strictObject({ accessTokenSeconds: seconds, idTokenSeconds: seconds }),
    sessions: z.strictObject({
      members: lifetime,
      endUsers: lifetime,
      signInPage: lifetime.describe('The sign-in of an end user at IdentityHub itself.'),
    }),
    secondFactor: z.strictObject({
      recoveryCodeCount: z.number().int(),
      stepUpSeconds: seconds.describe('How long a proof counts for sensitive changes.'),
    }),
  })
  .describe('Set by the operator for the whole installation, so they cannot be changed here.');

/** Mounted below an organization. The same values for all of them. */
export function createAuthenticationSettingsRouter({ settings, requirePermission }) {
  const router = Router({ mergeParams: true });
  router.get(
    '/',
    validate({ params: organizationParams }),
    requirePermission(PERMISSIONS.ORGANIZATIONS_READ),
    (_req, res) => {
      res.json(settings);
    },
  );
  return router;
}
