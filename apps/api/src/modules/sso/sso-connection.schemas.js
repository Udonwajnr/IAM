import { z } from 'zod';
import { pageOf, text, timestamp } from '../../lib/schemas.js';
import { organizationParams } from '../organizations/organization.schemas.js';
import { DEFAULT_SOURCES } from './attribute-mapping.js';
import { describeCertificate } from './certificates.js';

const PROTOCOLS = ['OIDC', 'SAML'];
const PROVIDER_TYPES = ['ENTRA_ID', 'OKTA', 'GOOGLE_WORKSPACE', 'OTHER'];
const STATUSES = ['DRAFT', 'ACTIVE', 'DISABLED'];
const AUTH_METHODS = ['CLIENT_SECRET_BASIC', 'CLIENT_SECRET_POST', 'NONE'];
const MAX_CERTIFICATES = 5;
/** Below the limit for the whole body. */
const MAX_METADATA_LENGTH = 90_000;

const sourceInput = text({ max: 255 }).nullable();
const attributeMappingInput = z
  .strictObject(
    Object.fromEntries(
      Object.keys(DEFAULT_SOURCES).map((field) => [field, sourceInput.optional()]),
    ),
  )
  .describe(
    `Which claim or attribute fills which field of an end user. Null leaves the field alone. By default: ${Object.entries(
      DEFAULT_SOURCES,
    )
      .map(([field, source]) => `\`${field}\` from \`${source}\``)
      .join(', ')}.`,
  );

const scopesInput = z
  .array(z.string().regex(/^[\x21\x23-\x5B\x5D-\x7E]{1,100}$/, 'Must be a scope'))
  .max(20)
  .refine((scopes) => new Set(scopes).size === scopes.length, 'Must not contain duplicates')
  .refine((scopes) => scopes.includes('openid'), 'Must include openid')
  .describe('What to ask the provider for.');

/** What these say is that there was only one factor, or nothing at all. */
const NOT_MFA = [
  'pwd',
  'pin',
  'urn:oasis:names:tc:SAML:2.0:ac:classes:unspecified',
  'urn:oasis:names:tc:SAML:2.0:ac:classes:Password',
  'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport',
  'urn:oasis:names:tc:SAML:2.0:ac:classes:PreviousSession',
];
const trustedInput = (description) =>
  z
    .array(
      text({ max: 255 }).refine(
        (value) => !NOT_MFA.includes(value),
        'Does not mean that there was a second factor',
      ),
    )
    .max(20)
    .refine((values) => new Set(values).size === values.length, 'Must not contain duplicates')
    .optional()
    .describe(
      `${description} Compared exactly. List one only when this provider sends it after a second factor and never otherwise. None by default, and then people are asked here.`,
    );

const oidcFields = {
  issuer: z
    .url()
    .max(1024)
    .refine((value) => !/[?#]/.test(value), 'Must not have a query or fragment')
    .describe('Exactly as the provider writes it in its metadata, which is read from there.')
    .optional(),
  clientId: text({ max: 255 }).optional(),
  clientSecret: text({ max: 1000 })
    .nullable()
    .optional()
    .describe('Stored encrypted, and never returned. Null removes it.'),
  clientAuthMethod: z.enum(AUTH_METHODS).optional(),
  scopes: scopesInput.optional(),
  usesUserInfo: z
    .boolean()
    .optional()
    .describe('Also asks the UserInfo endpoint, for providers with short ID tokens.'),
  trustedMfaMethods: trustedInput(
    'Values of `amr` in the ID token that count as a second factor, such as `mfa`.',
  ),
  trustedMfaContexts: trustedInput(
    'Values of `acr` in the ID token that count as a second factor.',
  ),
};
const samlFields = {
  metadataXml: z
    .string()
    .max(MAX_METADATA_LENGTH)
    .optional()
    .describe(
      'The metadata document of the identity provider. Sets `issuer`, `ssoUrl` and `signingCertificates`.',
    ),
  issuer: text({ max: 1024 }).optional().describe('The entity ID of the identity provider.'),
  ssoUrl: z.url().max(2000).optional().describe('Its sign-on address for HTTP-Redirect.'),
  signingCertificates: z
    .array(z.string().max(10_000))
    .min(1)
    .max(MAX_CERTIFICATES)
    .optional()
    .describe(
      'PEM. Replaces all. Give the old and the new one while the provider changes its key.',
    ),
  subjectAttribute: text({ max: 255 })
    .nullable()
    .optional()
    .describe(
      'The attribute with the permanent identifier of a person. Null uses the NameID, which must then be permanent too: email addresses and transient names are refused.',
    ),
  trustedMfaContexts: trustedInput(
    'Values of `AuthnContextClassRef` that count as a second factor.',
  ),
};
const commonFields = {
  name: text({ max: 100 }).describe('End users see it when this is the default connection.'),
  providerType: z.enum(PROVIDER_TYPES).describe('For information only. Changes no behavior.'),
  attributeMapping: attributeMappingInput,
  createsEndUsers: z
    .boolean()
    .describe('Whether people without an account get one when they first sign in.'),
  updatesProfiles: z
    .boolean()
    .describe('Whether each sign-in overwrites the names and picture. Never the email address.'),
};

const samlInput = z
  .strictObject(samlFields)
  .refine(
    (saml) =>
      saml.metadataXml === undefined ||
      (saml.issuer ?? saml.ssoUrl ?? saml.signingCertificates) === undefined,
    'Give either metadataXml, or its parts',
  );

export const createConnectionBody = z
  .strictObject({
    name: commonFields.name,
    providerType: commonFields.providerType.default('OTHER'),
    attributeMapping: attributeMappingInput.default({}),
    createsEndUsers: commonFields.createsEndUsers.default(false),
    updatesProfiles: commonFields.updatesProfiles.default(false),
    oidc: z.strictObject(oidcFields).optional(),
    saml: samlInput.optional(),
  })
  .refine(
    ({ oidc, saml }) => (oidc === undefined) !== (saml === undefined),
    'Give either oidc or saml',
  );

export const updateConnectionBody = z
  .strictObject({
    ...Object.fromEntries(
      Object.entries(commonFields).map(([name, schema]) => [name, schema.optional()]),
    ),
    oidc: z.strictObject(oidcFields).optional(),
    saml: samlInput.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');

export const connectionParams = organizationParams.extend({ connectionId: z.uuid() });

const certificateResponse = z.strictObject({
  fingerprint256: z.string(),
  subject: z.string(),
  validFrom: timestamp,
  validTo: timestamp,
});

export const connectionResponse = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  protocol: z.enum(PROTOCOLS),
  providerType: z.enum(PROVIDER_TYPES),
  status: z.enum(STATUSES).describe('People can sign in only while it is `ACTIVE`.'),
  attributeMapping: z.record(z.string(), z.string().nullable()),
  createsEndUsers: z.boolean(),
  updatesProfiles: z.boolean(),
  oidc: z
    .strictObject({
      issuer: z.string().nullable(),
      clientId: z.string().nullable(),
      clientAuthMethod: z.enum(AUTH_METHODS),
      hasClientSecret: z.boolean(),
      clientSecretUpdatedAt: timestamp.nullable(),
      scopes: z.array(z.string()),
      usesUserInfo: z.boolean(),
      trustedMfaMethods: z.array(z.string()),
      trustedMfaContexts: z.array(z.string()),
      redirectUri: z.string().describe('Register this address at the provider.'),
    })
    .nullable(),
  saml: z
    .strictObject({
      issuer: z.string().nullable(),
      ssoUrl: z.string().nullable(),
      signingCertificates: z.array(certificateResponse),
      subjectAttribute: z.string().nullable(),
      trustedMfaContexts: z.array(z.string()),
      entityId: z.string().describe('What IdentityHub calls itself. Enter it at the provider.'),
      acsUrl: z.string().describe('Where the provider sends its answers.'),
    })
    .nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export const connectionPageResponse = pageOf(connectionResponse);

/** @param serviceProvider From `createServiceProvider`. */
export const createConnectionMapper = (serviceProvider) => (connection) => ({
  id: connection.id,
  name: connection.name,
  protocol: connection.protocol,
  providerType: connection.providerType,
  status: connection.status,
  attributeMapping: connection.attributeMapping,
  createsEndUsers: connection.createsEndUsers,
  updatesProfiles: connection.updatesProfiles,
  oidc:
    connection.protocol === 'OIDC'
      ? {
          issuer: connection.issuer,
          clientId: connection.clientId,
          clientAuthMethod: connection.clientAuthMethod,
          hasClientSecret: connection.clientSecretUpdatedAt !== null,
          clientSecretUpdatedAt: connection.clientSecretUpdatedAt,
          scopes: connection.scopes,
          usesUserInfo: connection.usesUserInfo,
          trustedMfaMethods: connection.trustedMfaMethods,
          trustedMfaContexts: connection.trustedMfaContexts,
          redirectUri: serviceProvider.oidcRedirectUri(connection),
        }
      : null,
  saml:
    connection.protocol === 'SAML'
      ? {
          issuer: connection.issuer,
          ssoUrl: connection.ssoUrl,
          signingCertificates: connection.signingCertificates.map(describeCertificate),
          subjectAttribute: connection.subjectAttribute,
          trustedMfaContexts: connection.trustedMfaContexts,
          entityId: serviceProvider.samlEntityId(connection),
          acsUrl: serviceProvider.samlAcsUrl(connection),
        }
      : null,
  createdAt: connection.createdAt,
  updatedAt: connection.updatedAt,
});

export const checkResponse = z.strictObject({
  isUsable: z.boolean().describe('Whether nothing failed, so that it can be activated.'),
  checks: z.array(
    z.strictObject({
      name: z.string(),
      status: z
        .enum(['PASSED', 'FAILED', 'UNKNOWN'])
        .describe('`UNKNOWN` when it cannot be found out from here.'),
      message: z.string(),
    }),
  ),
});

export const updateSsoPolicyBody = z
  .strictObject({
    enforcement: z
      .enum(['OPTIONAL', 'REQUIRED'])
      .optional()
      .describe(
        '`REQUIRED` refuses passwords in every application of the organization, and ends all sessions that began with one.',
      ),
    defaultConnectionId: z
      .uuid()
      .nullable()
      .optional()
      .describe('Where people sign in whose email domain leads nowhere. Its name is public.'),
  })
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');

export const ssoPolicyResponse = z.strictObject({
  enforcement: z.enum(['OPTIONAL', 'REQUIRED']),
  defaultConnectionId: z.uuid().nullable(),
  updatedAt: timestamp.nullable().describe('Null when it was never changed.'),
});
