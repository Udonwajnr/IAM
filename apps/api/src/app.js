import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { errorHandler } from './middleware/error-handler.js';
import { notFound } from './middleware/not-found.js';
import { createRequestMetrics, createRouteLookup } from './middleware/request-metrics.js';
import { createRequestLogger } from './middleware/request-logger.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { createHealthService } from './modules/health/health.service.js';
import { SSO_PATH } from './modules/sso/service-provider.js';
import { createOpenApiDocument } from './openapi/document.js';
import { createOpenApiRouter } from './openapi/openapi.routes.js';

const JSON_BODY_LIMIT = '100kb';

/**
 * Builds the Express application without opening ports or connections, so tests
 * can run it with substitute dependencies.
 *
 * @param api, oauth, wellKnown, sso The routers for /api/v1, /oauth, /.well-known
 *   and /sso, from `createApi`.
 * @param metrics Measures requests, from `createMetrics`. Optional.
 * @param trustProxyHops How many proxies in front of the API set
 *   X-Forwarded-For. Rate limits and audit events depend on the address.
 */
export function createApp({
  trustProxyHops = 0,
  corsOrigins,
  logger,
  readinessChecks,
  api,
  oauth,
  wellKnown,
  sso,
  metrics,
}) {
  const app = express();
  app.set('trust proxy', trustProxyHops);
  const description = createOpenApiDocument();

  if (metrics) {
    const findRoute = createRouteLookup(Object.keys(description.paths));
    app.use(createRequestMetrics({ metrics, findRoute }));
  }
  app.use(createRequestLogger({ logger }));
  app.use(helmet());
  app.use('/oauth', oauth);
  app.use('/.well-known', wellKnown);
  app.use(SSO_PATH, sso);
  // Credentials, so that the dashboard can use the refresh token cookie.
  app.use(cors({ origin: corsOrigins, credentials: true }));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  const healthService = createHealthService({ checks: readinessChecks, logger });
  app.use(createHealthRouter({ healthService }));

  app.use('/api', createOpenApiRouter({ document: description }));
  app.use('/api/v1', api);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
