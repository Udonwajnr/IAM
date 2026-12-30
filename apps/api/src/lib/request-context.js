const MAX_USER_AGENT_LENGTH = 500;

/** Where a request came from, as recorded with audit events. */
export function getRequestContext(req) {
  return Object.freeze({
    id: req.id,
    ipAddress: req.ip,
    userAgent: req.get('User-Agent')?.slice(0, MAX_USER_AGENT_LENGTH),
  });
}
