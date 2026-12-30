import { timingSafeEqual } from 'node:crypto';
import { hashToken } from '../../lib/tokens.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { CLIENT_ID } from './authorization-request.js';
import { invalidRequest, OAuthError } from './oauth-errors.js';

const USE_INTERVAL_MS = 5 * 60 * 1000;
const BASIC = /^Basic +([A-Za-z0-9+/]+=*)$/i;

/** RFC 6749 section 2.3.1: both parts are form-encoded before base64. */
const decodeFormValue = (value) => decodeURIComponent(value.replaceAll('+', ' '));

/** The ID and secret in the Authorization header, or null when they cannot be read. */
function readBasicCredentials(header) {
  const encoded = BASIC.exec(header)?.[1];
  if (!encoded) return null;
  const text = Buffer.from(encoded, 'base64').toString();
  const colon = text.indexOf(':');
  if (colon < 1) return null;
  try {
    return [text.slice(0, colon), text.slice(colon + 1)].map(decodeFormValue);
  } catch {
    return null;
  }
}

/**
 * What a request to the token endpoint says about its client. The method tells
 * how it did so, and must be the one that the client registered.
 */
function readClientClaim({ header, body }) {
  if (header !== undefined) {
    if (body.client_secret !== undefined) {
      throw invalidRequest('Use only one way to authenticate the client.');
    }
    const [clientId, secret] = readBasicCredentials(header) ?? [];
    if (body.client_id !== undefined && body.client_id !== clientId) {
      throw invalidRequest('The client_id differs from the one in the Authorization header.');
    }
    return { method: 'CLIENT_SECRET_BASIC', clientId, secret };
  }
  const { client_id: clientId, client_secret: secret } = body;
  return { method: secret === undefined ? 'NONE' : 'CLIENT_SECRET_POST', clientId, secret };
}

const matches = (hash, expected) =>
  expected !== null && timingSafeEqual(Buffer.from(hash), Buffer.from(expected));

/** Accepts the previous secret as well until it expires, so that rotation needs no downtime. */
function isSecretValid(client, secret) {
  const hash = hashToken(secret);
  const isCurrent = matches(hash, client.clientSecretHash);
  const isPrevious = matches(hash, client.previousClientSecretHash);
  return isCurrent || (isPrevious && client.previousClientSecretExpiresAt > new Date());
}

function findProblem(client, { method, secret }) {
  if (!client.isUsable) return 'CLIENT_INACTIVE';
  if (method !== client.tokenEndpointAuthMethod) return 'WRONG_METHOD';
  if (method !== 'NONE' && !isSecretValid(client, secret)) return 'WRONG_SECRET';
  return null;
}

/** One answer for every reason. RFC 6749 wants a 401 when the header was used. */
const invalidClient = (isHeader) =>
  new OAuthError('invalid_client', 'The client is unknown, or its authentication failed.', {
    ...(isHeader && {
      statusCode: 401,
      headers: { 'WWW-Authenticate': 'Basic realm="IdentityHub"' },
    }),
  });

/**
 * Identifies the client that calls the token, revocation or introspection
 * endpoint. A confidential client proves who it is with its secret. A public
 * one only names itself, so what it presents must prove the rest.
 */
export function createClientAuthentication({ store }) {
  /** Not on every request, because that would write to one row all the time. */
  async function recordSecretUse({ id: applicationId, organizationId, clientSecretLastUsedAt }) {
    const now = new Date();
    const before = new Date(now.getTime() - USE_INTERVAL_MS);
    if (clientSecretLastUsedAt > before) return;
    await store.applications.recordSecretUse({ organizationId, applicationId, now, before });
  }

  return async ({ header, body, request }) => {
    const claim = readClientClaim({ header, body });
    if (!claim.clientId && header === undefined) throw invalidRequest('client_id is required.');

    const client =
      claim.clientId && CLIENT_ID.test(claim.clientId)
        ? await store.applications.findClient({ clientId: claim.clientId })
        : null;
    const problem = client && findProblem(client, claim);
    if (problem) {
      await store.auditEvents.record({
        auth: { request },
        organizationId: client.organizationId,
        eventType: AUDIT_EVENTS.OAUTH_CLIENT_AUTHENTICATION_FAILED,
        resourceType: 'application',
        resourceId: client.id,
        metadata: { reason: problem },
      });
    }
    if (!client || problem) throw invalidClient(header !== undefined);
    if (claim.method !== 'NONE') await recordSecretUse(client);
    return client;
  };
}
