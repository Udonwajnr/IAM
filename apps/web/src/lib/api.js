import { HEALTH_PATHS, HEALTH_STATUS } from '@identityhub/shared';

export const API_URL = process.env.NEXT_PUBLIC_API_URL;

/** Resolves to whether the API answers its liveness check. Never rejects. */
export async function isApiReachable({ signal } = {}) {
  try {
    const response = await fetch(`${API_URL}${HEALTH_PATHS.LIVE}`, { signal });
    if (!response.ok) return false;
    const body = await response.json();
    return body.status === HEALTH_STATUS.OK;
  } catch {
    return false;
  }
}

/** A request that the API refused, or that did not reach it (`code` is null). */
export class ApiError extends Error {
  constructor({ code = null, message, requestId, details = [] } = {}) {
    super(message ?? 'The API could not be reached.');
    this.name = 'ApiError';
    this.code = code;
    this.requestId = requestId;
    /** Problems of single fields, as `{ path, message }`. */
    this.details = details;
  }
}

async function callInteraction(path, options) {
  let response;
  let body;
  try {
    response = await fetch(`${API_URL}/oauth/interactions/${path}`, {
      // The cookies of the API say which browser this is, and who is signed in.
      credentials: 'include',
      cache: 'no-store',
      ...options,
    });
    body = await response.json();
  } catch (err) {
    if (options?.signal?.aborted) throw err;
    throw new ApiError();
  }
  if (!response.ok) throw new ApiError(body.error);
  return body;
}

/** The current step of an authorization request. */
export const getInteraction = (id, { signal } = {}) =>
  callInteraction(encodeURIComponent(id), { signal });

/** Takes a step, such as `sign-in` or `approve`. Returns what comes next. */
export const continueInteraction = (id, action, body = {}) =>
  callInteraction(`${encodeURIComponent(id)}/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const BASE = `${API_URL}/api/v1`;

/** Leaves out filters that are not set. */
function toQuery(query = {}) {
  const set = Object.entries(query).filter(([, value]) => value != null && value !== '');
  return set.length > 0 ? `?${new URLSearchParams(set)}` : '';
}

/**
 * Sends one request to the management API and returns the body, or null when
 * there is none. Throws an `ApiError` for every other outcome, except when the
 * caller aborted it. `lib/session.js` adds the access token.
 */
export async function send(
  method,
  path,
  { token, body, query, signal, as = 'json', keepalive } = {},
) {
  let response;
  let result = null;
  try {
    response = await fetch(`${BASE}${path}${toQuery(query)}`, {
      method,
      signal,
      keepalive,
      cache: 'no-store',
      // For the refresh token, which only `/auth` reads.
      credentials: path.startsWith('/auth/') ? 'include' : 'omit',
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.ok && as === 'blob') return await response.blob();
    if (response.status !== 204) result = await response.json();
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError();
  }
  if (!response.ok) throw new ApiError(result.error);
  return result;
}

/** What the provider publishes about itself. */
export async function getProviderMetadata({ signal } = {}) {
  let response;
  try {
    response = await fetch(`${API_URL}/.well-known/openid-configuration`, { signal });
    if (response.ok) return await response.json();
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  throw new ApiError();
}
