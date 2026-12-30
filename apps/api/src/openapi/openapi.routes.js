import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';

/** Serves the API description at /openapi.json, and a page to browse it at /docs. */
export function createOpenApiRouter({ document }) {
  const router = Router();
  router.get('/openapi.json', (_req, res) => {
    res.json(document);
  });
  router.use('/docs', swaggerUi.serve, swaggerUi.setup(document));
  return router;
}
