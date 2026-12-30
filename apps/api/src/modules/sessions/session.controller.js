import { toPage } from '../../lib/pagination.js';
import { toSessionResponse } from './session.schemas.js';

/**
 * Lets people manage their own sessions. Used for both kinds.
 *
 * @param getCaller Returns `{ owner, sessionId, request }` of the verified caller.
 * @param onCurrentEnded Called when the caller ends the session they are using.
 */
export function createSessionController({ sessionService, getCaller, onCurrentEnded = () => {} }) {
  return {
    async list(req, res) {
      const { owner, sessionId } = getCaller(req);
      const { query } = req.valid;
      const sessions = await sessionService.list({ owner, ...query });
      res.json(toPage(sessions, query.limit, toSessionResponse(sessionId)));
    },

    async logout(req, res) {
      const { owner, sessionId, request } = getCaller(req);
      await sessionService.revoke({ owner, sessionId, reason: 'SIGNED_OUT', request });
      onCurrentEnded(res);
      res.status(204).end();
    },

    async revoke(req, res) {
      const { owner, sessionId: currentSessionId, request } = getCaller(req);
      const sessionId = req.valid.params.sessionId.toLowerCase();
      await sessionService.revoke({ owner, sessionId, reason: 'REVOKED_BY_OWNER', request });
      if (sessionId === currentSessionId) onCurrentEnded(res);
      res.status(204).end();
    },

    async revokeAll(req, res) {
      const { owner, request } = getCaller(req);
      const revokedSessions = await sessionService.revokeAll({ owner, request });
      onCurrentEnded(res);
      res.json({ revokedSessions });
    },
  };
}
