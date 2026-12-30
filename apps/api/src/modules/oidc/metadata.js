import { OAUTH_PATHS } from '../oauth/oauth-paths.js';
import { SUPPORTED_ACR_VALUES } from '../mfa/assurance.js';
import { SUPPORTED_CLAIMS } from './claims.js';
import { OIDC_SCOPES } from './oidc-scopes.js';

/** As in OpenID Connect Discovery, and RFC 8414 for what is not about identity. */
const METHOD_NAMES = {
  CLIENT_SECRET_BASIC: 'client_secret_basic',
  CLIENT_SECRET_POST: 'client_secret_post',
  NONE: 'none',
};

/**
 * The OpenID Provider metadata. List only what works. Scopes that applications
 * define for themselves are not here, because they differ for each client.
 */
export function createProviderMetadata({ issuer, idTokenAlgorithm }) {
  const at = (path) => `${issuer}${path}`;
  const { CLIENT_SECRET_BASIC, CLIENT_SECRET_POST, NONE } = METHOD_NAMES;
  return Object.freeze({
    issuer,
    authorization_endpoint: at(OAUTH_PATHS.AUTHORIZE),
    token_endpoint: at(OAUTH_PATHS.TOKEN),
    userinfo_endpoint: at(OAUTH_PATHS.USERINFO),
    jwks_uri: at(OAUTH_PATHS.JWKS),
    revocation_endpoint: at(OAUTH_PATHS.REVOKE),
    introspection_endpoint: at(OAUTH_PATHS.INTROSPECT),
    scopes_supported: OIDC_SCOPES,
    acr_values_supported: SUPPORTED_ACR_VALUES,
    claims_supported: SUPPORTED_CLAIMS,
    claim_types_supported: ['normal'],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    subject_types_supported: ['public', 'pairwise'],
    id_token_signing_alg_values_supported: [idTokenAlgorithm],
    token_endpoint_auth_methods_supported: [CLIENT_SECRET_BASIC, CLIENT_SECRET_POST, NONE],
    revocation_endpoint_auth_methods_supported: [CLIENT_SECRET_BASIC, CLIENT_SECRET_POST, NONE],
    introspection_endpoint_auth_methods_supported: [CLIENT_SECRET_BASIC, CLIENT_SECRET_POST],
    code_challenge_methods_supported: ['S256'],
    prompt_values_supported: ['none', 'login', 'consent'],
    ui_locales_supported: ['en'],
    authorization_response_iss_parameter_supported: true,
    // Said explicitly, because leaving out the last one would mean that it works.
    claims_parameter_supported: false,
    request_parameter_supported: false,
    request_uri_parameter_supported: false,
  });
}
