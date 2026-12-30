import { z } from 'zod';

const seconds = z.int().describe('In seconds since 1970.');

export const userInfoResponse = z
  .strictObject({
    sub: z.string().describe('The same as in the ID token. Compare the two before use.'),
    name: z.string().optional(),
    given_name: z.string().optional(),
    family_name: z.string().optional(),
    preferred_username: z.string().optional(),
    picture: z.string().optional(),
    website: z.string().optional(),
    locale: z.string().optional(),
    zoneinfo: z.string().optional(),
    updated_at: seconds.optional(),
    email: z.string().optional(),
    email_verified: z
      .boolean()
      .optional()
      .describe('Whether the person proved that the address is theirs. Do not assume it.'),
  })
  .describe(
    '`email` and `email_verified` need the scope `email`. The others besides `sub` need `profile`. What is not known is left out.',
  );

/** Only describes the token. Clients validate it, and nothing here accepts one. */
export const idTokenClaims = z
  .strictObject({
    iss: z.string().describe('The issuer in the metadata. Compare the exact text.'),
    sub: z.string().describe('The end user. Identify accounts by `iss` and `sub`, never by email.'),
    aud: z.string().describe('Your client ID.'),
    exp: seconds,
    iat: seconds,
    auth_time: seconds
      .optional()
      .describe(
        'When the end user signed in. Refreshing does not change it. Always present when `max_age` was sent. Left out when an identity provider did not say.',
      ),
    amr: z
      .array(z.string())
      .optional()
      .describe(
        'How they signed in (RFC 8176). `pwd` for a password, `otp` for a code from an authenticator app, and `mfa` when two factors were used. After single sign-on, what the identity provider said, and left out when it said nothing.',
      ),
    acr: z
      .string()
      .optional()
      .describe(
        '`urn:identityhub:acr:mfa` when two factors were used for this sign-in, and `urn:identityhub:acr:single-factor` otherwise. Left out when nothing is known. Check it when you asked with `acr_values`.',
      ),
    nonce: z
      .string()
      .optional()
      .describe('As in the authorization request. Not in tokens from refreshing.'),
  })
  .describe('The claims of an ID token, which is a JWT signed with RS256.');

const texts = z.array(z.string());

export const configurationResponse = z.strictObject({
  issuer: z.string(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  userinfo_endpoint: z.string(),
  jwks_uri: z.string(),
  revocation_endpoint: z.string(),
  introspection_endpoint: z.string(),
  scopes_supported: texts,
  acr_values_supported: texts,
  claims_supported: texts,
  claim_types_supported: texts,
  response_types_supported: texts,
  response_modes_supported: texts,
  grant_types_supported: texts,
  subject_types_supported: texts,
  id_token_signing_alg_values_supported: texts,
  token_endpoint_auth_methods_supported: texts,
  revocation_endpoint_auth_methods_supported: texts,
  introspection_endpoint_auth_methods_supported: texts,
  code_challenge_methods_supported: texts,
  prompt_values_supported: texts,
  ui_locales_supported: texts,
  authorization_response_iss_parameter_supported: z.boolean(),
  claims_parameter_supported: z.boolean(),
  request_parameter_supported: z.boolean(),
  request_uri_parameter_supported: z.boolean(),
});
