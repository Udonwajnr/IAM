import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { listSessionsQuery, sessionParams } from './session.schemas.js';

/** The caller's own sessions. Mount after the middleware that identifies them. */
export function createSessionRouter({ controller }) {
  const router = Router();
  router.post('/logout', controller.logout);
  router.get('/sessions', validate({ query: listSessionsQuery }), controller.list);
  router.post('/sessions/revoke-all', controller.revokeAll);
  router.delete('/sessions/:sessionId', validate({ params: sessionParams }), controller.revoke);
  return router;
}
