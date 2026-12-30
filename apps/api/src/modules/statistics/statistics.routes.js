import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { organizationParams } from '../organizations/organization.schemas.js';

export const statisticsQuery = z.strictObject({
  days: z.coerce
    .number()
    .int()
    .min(1)
    .max(90)
    .default(30)
    .describe('How many days `signIns` covers, including today.'),
});

const count = z.number().int();
export const statisticsResponse = z
  .strictObject({
    endUsers: z.strictObject({ total: count, active: count, suspended: count }).nullable(),
    applications: z.strictObject({ total: count, active: count, disabled: count }).nullable(),
    members: z.strictObject({ total: count, active: count, suspended: count }).nullable(),
    activeSessions: count
      .nullable()
      .describe('Sessions of end users, including what OAuth clients received.'),
    unresolvedAlerts: count.nullable(),
    signIns: z
      .array(z.strictObject({ date: z.iso.date(), succeeded: count, failed: count }))
      .nullable()
      .describe('Sign-ins of end users for each day in UTC, from the audit log.'),
  })
  .describe('A number is null when the caller may not view what it counts.');

/** Mounted below an organization. */
export function createStatisticsRouter({ statisticsService, requirePermission }) {
  const router = Router({ mergeParams: true });
  router.get(
    '/',
    validate({ params: organizationParams, query: statisticsQuery }),
    requirePermission(PERMISSIONS.ORGANIZATIONS_READ),
    async (req, res) => {
      const { params, query } = req.valid;
      res.json(await statisticsService.get({ auth: req.auth, ...params, ...query }));
    },
  );
  return router;
}
