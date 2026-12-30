import { toAuditEventResponse } from './audit.schemas.js';

const COLUMNS = {
  time: (event) => event.createdAt.toISOString(),
  action: (event) => event.action,
  category: (event) => event.category,
  outcome: (event) => event.outcome,
  severity: (event) => event.severity,
  actor_type: (event) => event.actor.type,
  actor_id: (event) => event.actor.id,
  actor_name: (event) => event.actor.name,
  actor_email: (event) => event.actor.email,
  resource_type: (event) => event.resource?.type,
  resource_id: (event) => event.resource?.id,
  application_id: (event) => event.application?.id,
  application_name: (event) => event.application?.name,
  ip_address: (event) => event.ipAddress,
  user_agent: (event) => event.userAgent,
  session_id: (event) => event.sessionId,
  request_id: (event) => event.requestId,
  event_id: (event) => event.id,
  metadata: (event) => JSON.stringify(event.metadata),
};

/**
 * Spreadsheets run a cell that starts like a formula, and anyone can choose
 * their user agent or name. An apostrophe makes it text.
 */
function toCell(value) {
  const text = String(value ?? '');
  const safe = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
const toLine = (values) => `${values.map(toCell).join(',')}\r\n`;

const FORMATS = {
  csv: {
    contentType: 'text/csv; charset=utf-8',
    header: toLine(Object.keys(COLUMNS)),
    toRow: (event) => toLine(Object.values(COLUMNS).map((read) => read(event))),
  },
  ndjson: {
    contentType: 'application/x-ndjson',
    header: '',
    toRow: (event) => `${JSON.stringify(event)}\n`,
  },
};

/** How to send batches of events as a file: its type, and its text piece by piece. */
export function createExport({ batches, format }) {
  const { contentType, header, toRow } = FORMATS[format];
  return {
    contentType,
    async *lines() {
      yield header;
      for await (const { events, names } of batches) {
        yield events.map(toAuditEventResponse(names)).map(toRow).join('');
      }
    },
  };
}
