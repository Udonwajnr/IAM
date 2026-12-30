import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import { serializeError } from '../lib/logger.js';

const REQUEST_ID_HEADER = 'X-Request-Id';
const VALID_REQUEST_ID = /^[\w-]{8,64}$/;

function getRequestId(req, res) {
  const incoming = req.headers[REQUEST_ID_HEADER.toLowerCase()];
  // Restricting the format stops callers injecting arbitrary text into logs.
  const isValid = typeof incoming === 'string' && VALID_REQUEST_ID.test(incoming);
  const id = isValid ? incoming : randomUUID();
  res.setHeader(REQUEST_ID_HEADER, id);
  return id;
}

// Accepting an invitation carries its token in the path.
const INVITATION_TOKEN = /(\/invitations\/)[^/]+/i;
/** Names a pending authorization request. */
const INTERACTION = /(\/oauth\/interactions\/)[^/]+/i;
const ORGANIZATION_INVITATION = /\/organizations\/[^/]+\/invitations\//i;

function getLoggedPath(url) {
  const path = url.split('?')[0];
  // Below an organization the same segment is a harmless invitation ID.
  if (ORGANIZATION_INVITATION.test(path)) return path;
  return path.replace(INVITATION_TOKEN, '$1[redacted]').replace(INTERACTION, '$1[redacted]');
}

function getLogLevel(_req, res, err) {
  if (err || res.statusCode >= 500) return 'error';
  if (res.statusCode >= 400) return 'warn';
  return 'info';
}

/** W3C Trace Context: version, trace ID, parent ID and flags. */
const TRACEPARENT = /^00-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/;

/** Lets a trace that a proxy or client began be found in the logs. */
function getTrace(req) {
  const traceId = TRACEPARENT.exec(req.headers.traceparent ?? '')?.[1];
  return traceId && !/^0+$/.test(traceId) ? { traceId } : {};
}

export function createRequestLogger({ logger }) {
  return pinoHttp({
    logger,
    genReqId: getRequestId,
    customLogLevel: getLogLevel,
    customProps: getTrace,
    // An allowlist: headers, bodies and query strings can carry credentials,
    // session cookies and authorization codes, so none of them are logged.
    serializers: {
      err: serializeError,
      req: (req) => ({ id: req.id, method: req.method, path: getLoggedPath(req.url) }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  });
}
