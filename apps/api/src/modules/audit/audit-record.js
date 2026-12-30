import { ACTOR_TYPES, AUDIT_CATALOG } from './audit-catalog.js';

const REDACTED = '[redacted]';
const MAX_TEXT = 2000;

/** Names of fields whose text is never recorded, such as `newPassword`. */
const SENSITIVE_NAME =
  /(password|passphrase|secret|token|assertion|samlresponse|verifier|cookie|privatekey|credential|otp|totpcode|recoverycode|authorizationcode)s?$/i;

/** Values that are secrets wherever they turn up. */
const SENSITIVE_VALUE = new RegExp(
  [
    // Tokens, client secrets and codes of IdentityHub. See their prefixes.
    'ihub_[a-z]+_[\\w-]{16,}',
    // JSON Web Tokens.
    'eyJ[\\w-]{5,}\\.[\\w-]{5,}\\.[\\w-]*',
    '-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*',
  ].join('|'),
  'g',
);

function clean(value, name = '') {
  if (typeof value === 'string') {
    if (SENSITIVE_NAME.test(name)) return REDACTED;
    const text = value.replace(SENSITIVE_VALUE, REDACTED);
    return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
  }
  if (Array.isArray(value)) return value.map((item) => clean(item, name));
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        // The values below a sensitive name are sensitive too, such as
        // `{ clientSecret: { before, after } }`.
        clean(item, SENSITIVE_NAME.test(name) ? name : key),
      ]),
    );
  }
  return value;
}

/**
 * The second line of defense. Callers must not pass secrets in the first place:
 * this only recognizes those with a telling name or shape.
 */
export const redactMetadata = (metadata) => clean(metadata);

/** The ID of an actor of this type, from what the event is about. */
const ACTOR_IDS = {
  [ACTOR_TYPES.USER]: ({ auth }) => auth.userId,
  [ACTOR_TYPES.END_USER]: ({ resourceType, resourceId, metadata }) =>
    metadata.endUserId ?? (resourceType === 'end_user' ? resourceId : undefined),
  [ACTOR_TYPES.API_CLIENT]: (_event, { applicationId }) => applicationId,
};

/**
 * Who acted. A verified administrative user always counts. For others the
 * catalog says who does this kind of thing, unless the caller knows better.
 * Without an ID to prove it, nobody is named.
 */
function resolveActor(event, links) {
  const { auth } = event;
  if (auth.userId) return { actorType: ACTOR_TYPES.USER, actorId: auth.userId };
  // Without a request it was the command line, or IdentityHub itself.
  if (!auth.request.id) return { actorType: ACTOR_TYPES.SYSTEM };
  const actorType = auth.actorType ?? AUDIT_CATALOG[event.eventType].actor;
  if (actorType === ACTOR_TYPES.SYSTEM) return { actorType };
  const actorId = ACTOR_IDS[actorType]?.(event, links);
  return actorId ? { actorType, actorId } : { actorType: ACTOR_TYPES.ANONYMOUS };
}

const SESSION_TYPES = ['session', 'end_user_session'];

/**
 * Turns what a service reports into the row that is stored. Throws for an event
 * that the catalog does not know, which rolls back the operation it describes.
 */
export function toAuditRecord({
  auth,
  organizationId,
  eventType,
  resourceType,
  resourceId,
  outcome,
  metadata = {},
}) {
  const entry = Object.hasOwn(AUDIT_CATALOG, eventType) ? AUDIT_CATALOG[eventType] : null;
  if (!entry) throw new TypeError(`Audit event is not in the catalog: ${eventType}`);
  const event = { auth, eventType, resourceType, resourceId, metadata };
  const applicationId =
    metadata.applicationId ?? (resourceType === 'application' ? resourceId : undefined);
  const { id: requestId, ipAddress, userAgent } = auth.request;

  return {
    organizationId,
    ...resolveActor(event, { applicationId }),
    // A foreign key, so that the administrator behind an event can always be found.
    actorUserId: auth.userId,
    eventType,
    category: entry.category,
    outcome: outcome ?? entry.outcome,
    severity: entry.severity,
    resourceType,
    resourceId,
    applicationId,
    sessionId:
      auth.sessionId ??
      metadata.sessionId ??
      (SESSION_TYPES.includes(resourceType) ? resourceId : undefined),
    requestId,
    ipAddress,
    userAgent,
    metadata: redactMetadata({ ...metadata, requestId }),
  };
}
