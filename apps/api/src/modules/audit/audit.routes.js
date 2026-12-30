import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { organizationParams } from '../organizations/organization.schemas.js';
import { createExport } from './audit-export.js';
import {
  auditEventParams,
  exportAuditEventsQuery,
  listAuditEventsQuery,
  toAuditEventPage,
  toAuditEventResponse,
} from './audit.schemas.js';

/** Mounted below an organization. There is deliberately no way to write. */
export function createAuditRouter({ auditService, requirePermission, rateLimit }) {
  const router = Router({ mergeParams: true });
  const canRead = requirePermission(PERMISSIONS.AUDIT_LOGS_READ);

  router.get(
    '/',
    validate({ params: organizationParams, query: listAuditEventsQuery }),
    canRead,
    async (req, res) => {
      const { params, query } = req.valid;
      const page = await auditService.list({ auth: req.auth, ...params, ...query });
      res.json(toAuditEventPage(page, query.limit));
    },
  );

  // Before the route with an ID, which would match it as well.
  router.get(
    '/export',
    validate({ params: organizationParams, query: exportAuditEventsQuery }),
    requirePermission(PERMISSIONS.AUDIT_LOGS_EXPORT),
    rateLimit({ name: 'audit-export', limit: 10, windowSeconds: 600 }),
    async (req, res) => {
      const { params, query } = req.valid;
      const batches = await auditService.export({ auth: req.auth, ...params, ...query });
      const { contentType, lines } = createExport({ batches, format: query.format });
      res.set({
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="audit-log.${query.format}"`,
      });
      try {
        // Reads no faster than the client does.
        await pipeline(Readable.from(lines()), res);
      } catch (err) {
        // A client that went away is no fault. Otherwise the connection is
        // already broken off, so that nobody takes half a file for a whole one.
        if (err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
          req.log.error({ err }, 'Audit export was broken off');
        }
      }
    },
  );

  router.get('/:eventId', validate({ params: auditEventParams }), canRead, async (req, res) => {
    const { event, names } = await auditService.get({ auth: req.auth, ...req.valid.params });
    res.json(toAuditEventResponse(names)(event));
  });

  return router;
}
