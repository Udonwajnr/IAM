import { invalidRequest, invalidScope, OAuthError, UntrustedRequestError } from './oauth-errors.js';
import { emailInput } from '../../lib/schemas.js';
import { OIDC_SCOPES, OPENID } from '../oidc/oidc-scopes.js';
import { CODE_CHALLENGE } from './pkce.js';
import { isRegisteredRedirectUri } from './redirect-uris.js';
import { parseScope } from './scopes.js';

/** Any text a database can look up. Also keeps odd input out of queries. */
export const CLIENT_ID = /^[\x21-\x7E]{1,64}$/;
/** RFC 6749 allows printable ASCII. Short values cannot protect against CSRF. */
const STATE = /^[\x20-\x7E]{8,1000}$/;
const PROMPTS = ['none', 'login', 'consent'];
/** Stored and returned as it is, so it is limited in the same way as the state. */
const NONCE = /^[\x20-\x7E]{1,500}$/;
const MAX_AGE = /^\d{1,10}$/;
const ACR_VALUES = /^(?=.{1,1000}$)[\x21-\x7E]+( [\x21-\x7E]+)*$/;
/**
 * Known parameters that change the meaning of a request, so ignoring them is
 * not safe. With the error for each (OpenID Connect Core section 3.1.2.6).
 */
const UNSUPPORTED = {
  request: 'request_not_supported',
  request_uri: 'request_uri_not_supported',
  registration: 'registration_not_supported',
  resource: 'invalid_request',
  id_token_hint: 'invalid_request',
};

/** RFC 6749 section 3.1: an empty parameter counts as left out. */
const readOne = (parameters, name) => parameters.get(name) || undefined;
const isRepeated = (parameters, name) => parameters.getAll(name).length > 1;

/**
 * Checks who is asking and where the answer goes. Until both are certain,
 * nothing may be sent to the redirect URI, not even an error.
 */
export async function identifyClient(parameters, { findClient }) {
  const clientId = readOne(parameters, 'client_id');
  const redirectUri = readOne(parameters, 'redirect_uri');
  if (isRepeated(parameters, 'client_id') || !clientId || !CLIENT_ID.test(clientId)) {
    throw new UntrustedRequestError(
      'INVALID_CLIENT_ID',
      'The link does not say which application it is for.',
    );
  }
  const client = await findClient({ clientId });
  if (!client?.isUsable) {
    throw new UntrustedRequestError(
      'UNKNOWN_CLIENT',
      'The application is not registered here, or it was disabled.',
    );
  }
  const isTrusted =
    !isRepeated(parameters, 'redirect_uri') &&
    redirectUri !== undefined &&
    isRegisteredRedirectUri(client, redirectUri);
  if (!isTrusted) {
    throw Object.assign(
      new UntrustedRequestError(
        'INVALID_REDIRECT_URI',
        'The application asked to send you to an address that it has not registered.',
      ),
      { client },
    );
  }
  return { client, redirectUri };
}

/** The state to return with an error. Left out when it cannot be told or is malformed. */
export function readState(parameters) {
  const state = readOne(parameters, 'state');
  return !isRepeated(parameters, 'state') && state && STATE.test(state) ? state : undefined;
}

function parsePrompt(value) {
  if (value === undefined) return [];
  const prompts = value.split(' ');
  if (!prompts.every((prompt) => PROMPTS.includes(prompt))) {
    throw invalidRequest(`prompt must be one of: ${PROMPTS.join(', ')}.`);
  }
  if (prompts.includes('none') && prompts.length > 1) {
    throw invalidRequest('prompt=none cannot be combined with other values.');
  }
  return prompts;
}

/** Seconds since the end user proved who they are, at most. */
function parseMaxAge(value) {
  if (value === undefined) return undefined;
  if (!MAX_AGE.test(value)) throw invalidRequest('max_age must be a number of seconds.');
  return Number(value);
}

/** Unknown values are allowed. Nothing here can meet them, and `acr` says what was. */
function parseAcrValues(value) {
  if (value === undefined) return [];
  if (!ACR_VALUES.test(value)) {
    throw invalidRequest('acr_values must be names separated by single spaces.');
  }
  return value.split(' ');
}

/** Only for OpenID Connect. RFC 6749 wants other requests to ignore what they do not know. */
function parseNonce(value, scopes) {
  if (value === undefined || !scopes.includes(OPENID)) return undefined;
  if (!NONCE.test(value)) {
    throw invalidRequest('nonce must have at most 500 printable characters.');
  }
  return value;
}

/** Only fills in a form, so a value that is not an email address is left out. */
const parseLoginHint = (value) => emailInput.safeParse(value).data;

/** Whether a request is for OpenID Connect, also when it is not valid. */
export const isOpenIdRequest = (parameters) =>
  parameters.getAll('scope').some((scope) => scope.split(' ').includes(OPENID));

/** Validates everything else. Errors from here may go to the redirect URI. */
export function parseAuthorizationRequest(parameters, { client }) {
  for (const name of new Set(parameters.keys())) {
    if (isRepeated(parameters, name)) throw invalidRequest(`${name} must not be repeated.`);
    if (Object.hasOwn(UNSUPPORTED, name)) {
      throw new OAuthError(UNSUPPORTED[name], `${name} is not supported.`);
    }
  }
  const read = (name) => readOne(parameters, name);

  const responseType = read('response_type');
  if (!responseType) throw invalidRequest('response_type is required.');
  if (responseType !== 'code') {
    throw new OAuthError('unsupported_response_type', 'response_type must be code.');
  }
  if (!client.grantTypes.includes('AUTHORIZATION_CODE')) {
    throw new OAuthError('unauthorized_client', 'The client may not use authorization codes.');
  }
  if ((read('response_mode') ?? 'query') !== 'query') {
    throw invalidRequest('response_mode must be query.');
  }
  const state = readState(parameters);
  if (!state) throw invalidRequest('state is required, with 8 to 1000 printable characters.');

  const codeChallenge = read('code_challenge');
  if (!codeChallenge) throw invalidRequest('code_challenge is required.');
  // Left out, the method would mean "plain" (RFC 7636 section 4.3).
  if (read('code_challenge_method') !== 'S256') {
    throw invalidRequest('code_challenge_method must be S256.');
  }
  if (!CODE_CHALLENGE.test(codeChallenge)) throw invalidRequest('code_challenge is not valid.');

  const scope = read('scope');
  const scopes = scope && parseScope(scope);
  if (!scopes) throw invalidScope('scope is required, as names separated by single spaces.');
  if (!scopes.includes(OPENID) && scopes.some((key) => OIDC_SCOPES.includes(key))) {
    throw invalidScope('profile and email need the scope openid.');
  }
  return {
    state,
    codeChallenge,
    scopes,
    prompts: parsePrompt(read('prompt')),
    maxAge: parseMaxAge(read('max_age')),
    acrValues: parseAcrValues(read('acr_values')),
    nonce: parseNonce(read('nonce'), scopes),
    loginHint: parseLoginHint(read('login_hint')),
  };
}
