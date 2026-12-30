import { z } from 'zod';
import {
  approveBody,
  interactionParams,
  interactionResponse,
  introspectionResponse,
  mfaBody,
  mfaSetupBody,
  jwksResponse,
  oauthErrorResponse,
  oauthTokenResponse,
  signInBody,
  ssoBody,
  tokenBody,
  tokenParameterBody,
} from '../modules/oauth/oauth.schemas.js';
import {
  configurationResponse,
  idTokenClaims,
  userInfoResponse,
} from '../modules/oidc/oidc.schemas.js';
import { enrollmentResponse } from '../modules/mfa/mfa.schemas.js';

export const OAUTH_GUIDE = [
  'For applications that let IdentityHub sign in their end users, and for the APIs they call. Implements the authorization code grant with PKCE (RFC 6749, RFC 7636) and follows RFC 9700. Errors have the format of RFC 6749: `{ "error", "error_description" }`.',
  '1. Send the browser to `GET /oauth/authorize`.\n2. The end user signs in and gives consent at IdentityHub.\n3. The browser returns to your redirect URI with `code`, `state` and `iss`.\n4. Exchange the code at `POST /oauth/token` within 60 seconds.',
  'Not supported: the implicit, hybrid and password grants, and client credentials.',
].join('\n\n');

export const OIDC_GUIDE = [
  'For applications that need to know who signed in. OpenID Connect is part of **OAuth 2.0** here: ask for the scope `openid` in the same authorization request, and the token response also has an `id_token`. An application must switch it on first, with `oidcScopes`.',
  '- `openid`: the ID token, and `sub`.\n- `profile`: name, username, picture and similar.\n- `email`: the address, and whether it is verified.',
  'Validate the ID token before you use it, with a maintained library: the signature with a key from `jwks_uri` and the algorithm `RS256`, then `iss`, `aud`, `exp`, `iat` and your `nonce`, and `auth_time` when you sent `max_age`. Reading its content is not validation. Never send it to an API as a credential. Its claims are described by the schema `IdTokenClaims`.',
].join('\n\n');

export const SIGN_IN_PAGE_GUIDE =
  'Used by the sign-in and consent page of IdentityHub, and by nothing else: requests are accepted only from its origin and only from the browser that started the authorization request. Errors have the format of the rest of the API.';

export const SSO_GUIDE = [
  'Lets the end users of an organization sign in with the identity provider of their company, over OpenID Connect or SAML 2.0. Applications notice nothing: they use **OAuth 2.0** and **OpenID Connect** as before, and receive only tokens of IdentityHub.',
  '1. Add a connection, and register its addresses at the provider.\n2. Enter what the provider gives you, then test and activate it.\n3. Make it the default, or verify a domain and let it lead there.\n4. Require single sign-on when everyone is ready.',
  'People are recognized by the permanent identifier that the provider gives them, never by their email address. Those without an account are refused, unless the connection creates end users. SAML sign-ins must begin here: responses that nobody asked for are refused.',
].join('\n\n');

const SSO_TAG = 'Single sign-on';
const TAG = 'OAuth 2.0';
const OIDC_TAG = 'OpenID Connect';
const PAGE_TAG = 'OAuth sign-in page';

const authorizeQuery = z.object({
  response_type: z.literal('code'),
  client_id: z.string(),
  redirect_uri: z.string().describe('Exactly as registered.'),
  scope: z
    .string()
    .describe(
      'Scopes of the application, separated by spaces. Add `openid` for an ID token. `profile` and `email` need it.',
    ),
  state: z
    .string()
    .min(8)
    .max(1000)
    .describe('A random value, returned unchanged. Check it to stop forged responses.'),
  code_challenge: z.string().describe('BASE64URL(SHA256(code_verifier)).'),
  code_challenge_method: z.literal('S256'),
  prompt: z
    .string()
    .optional()
    .describe(
      '`none`: never show a page, and return `login_required` or `consent_required` instead. `login`: sign in again. `consent`: ask again. The last two can be combined.',
    ),
  max_age: z
    .int()
    .min(0)
    .optional()
    .describe('Sign in again when the last sign-in was longer ago, in seconds.'),
  acr_values: z
    .string()
    .optional()
    .describe(
      '`urn:identityhub:acr:mfa` asks for a second factor, also from someone who has to set one up first. Values are in order of preference, and unknown ones are ignored. Check `acr` in the ID token.',
    ),
  nonce: z
    .string()
    .max(500)
    .optional()
    .describe('Only with `openid`. A random value that the ID token returns. Check it there.'),
  login_hint: z
    .string()
    .optional()
    .describe('An email address to fill in on the sign-in page. Anything else is ignored.'),
  ui_locales: z.string().optional().describe('Accepted. The page exists only in English.'),
});

const CLIENT_SECURITY = [{ clientSecret: [] }, {}];
const CLIENT_ERRORS = {
  400: 'An OAuth error',
  401: 'The client could not be authenticated with its `Authorization` header: `invalid_client`',
  429: 'Too many requests: `temporarily_unavailable`. See `Retry-After`',
};
const USER_INFO = {
  tag: OIDC_TAG,
  path: '/oauth/userinfo',
  security: [{ clientAccessToken: [] }],
  success: ['200', 'The claims that the scopes of the token allow', userInfoResponse],
  errors: {
    401: 'No access token, or not a usable one: `invalid_token`',
    403: 'The end user no longer allows `openid`: `insufficient_scope`',
    429: CLIENT_ERRORS[429],
  },
};

const INTERACTION = {
  tag: PAGE_TAG,
  security: [],
  params: interactionParams,
  success: ['200', 'What to show next, or where to go', interactionResponse],
};
const INTERACTION_ERRORS = {
  403: 'Not from the sign-in page: `FORBIDDEN`',
  404: 'The request is unknown, finished, expired or from another browser: `NOT_FOUND`',
};

const MFA_ERRORS = {
  400: 'The request is not valid: `VALIDATION_FAILED`',
  401: 'Refused: `INVALID_MFA_CODE`. Or sign in again: `INVALID_MFA_CHALLENGE`',
  ...INTERACTION_ERRORS,
  429: 'Too many attempts: `RATE_LIMITED`. See `Retry-After`',
};

/** For browsers on their way back from an identity provider. */
const SSO_RETURN = {
  tag: SSO_TAG,
  security: [],
  params: z.object({ connectionId: z.uuid() }),
  errors: {
    400: 'A page: the sign-in is unknown, finished, expired or from another browser',
    429: 'A page',
    503: 'A page',
  },
  errorType: 'text/html',
};
const SSO_RETURN_DESCRIPTION = 'To the redirect URI of the client, or to the sign-in page';

const OPERATIONS = [
  {
    operationId: 'authorize',
    method: 'get',
    path: '/oauth/authorize',
    tag: TAG,
    security: [],
    summary: 'Start an authorization',
    description:
      'For the browser of the end user, not for scripts. When the client or the redirect URI is not valid, an error page is shown and nothing is sent to the redirect URI. All other errors go to the redirect URI, as `error`: `invalid_request`, `unauthorized_client`, `access_denied`, `unsupported_response_type`, `invalid_scope`, `login_required`, `consent_required`, `request_not_supported`, `request_uri_not_supported`, `registration_not_supported`, `temporarily_unavailable` or `server_error`.',
    query: authorizeQuery,
    success: ['302', 'To the redirect URI, or to the sign-in page'],
    errors: { 400: 'A page: the client or redirect URI is not valid', 429: 'A page' },
    errorType: 'text/html',
  },
  {
    operationId: 'authorizeWithForm',
    method: 'post',
    path: '/oauth/authorize',
    tag: TAG,
    security: [],
    summary: 'Start an authorization with a form',
    description: 'The same parameters in a form, for requests that are too long for a link.',
    form: authorizeQuery,
    success: ['303', 'To `GET /oauth/authorize` with these parameters'],
    errors: { 400: 'A page: the form cannot be read', 429: 'A page' },
    errorType: 'text/html',
  },
  {
    operationId: 'issueToken',
    method: 'post',
    path: '/oauth/token',
    tag: TAG,
    security: CLIENT_SECURITY,
    summary: 'Get tokens',
    description:
      'Exchanges an authorization code, or a refresh token. Both work once. Using one again ends the authorization, because it may have been stolen. The client authenticates with the method it registered.',
    form: tokenBody,
    success: ['200', 'Issued', oauthTokenResponse],
    errors: CLIENT_ERRORS,
  },
  {
    operationId: 'revokeToken',
    method: 'post',
    path: '/oauth/revoke',
    tag: TAG,
    security: CLIENT_SECURITY,
    summary: 'Revoke a token',
    description:
      'RFC 7009. Either kind of token ends the whole authorization. APIs that verify access tokens by themselves accept them until they expire. The answer is the same for a token that is unknown.',
    form: tokenParameterBody,
    success: ['200', 'Revoked, or not known'],
    errors: CLIENT_ERRORS,
  },
  {
    operationId: 'introspectToken',
    method: 'post',
    path: '/oauth/introspect',
    tag: TAG,
    security: [{ clientSecret: [] }],
    summary: 'Check a token',
    description:
      'RFC 7662. For the API of an application, with the secret of that application. Tells whether a token can be used now, which a signature cannot.',
    form: tokenParameterBody,
    success: ['200', 'The state of the token', introspectionResponse],
    errors: CLIENT_ERRORS,
  },
  {
    operationId: 'getProviderConfiguration',
    method: 'get',
    path: '/.well-known/openid-configuration',
    tag: OIDC_TAG,
    security: [],
    summary: 'Get the metadata',
    description:
      'OpenID Connect Discovery. Libraries configure themselves with it. Scopes that applications define are not listed.',
    success: ['200', 'The metadata', configurationResponse],
  },
  {
    ...USER_INFO,
    operationId: 'getUserInfo',
    method: 'get',
    summary: 'Get the claims about the end user',
    description:
      'With an access token from `POST /oauth/token` that has the scope `openid`. No other token is accepted, and an ID token is not either. Withdrawn scopes count at once.',
  },
  {
    ...USER_INFO,
    operationId: 'getUserInfoWithPost',
    method: 'post',
    summary: 'Get the claims, with POST',
    description: 'The same as with `GET`. The token must be in the `Authorization` header.',
  },
  {
    operationId: 'getPublicKeysOfOAuth',
    method: 'get',
    path: '/oauth/jwks',
    tag: TAG,
    security: [],
    summary: 'Get the public keys, at the first address',
    description: 'The same as `/.well-known/jwks.json`, which new clients should use.',
    success: ['200', 'The keys', jwksResponse],
  },
  {
    operationId: 'getPublicKeys',
    method: 'get',
    path: '/.well-known/jwks.json',
    tag: OIDC_TAG,
    security: [],
    summary: 'Get the public keys',
    description:
      'RFC 7517. Choose a key by the `kid` of the token, and fetch this again when it is not there. ID tokens use `RS256` and access tokens `ES256`.\n\nAPIs that verify access tokens also check `typ` (`at+jwt`), `iss`, `aud` (`identityhub:application:<applicationId>`), `exp` and `scope`.',
    success: ['200', 'The keys', jwksResponse],
  },
  {
    ...INTERACTION,
    operationId: 'getInteraction',
    method: 'get',
    path: '/oauth/interactions/{interactionId}',
    summary: 'Get the current step',
    errors: { 404: INTERACTION_ERRORS[404] },
  },
  {
    ...INTERACTION,
    operationId: 'signInToInteraction',
    method: 'post',
    path: '/oauth/interactions/{interactionId}/sign-in',
    summary: 'Sign in',
    body: signInBody,
    errors: {
      400: 'The request is not valid: `VALIDATION_FAILED`',
      401: 'Refused: `INVALID_CREDENTIALS`',
      ...INTERACTION_ERRORS,
      403: 'Not from the sign-in page: `FORBIDDEN`. Or passwords are not allowed: `SSO_REQUIRED`',
      429: 'Too many attempts: `RATE_LIMITED`',
    },
  },
  {
    ...INTERACTION,
    operationId: 'verifyMfaOfInteraction',
    method: 'post',
    path: '/oauth/interactions/{interactionId}/mfa',
    summary: 'Give the second factor',
    description: 'A code from the authenticator app, or a recovery code, which works once.',
    body: mfaBody,
    errors: MFA_ERRORS,
  },
  {
    ...INTERACTION,
    operationId: 'startMfaSetupOfInteraction',
    method: 'post',
    path: '/oauth/interactions/{interactionId}/mfa-setup',
    summary: 'Set up a required second factor',
    description: 'Returns the secret for the authenticator app. Asking again replaces it.',
    success: ['201', 'The secret', enrollmentResponse],
    errors: { ...MFA_ERRORS, 400: undefined },
  },
  {
    ...INTERACTION,
    operationId: 'completeMfaSetupOfInteraction',
    method: 'post',
    path: '/oauth/interactions/{interactionId}/mfa-setup/verify',
    summary: 'Finish the setup',
    description:
      'Takes the first code from the authenticator app. The answer has the recovery codes, which are not shown again. Go on with `/continue` once they are saved.',
    body: mfaSetupBody,
    errors: { ...MFA_ERRORS, 409: 'The setup was not started: `MFA_ENROLLMENT_NOT_STARTED`' },
  },
  {
    ...INTERACTION,
    operationId: 'continueInteraction',
    method: 'post',
    path: '/oauth/interactions/{interactionId}/continue',
    summary: 'Go on after the recovery codes',
    errors: INTERACTION_ERRORS,
  },
  {
    ...INTERACTION,
    operationId: 'startSsoForInteraction',
    method: 'post',
    path: '/oauth/interactions/{interactionId}/sso',
    summary: 'Sign in with an identity provider',
    description:
      'Returns the address of the provider. The domain of the email address decides which one it is, and otherwise the default of the organization.',
    body: ssoBody,
    success: ['200', 'Where to send the browser', z.strictObject({ redirectTo: z.string() })],
    errors: {
      400: 'The request is not valid: `VALIDATION_FAILED`',
      ...INTERACTION_ERRORS,
      409: 'No connection for this address: `SSO_NOT_AVAILABLE`. Its provider does not answer: `SSO_PROVIDER_UNREACHABLE`',
      429: 'Too many attempts: `RATE_LIMITED`',
    },
  },
  {
    ...INTERACTION,
    operationId: 'signOutOfInteraction',
    method: 'post',
    path: '/oauth/interactions/{interactionId}/sign-out',
    summary: 'Use another account',
    errors: INTERACTION_ERRORS,
  },
  {
    ...INTERACTION,
    operationId: 'approveInteraction',
    method: 'post',
    path: '/oauth/interactions/{interactionId}/approve',
    summary: 'Give consent',
    body: approveBody,
    errors: {
      400: 'The request is not valid: `VALIDATION_FAILED`',
      ...INTERACTION_ERRORS,
      409: 'The account or scopes are no longer those that were shown: `ACCOUNT_CHANGED`',
    },
  },
  {
    ...INTERACTION,
    operationId: 'denyInteraction',
    method: 'post',
    path: '/oauth/interactions/{interactionId}/deny',
    summary: 'Refuse consent',
    errors: INTERACTION_ERRORS,
  },
  {
    ...SSO_RETURN,
    operationId: 'finishOidcSignIn',
    method: 'get',
    path: '/sso/oidc/{connectionId}/callback',
    summary: 'Return from an OpenID Connect provider',
    description: 'The redirect URI of a connection. The provider adds `code` and `state`.',
    query: z.object({ state: z.string(), code: z.string().optional() }),
    success: ['303', SSO_RETURN_DESCRIPTION],
  },
  {
    ...SSO_RETURN,
    operationId: 'receiveSamlResponse',
    method: 'post',
    path: '/sso/saml/{connectionId}/acs',
    summary: 'Receive a SAML response',
    description:
      'The assertion consumer service of a connection, for the HTTP-POST binding. Only answers a request that IdentityHub sent.',
    form: z.object({ SAMLResponse: z.string(), RelayState: z.string() }),
    success: ['303', 'To the next address'],
  },
  {
    ...SSO_RETURN,
    operationId: 'finishSamlSignIn',
    method: 'get',
    path: '/sso/saml/{connectionId}/complete',
    summary: 'Finish a SAML sign-in',
    description:
      'Browsers send cookies here, which they leave out of the form of another site. Works once, for one minute.',
    query: z.object({ result: z.string() }),
    success: ['303', SSO_RETURN_DESCRIPTION],
  },
];

/**
 * The paths of the OAuth endpoints for the API description.
 *
 * @param toJsonSchema, toParameters The helpers of document.js.
 */
export function createOAuthPaths({ toJsonSchema, toParameters }) {
  const paths = {};
  for (const operation of OPERATIONS) {
    const { path, method, tag, form, body, params, query, errors = {} } = operation;
    const [status, description, schema] = operation.success;
    const errorContent =
      tag === PAGE_TAG
        ? { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } }
        : { 'application/json': { schema: { $ref: '#/components/schemas/OAuthError' } } };
    const content = operation.errorType
      ? { [operation.errorType]: { schema: { type: 'string' } } }
      : errorContent;
    const input = form ?? body;
    paths[path] = {
      ...paths[path],
      [method]: {
        operationId: operation.operationId,
        tags: [tag],
        summary: operation.summary,
        ...(operation.description && { description: operation.description }),
        security: operation.security,
        parameters: [...toParameters(params, 'path'), ...toParameters(query, 'query')],
        ...(input && {
          requestBody: {
            required: true,
            content: {
              [form ? 'application/x-www-form-urlencoded' : 'application/json']: {
                schema: toJsonSchema(input, 'input'),
              },
            },
          },
        }),
        responses: {
          [status]: {
            description,
            ...(schema && {
              content: { 'application/json': { schema: toJsonSchema(schema, 'output') } },
            }),
          },
          ...Object.fromEntries(
            Object.entries(errors)
              .filter(([, text]) => text)
              .map(([code, text]) => [code, { description: text, content }]),
          ),
        },
      },
    };
  }
  return paths;
}

export const OAUTH_COMPONENTS = {
  schemas: (toJsonSchema) => ({
    OAuthError: toJsonSchema(oauthErrorResponse, 'output'),
    IdTokenClaims: toJsonSchema(idTokenClaims, 'output'),
  }),
  securitySchemes: {
    clientAccessToken: {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description: 'Access token that a client received from `POST /oauth/token`.',
    },
    clientSecret: {
      type: 'http',
      scheme: 'basic',
      description:
        'Client ID and secret, for clients registered with `CLIENT_SECRET_BASIC`. Those with `CLIENT_SECRET_POST` send both in the body, and public clients send only `client_id`.',
    },
  },
};
