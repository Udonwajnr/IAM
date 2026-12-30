import { z } from 'zod';
import { pageOf, text, timestamp } from '../../lib/schemas.js';
import { applicationParams } from '../end-user-authentication/end-user-authentication.schemas.js';
import { OIDC_SCOPES, OPENID, sortOidcScopes } from '../oidc/oidc-scopes.js';
import { describeSubject } from '../oidc/subjects.js';
import { permissionKeyInput } from '../roles/role.schemas.js';

const MAX_REDIRECT_URIS = 20;
const SEVEN_DAYS = 7 * 24 * 60 * 60;

const GRANT_TYPES = ['AUTHORIZATION_CODE', 'REFRESH_TOKEN'];
const AUTH_METHODS = ['NONE', 'CLIENT_SECRET_BASIC', 'CLIENT_SECRET_POST'];
const SUBJECT_TYPES = ['PUBLIC', 'PAIRWISE'];
/** A host name with at least one dot, so never the client ID of an application. */
const SECTOR =
  /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const isUnique = (values) => new Set(values).size === values.length;

const nameInput = text({ max: 200 });
const redirectUrisInput = z
  .array(z.string().min(1).max(2000))
  .max(MAX_REDIRECT_URIS)
  .refine(isUnique, 'Must not contain duplicates')
  .describe('Compared by exact text. No wildcards.');
const grantTypesInput = z
  .array(z.enum(GRANT_TYPES))
  .refine(isUnique, 'Must not contain duplicates')
  .refine(
    (types) => !types.includes('REFRESH_TOKEN') || types.includes('AUTHORIZATION_CODE'),
    'REFRESH_TOKEN needs AUTHORIZATION_CODE',
  );
const authMethodInput = z
  .enum(AUTH_METHODS)
  .describe('How the client authenticates. `NONE` for `SPA` and `NATIVE`, and only for those.');

const oidcScopesInput = z
  .array(z.enum(OIDC_SCOPES))
  .refine(isUnique, 'Must not contain duplicates')
  .refine((scopes) => scopes.length === 0 || scopes.includes(OPENID), 'Must include openid')
  .transform(sortOidcScopes)
  .describe(
    'The scopes of OpenID Connect that the client may ask for. Empty switches OpenID Connect off. Taking one away also removes it from every consent.',
  );

export const createApplicationBody = z
  .strictObject({
    name: nameInput,
    applicationType: z
      .enum(['WEB', 'SPA', 'NATIVE'])
      .describe(
        '`WEB` has a server that can keep a secret. `SPA` and `NATIVE` are public clients. Cannot be changed later.',
      ),
    redirectUris: redirectUrisInput.default([]),
    grantTypes: grantTypesInput.default(['AUTHORIZATION_CODE']),
    tokenEndpointAuthMethod: authMethodInput.optional(),
    oidcScopes: oidcScopesInput.default([]),
    subjectType: z
      .enum(SUBJECT_TYPES)
      .default('PUBLIC')
      .describe(
        'What `sub` is. `PUBLIC`: the ID of the end user, the same in every application of the organization. `PAIRWISE`: a different value for each sector. Cannot be changed later, because every end user would look like someone new.',
      ),
    sectorIdentifier: z
      .string()
      .regex(SECTOR, 'Must be a host name in lower case, such as example.com')
      .optional()
      .describe(
        'Only for `PAIRWISE`. Applications of the organization with the same value get the same `sub`. Without it the application has a sector of its own.',
      ),
  })
  .refine((body) => body.subjectType === 'PAIRWISE' || body.sectorIdentifier === undefined, {
    path: ['sectorIdentifier'],
    message: 'Needs the subject type PAIRWISE',
  });

export const updateApplicationBody = z.strictObject({ name: nameInput });

export const updateOAuthBody = z
  .strictObject({
    redirectUris: redirectUrisInput.optional(),
    grantTypes: grantTypesInput.optional(),
    tokenEndpointAuthMethod: authMethodInput.optional(),
    oidcScopes: oidcScopesInput.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');

export const createSecretBody = z.strictObject({
  previousExpiresInSeconds: z
    .int()
    .min(0)
    .max(SEVEN_DAYS)
    .default(0)
    .describe('How long the current secret keeps working. 0 ends it at once.'),
});

export const applicationResponse = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  clientId: z.string(),
  applicationType: z.enum(['WEB', 'SPA', 'NATIVE', 'MACHINE_TO_MACHINE']),
  status: z.enum(['ACTIVE', 'DISABLED']),
  redirectUris: z.array(z.string()),
  grantTypes: z.array(z.enum(GRANT_TYPES)),
  responseTypes: z.array(z.enum(['code'])),
  tokenEndpointAuthMethod: z.enum(AUTH_METHODS),
  oidcScopes: z.array(z.enum(OIDC_SCOPES)).describe('Empty when OpenID Connect is off.'),
  subjectType: z.enum(SUBJECT_TYPES),
  sectorIdentifier: z.string().nullable().describe('Null for `PUBLIC`.'),
  hasClientSecret: z.boolean(),
  clientSecretCreatedAt: timestamp.nullable(),
  previousClientSecretExpiresAt: timestamp
    .nullable()
    .describe('Until when the secret before the last rotation works. Null when there is none.'),
  clientSecretLastUsedAt: timestamp
    .nullable()
    .describe('When the client last authenticated with a secret. Accurate to about 5 minutes.'),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const applicationPageResponse = pageOf(applicationResponse);

export function toApplicationResponse(application) {
  const { clientSecretCreatedAt, previousClientSecretExpiresAt } = application;
  const hasPrevious = previousClientSecretExpiresAt > new Date();
  return {
    id: application.id,
    name: application.name,
    clientId: application.clientId,
    applicationType: application.applicationType,
    status: application.status,
    redirectUris: application.redirectUris,
    grantTypes: application.grantTypes,
    responseTypes: application.grantTypes.includes('AUTHORIZATION_CODE') ? ['code'] : [],
    tokenEndpointAuthMethod: application.tokenEndpointAuthMethod,
    oidcScopes: application.oidcScopes,
    ...describeSubject(application),
    hasClientSecret: clientSecretCreatedAt !== null,
    clientSecretCreatedAt,
    previousClientSecretExpiresAt: hasPrevious ? previousClientSecretExpiresAt : null,
    clientSecretLastUsedAt: application.clientSecretLastUsedAt,
    createdAt: application.createdAt,
    updatedAt: application.updatedAt,
  };
}

export const clientSecretResponse = z.strictObject({
  clientSecret: z.string().describe('Shown only in this response. It cannot be read again.'),
  application: applicationResponse,
});

export const toClientSecretResponse = ({ clientSecret, application }) => ({
  clientSecret,
  application: toApplicationResponse(application),
});

// Scopes --------------------------------------------------------------------

const descriptionInput = text({ max: 200 }).describe(
  'Shown to end users when they are asked for consent. Say what it allows, such as "Read your invoices".',
);
const permissionIdInput = z
  .uuid()
  .nullable()
  .describe(
    'A permission of the application that the end user must have. Null when everyone can grant the scope.',
  );

export const scopeParams = applicationParams.extend({ scopeId: z.uuid() });

export const createScopeBody = z.strictObject({
  key: permissionKeyInput,
  description: descriptionInput,
  permissionId: permissionIdInput.default(null),
});

export const updateScopeBody = z
  .strictObject({
    description: descriptionInput.optional(),
    permissionId: permissionIdInput.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');

export const scopeResponse = z.strictObject({
  id: z.uuid(),
  key: z.string(),
  description: z.string(),
  permission: z.strictObject({ id: z.uuid(), key: z.string() }).nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const scopePageResponse = pageOf(scopeResponse);

export const toScopeResponse = ({ id, key, description, permission, createdAt, updatedAt }) => ({
  id,
  key,
  description,
  permission: permission && { id: permission.id, key: permission.key },
  createdAt,
  updatedAt,
});
