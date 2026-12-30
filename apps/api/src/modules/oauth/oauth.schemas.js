import { z } from 'zod';
import { credentialsBody } from '../authentication/authentication.schemas.js';
import { codeFields, hasOneCode, recoveryCodesField, totpCodeInput } from '../mfa/mfa.schemas.js';
import { emailInput } from '../../lib/schemas.js';
import { TOKEN_PATTERN } from '../../lib/tokens.js';

export const interactionParams = z.strictObject({ interactionId: z.string().regex(TOKEN_PATTERN) });
/** The address decides which identity provider it is, when a domain leads to one. */
export const ssoBody = z.strictObject({ email: emailInput.optional() });

export const signInBody = credentialsBody;
export const mfaBody = z.strictObject(codeFields).refine(...hasOneCode);
export const mfaSetupBody = z.strictObject({ totpCode: totpCodeInput });
export const approveBody = z.strictObject({
  endUserId: z.uuid().describe('The account that the page showed.'),
  scopes: z.array(z.string().max(100)).min(1).max(100).describe('The scopes that the page showed.'),
});

const described = {
  application: z.strictObject({ name: z.string() }),
  organization: z.strictObject({ name: z.string() }),
  redirectUri: z.string().describe('Where the browser goes afterwards.'),
};

/** What to show next, or where to go. */
export const interactionResponse = z.union([
  z.strictObject({
    step: z.literal('SIGN_IN'),
    ...described,
    loginHint: z.string().nullable().describe('An email address that the client suggested.'),
    isPasswordAllowed: z.boolean().describe('False when the organization requires single sign-on.'),
    sso: z.strictObject({
      providerName: z.string().nullable().describe('The default connection, if there is one.'),
      isByEmail: z.boolean().describe('Whether an email address can lead to a connection.'),
      problem: z
        .enum(['FAILED', 'NO_ACCESS', 'NOT_RECENT'])
        .nullable()
        .describe(
          'Why the last attempt did not work. `NO_ACCESS`: the provider signed someone in who may not use this. `NOT_RECENT`: the client needs a new sign-in, and the provider did not show that there was one.',
        ),
    }),
  }),
  z.strictObject({
    step: z.literal('SECOND_FACTOR'),
    ...described,
    isEnrollment: z
      .boolean()
      .describe('Whether a second factor is required, and must be set up first.'),
  }),
  z.strictObject({
    step: z.literal('CONSENT'),
    ...described,
    account: z.strictObject({ id: z.uuid(), name: z.string().nullable(), email: z.string() }),
    scopes: z.array(z.strictObject({ key: z.string(), description: z.string() })),
  }),
  z.strictObject({
    step: z.literal('RECOVERY_CODES'),
    ...described,
    recoveryCodes: recoveryCodesField,
  }),
  z.strictObject({ redirectTo: z.string() }),
]);

// The names below are those of the OAuth specifications.
const clientFields = {
  client_id: z.string().optional().describe('Not needed with an Authorization header.'),
  client_secret: z.string().optional().describe('Only for `client_secret_post`.'),
};

export const tokenBody = z.object({
  grant_type: z.enum(['authorization_code', 'refresh_token']),
  code: z.string().optional().describe('For `authorization_code`.'),
  redirect_uri: z
    .string()
    .optional()
    .describe('For `authorization_code`. The same as in the authorization request.'),
  code_verifier: z.string().optional().describe('For `authorization_code`.'),
  refresh_token: z.string().optional().describe('For `refresh_token`.'),
  scope: z.string().optional().describe('For `refresh_token`, to get fewer scopes.'),
  ...clientFields,
});

export const tokenParameterBody = z.object({
  token: z.string(),
  token_type_hint: z.string().optional().describe('Accepted and not needed.'),
  ...clientFields,
});

export const oauthTokenResponse = z.strictObject({
  access_token: z.string(),
  token_type: z.literal('Bearer'),
  expires_in: z.int().describe('In seconds.'),
  refresh_token: z.string().optional().describe('Only for clients with this grant type.'),
  id_token: z
    .string()
    .optional()
    .describe('Only with the scope `openid`. Tells who signed in. Validate it before use.'),
  scope: z.string().describe('What was granted, which can be less than was asked for.'),
});

export const toOAuthTokenResponse = ({
  accessToken,
  expiresIn,
  refreshToken,
  idToken,
  scopes,
}) => ({
  access_token: accessToken,
  token_type: 'Bearer',
  expires_in: expiresIn,
  refresh_token: refreshToken,
  id_token: idToken,
  scope: scopes.join(' '),
});

export const introspectionResponse = z
  .object({
    active: z.boolean(),
    scope: z.string().optional(),
    client_id: z.string().optional(),
    sub: z.string().optional(),
    iss: z.string().optional(),
    aud: z.union([z.string(), z.array(z.string())]).optional(),
    exp: z.int().optional(),
    iat: z.int().optional(),
    jti: z.string().optional(),
    token_type: z.string().optional(),
    principal_type: z.string().optional(),
    organization_id: z.string().optional(),
    application_id: z.string().optional(),
    acr: z.string().optional().describe('As in the ID token.'),
    auth_time: z.int().optional().describe('As in the ID token.'),
  })
  .describe('Only `active: false` for a token that is unknown, ended or of another client.');

export const oauthErrorResponse = z.strictObject({
  error: z.string(),
  error_description: z.string(),
});

const jwkFields = { kid: z.string(), use: z.literal('sig') };

export const jwksResponse = z.strictObject({
  keys: z.array(
    z.union([
      z.strictObject({
        kty: z.literal('EC'),
        crv: z.literal('P-256'),
        x: z.string(),
        y: z.string(),
        ...jwkFields,
        alg: z.literal('ES256').describe('For access tokens.'),
      }),
      z.strictObject({
        kty: z.literal('RSA'),
        n: z.string(),
        e: z.string(),
        ...jwkFields,
        alg: z.literal('RS256').describe('For ID tokens.'),
      }),
    ]),
  ),
});
