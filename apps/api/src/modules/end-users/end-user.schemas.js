import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';
import { emailInput, metadataInput, pageOf, text, timestamp } from '../../lib/schemas.js';
import { sessionResponse, toSessionResponse } from '../sessions/session.schemas.js';
import { LOCAL_PROVIDER } from '../authentication/local-provider.js';

const END_USER_STATUSES = ['ACTIVE', 'SUSPENDED'];

export const httpsUrl = z.url({ protocol: /^https$/, error: 'Must be an https:// URL' }).max(2000);

const canonicalLocale = z
  .string()
  .max(35)
  .refine((value) => {
    try {
      return Intl.getCanonicalLocales(value).length === 1;
    } catch {
      return false;
    }
  }, 'Must be a language tag such as "en-GB"');

const timeZone = z
  .string()
  .max(50)
  .refine((value) => {
    try {
      return Boolean(new Intl.DateTimeFormat('en', { timeZone: value }));
    } catch {
      return false;
    }
  }, 'Must be a time zone such as "Europe/Zurich"');

// Names follow the standard claims of OpenID Connect Core, section 5.1.
const profileInput = z.strictObject({
  picture: httpsUrl.optional(),
  website: httpsUrl.optional(),
  locale: canonicalLocale.optional(),
  zoneinfo: timeZone.optional(),
});

export const usernameInput = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(64)
  .regex(
    /^[a-z0-9][a-z0-9._-]*$/,
    'Must start with a letter or digit, and contain only letters, digits, ".", "_" and "-"',
  );

const phoneNumberInput = z
  .string()
  .regex(/^\+[1-9]\d{6,14}$/, 'Must be in international format, such as +41446681800');

// Fields that can be cleared with null.
const optionalFields = {
  username: usernameInput.nullable().optional(),
  name: text({ max: 200 }).nullable().optional(),
  givenName: text({ max: 100 }).nullable().optional(),
  familyName: text({ max: 100 }).nullable().optional(),
  phoneNumber: phoneNumberInput.nullable().optional(),
  profile: profileInput.optional(),
  metadata: metadataInput.optional(),
};

export const endUserParams = z.strictObject({ organizationId: z.uuid(), endUserId: z.uuid() });

export const endUserIdentityParams = z.strictObject({
  ...endUserParams.shape,
  identityId: z.uuid(),
});

export const listEndUsersQuery = z.strictObject({
  ...paginationQuery,
  status: z.enum(END_USER_STATUSES).optional(),
  search: text({ max: 100 }).optional(),
});

export const listIdentitiesQuery = z.strictObject(paginationQuery);

export const createEndUserBody = z.strictObject({ email: emailInput, ...optionalFields });

export const updateEndUserBody = z
  .strictObject({ email: emailInput.optional(), ...optionalFields })
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');

export const addIdentityBody = z
  .strictObject({
    provider: z
      .string()
      .max(100)
      .regex(/^[a-z0-9][a-z0-9:_-]*$/, 'Must be a provider key such as "google"')
      .refine(
        (provider) => provider !== LOCAL_PROVIDER,
        'Password sign-in cannot be added this way',
      )
      .refine((provider) => !provider.startsWith('sso:'), 'Use ssoConnectionId instead')
      .optional(),
    ssoConnectionId: z
      .uuid()
      .optional()
      .describe('Lets the end user sign in through this connection. Instead of `provider`.'),
    providerSubject: text({ max: 255 }).describe(
      'The permanent identifier of the account at the provider (the OpenID Connect `sub`), not an email address.',
    ),
    email: emailInput.optional().describe('For information only. Stored as unverified.'),
  })
  .refine(
    (body) => (body.provider === undefined) !== (body.ssoConnectionId === undefined),
    'Give either provider or ssoConnectionId',
  );

/** Properties shared by the list and the detail view. */
export const endUserSummaryResponse = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  emailVerifiedAt: timestamp.nullable(),
  username: z.string().nullable(),
  name: z.string().nullable(),
  givenName: z.string().nullable(),
  familyName: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  phoneNumberVerifiedAt: timestamp.nullable(),
  status: z.enum(END_USER_STATUSES),
  profile: z.record(z.string(), z.unknown()),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const endUserIdentityResponse = z.strictObject({
  id: z.uuid(),
  provider: z.string(),
  ssoConnectionId: z.uuid().nullable(),
  lastAuthenticatedAt: timestamp
    .nullable()
    .describe('The last sign-in through single sign-on. Null for other providers.'),
  email: z.string().nullable(),
  emailVerifiedAt: timestamp.nullable(),
  createdAt: timestamp,
});

export const endUserResponse = z.strictObject({
  ...endUserSummaryResponse.shape,
  identities: z.array(endUserIdentityResponse),
  hasSecondFactor: z.boolean(),
});

export const endUserSessionParams = z.strictObject({
  ...endUserParams.shape,
  sessionId: z.uuid(),
});

export const endUserSessionResponse = sessionResponse
  .omit({ isCurrent: true })
  .extend({ application: z.strictObject({ id: z.uuid(), name: z.string() }) });

export const endUserSessionPageResponse = pageOf(endUserSessionResponse);

export function toEndUserSessionResponse(session) {
  const response = toSessionResponse(null)(session);
  delete response.isCurrent;
  return {
    ...response,
    application: { id: session.application.id, name: session.application.name },
  };
}

export const endUserPageResponse = pageOf(endUserSummaryResponse);
export const endUserIdentityPageResponse = pageOf(endUserIdentityResponse);

export const toEndUserSummary = (endUser) => ({
  id: endUser.id,
  email: endUser.email,
  emailVerifiedAt: endUser.emailVerifiedAt,
  username: endUser.username,
  name: endUser.name,
  givenName: endUser.givenName,
  familyName: endUser.familyName,
  phoneNumber: endUser.phoneNumber,
  phoneNumberVerifiedAt: endUser.phoneNumberVerifiedAt,
  status: endUser.status,
  profile: endUser.profile,
  metadata: endUser.metadata,
  createdAt: endUser.createdAt,
  updatedAt: endUser.updatedAt,
});

export const toEndUserIdentityResponse = (identity) => ({
  id: identity.id,
  provider: identity.provider,
  ssoConnectionId: identity.ssoConnectionId,
  lastAuthenticatedAt: identity.lastAuthenticatedAt,
  email: identity.email,
  emailVerifiedAt: identity.emailVerifiedAt,
  createdAt: identity.createdAt,
});

export const toEndUserResponse = ({ endUser, identities, hasSecondFactor }) => ({
  ...toEndUserSummary(endUser),
  identities: identities.map(toEndUserIdentityResponse),
  hasSecondFactor,
});
