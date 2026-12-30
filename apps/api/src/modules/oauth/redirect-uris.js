const MAX_LENGTH = 2000;
const LOOPBACK_ADDRESSES = ['127.0.0.1', '[::1]'];
/** A reversed domain name, such as com.example.app (RFC 8252 section 7.1). */
const PRIVATE_USE_SCHEME = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+:$/;
const RESPONSE_PARAMETERS = ['code', 'state', 'iss', 'error', 'error_description'];

const isLoopbackAddress = (url) =>
  url.protocol === 'http:' && LOOPBACK_ADDRESSES.includes(url.hostname);

/**
 * What is wrong with a redirect URI that someone wants to register, or null.
 *
 * - All clients: `https`.
 * - Web and browser applications: also `http` on the developer's own computer.
 * - Native applications: also a loopback address, and a private-use scheme.
 */
export function findRedirectUriProblem(value, applicationType) {
  if (value.length > MAX_LENGTH || !URL.canParse(value)) return 'Must be an absolute URI';
  const url = new URL(value);
  // What is compared later is the text, so there must be only one way to write it.
  if (url.href !== value && url.href !== `${value}/`) {
    return `Must be written in its normal form: ${url.href}`;
  }
  if (value.includes('#')) return 'Must not have a fragment';
  if (value.includes('*')) return 'Must not have a wildcard';
  if (url.username || url.password) return 'Must not have a user name or password';
  if (RESPONSE_PARAMETERS.some((name) => url.searchParams.has(name))) {
    return `Must not have any of these parameters: ${RESPONSE_PARAMETERS.join(', ')}`;
  }
  if (url.protocol === 'https:') return null;

  if (applicationType === 'NATIVE') {
    if (isLoopbackAddress(url) || PRIVATE_USE_SCHEME.test(url.protocol)) return null;
    return 'Must use https, http://127.0.0.1, http://[::1] or a scheme such as com.example.app';
  }
  if (isLoopbackAddress(url) || (url.protocol === 'http:' && url.hostname === 'localhost')) {
    return null;
  }
  return 'Must use https. http is allowed only for localhost, 127.0.0.1 and [::1]';
}

/** RFC 8252 section 7.3: a native application learns its port when it starts. */
function withoutLoopbackPort(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  if (!isLoopbackAddress(url) || url.href !== value) return null;
  url.port = '';
  return url.href;
}

/**
 * Whether a client registered this redirect URI, by comparing the whole text.
 * The port of a native application on a loopback address is the only exception.
 */
export function isRegisteredRedirectUri({ applicationType, redirectUris }, value) {
  if (redirectUris.includes(value)) return true;
  if (applicationType !== 'NATIVE') return false;
  const requested = withoutLoopbackPort(value);
  return requested !== null && redirectUris.some((uri) => withoutLoopbackPort(uri) === requested);
}

/**
 * Whether only the real client can receive this redirect. Any application on a
 * device can claim a private-use scheme or a local port, so for those the end
 * user must confirm every time (RFC 8252 section 8.6).
 */
export const isExclusiveRedirectUri = ({ applicationType }, value) =>
  applicationType !== 'NATIVE' || value.startsWith('https://');

/** Adds response parameters, and leaves the registered text as it is. */
export function addParameters(uri, parameters) {
  const added = new URLSearchParams(
    Object.entries(parameters).filter(([, value]) => value !== undefined),
  );
  return `${uri}${uri.includes('?') ? '&' : '?'}${added}`;
}
