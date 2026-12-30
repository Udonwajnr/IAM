import { TYPES } from './conditions.js';
import { PERMISSIONS } from './permissions.js';

export const DOMAINS = Object.freeze({
  CONTROL_PLANE: 'CONTROL_PLANE',
  DATA_PLANE: 'DATA_PLANE',
});

/** What happens when someone has the permission and no policy applies. */
export const POLICY_USE = Object.freeze({
  /** Allowed. Only DENY policies make sense here. */
  RESTRICTS: 'RESTRICTS',
  /** Refused. An ALLOW policy must match. */
  REQUIRED: 'REQUIRED',
  /** Allowed for the owner of the resource, and refused for anyone else. */
  REQUIRED_UNLESS_OWNER: 'REQUIRED_UNLESS_OWNER',
});

const { STRING, NUMBER, BOOLEAN, DATETIME, STRING_LIST } = TYPES;

/** The permission that an application must define to let end users see profiles. */
export const PROFILES_READ = 'profiles:read';

/**
 * Attributes of the person asking. Built from the verified principal and the
 * database, never from the request. `metadata` is what the organization's
 * administrators recorded about an end user, who cannot change it.
 */
const SUBJECTS = {
  [DOMAINS.CONTROL_PLANE]: {
    attributes: { id: STRING, organizationId: STRING, status: STRING, roles: STRING_LIST },
    toAttributes: ({ membership }, { organizationId }) => ({
      id: membership.user.id,
      organizationId,
      status: membership.status,
      roles: membership.roles.map(({ key }) => key),
    }),
  },
  [DOMAINS.DATA_PLANE]: {
    attributes: {
      id: STRING,
      organizationId: STRING,
      applicationId: STRING,
      status: STRING,
      isEmailVerified: BOOLEAN,
      roles: STRING_LIST,
    },
    hasMetadata: true,
    toAttributes: ({ roles, profile }, { organizationId, applicationId }) => ({
      id: profile.id,
      organizationId,
      applicationId,
      status: profile.status,
      isEmailVerified: profile.emailVerifiedAt !== null,
      roles: roles.map(({ key }) => key),
      metadata: profile.metadata,
    }),
  },
};

const ENVIRONMENT = {
  attributes: { time: DATETIME, hourUtc: NUMBER, dayOfWeekUtc: NUMBER },
  toAttributes: (now) => ({
    time: now,
    hourUtc: now.getUTCHours(),
    // 1 is Monday and 7 is Sunday, as in ISO 8601.
    dayOfWeekUtc: now.getUTCDay() || 7,
  }),
};

/**
 * Resources that decisions can be about. For each: how to load the record from
 * the database within a tenant, which of its attributes policies may use, and
 * when it can be used at all. Columns not listed here stay out of reach.
 */
const APPLICATION = {
  type: 'application',
  attributes: {
    id: STRING,
    organizationId: STRING,
    name: STRING,
    applicationType: STRING,
    status: STRING,
    createdAt: DATETIME,
  },
  load: (store, { organizationId, resourceId }) =>
    store.applications.findById({ organizationId, applicationId: resourceId }),
  toAttributes: ({ id, organizationId, name, applicationType, status, createdAt }) => ({
    id,
    organizationId,
    name,
    applicationType,
    status,
    createdAt,
  }),
  isUsable: ({ status }) => status === 'ACTIVE',
};

/** For settings that can also be prepared or corrected while it is disabled. */
const APPLICATION_SETTINGS = { ...APPLICATION, isUsable: () => true };

const END_USER = {
  type: 'end_user',
  attributes: {
    id: STRING,
    organizationId: STRING,
    status: STRING,
    isEmailVerified: BOOLEAN,
    createdAt: DATETIME,
  },
  hasMetadata: true,
  load: (store, { organizationId, resourceId }) =>
    store.endUsers.findById({ organizationId, endUserId: resourceId }),
  toAttributes: ({ id, organizationId, status, emailVerifiedAt, createdAt, metadata }) => ({
    id,
    organizationId,
    status,
    isEmailVerified: emailVerifiedAt !== null,
    createdAt,
    metadata,
  }),
  // Suspended ones too, or they could never be reactivated.
  isUsable: () => true,
};

const SSO_CONNECTION = {
  type: 'sso_connection',
  attributes: {
    id: STRING,
    organizationId: STRING,
    name: STRING,
    protocol: STRING,
    providerType: STRING,
    status: STRING,
    createdAt: DATETIME,
  },
  load: (store, { organizationId, resourceId }) =>
    store.ssoConnections.findById({ organizationId, connectionId: resourceId }),
  toAttributes: ({ id, organizationId, name, protocol, providerType, status, createdAt }) => ({
    id,
    organizationId,
    name,
    protocol,
    providerType,
    status,
    createdAt,
  }),
  // Drafts and disabled ones too, or they could never be activated.
  isUsable: () => true,
};

/** An end user as seen by other end users. Everyone owns their own profile. */
const PROFILE = {
  ...END_USER,
  type: 'profile',
  attributes: { ...END_USER.attributes, ownerId: STRING },
  toAttributes: (record) => ({ ...END_USER.toAttributes(record), ownerId: record.id }),
  isUsable: ({ status }) => status === 'ACTIVE',
};

/**
 * Every operation that policies can control. All others are decided by roles
 * alone, and a policy for one of them cannot be created: it would look like a
 * protection and do nothing.
 *
 * Leave out an operation when the same thing can be reached another way. For
 * example, a policy on reading one end user would not cover the list of them.
 */
export const OPERATIONS = Object.freeze([
  {
    domain: DOMAINS.CONTROL_PLANE,
    action: PERMISSIONS.APPLICATIONS_UPDATE,
    resource: APPLICATION,
    policyUse: POLICY_USE.REQUIRED,
  },
  ...[
    PERMISSIONS.APPLICATIONS_MANAGE_OAUTH,
    PERMISSIONS.APPLICATIONS_MANAGE_SECRETS,
    PERMISSIONS.APPLICATIONS_DISABLE,
  ].map((action) => ({
    domain: DOMAINS.CONTROL_PLANE,
    action,
    resource: APPLICATION_SETTINGS,
    policyUse: POLICY_USE.RESTRICTS,
  })),
  ...[
    PERMISSIONS.END_USERS_UPDATE,
    PERMISSIONS.END_USERS_SUSPEND,
    PERMISSIONS.END_USERS_DELETE,
    PERMISSIONS.END_USERS_RESET_MFA,
  ].map((action) => ({
    domain: DOMAINS.CONTROL_PLANE,
    action,
    resource: END_USER,
    policyUse: POLICY_USE.RESTRICTS,
  })),
  {
    domain: DOMAINS.CONTROL_PLANE,
    action: PERMISSIONS.SSO_CONNECTIONS_MANAGE,
    resource: SSO_CONNECTION,
    policyUse: POLICY_USE.RESTRICTS,
  },
  {
    domain: DOMAINS.DATA_PLANE,
    action: PROFILES_READ,
    resource: PROFILE,
    policyUse: POLICY_USE.REQUIRED_UNLESS_OWNER,
  },
]);

/** The operation, or undefined when policies cannot control it. */
export const findOperation = (domain, action, operations = OPERATIONS) =>
  operations.find((operation) => operation.domain === domain && operation.action === action);

const METADATA = 'metadata.';
/** The same rule as `metadataInput`. */
const METADATA_KEY = /^[A-Za-z][\w.-]{0,39}$/;

const sourcesOf = ({ domain, resource }) => ({
  subject: SUBJECTS[domain],
  resource,
  environment: ENVIRONMENT,
});

/** Splits "resource.metadata.team" into its source, "resource", and the rest. */
function splitPath(path) {
  const dot = path.indexOf('.');
  return [path.slice(0, dot), path.slice(dot + 1)];
}

/** The type of an attribute in policies for an operation, or undefined. */
export function typeOfAttribute(operation, path) {
  const [sourceName, name] = splitPath(path);
  const sources = sourcesOf(operation);
  if (!Object.hasOwn(sources, sourceName)) return undefined;
  const { attributes, hasMetadata } = sources[sourceName];
  if (Object.hasOwn(attributes, name)) return attributes[name];
  const isMetadata = name.startsWith(METADATA) && METADATA_KEY.test(name.slice(METADATA.length));
  return hasMetadata && isMetadata ? TYPES.ANY : undefined;
}

/** All attributes of an operation with their types, for documentation. */
export function describeAttributes(operation) {
  return Object.entries(sourcesOf(operation)).flatMap(([source, { attributes, hasMetadata }]) => [
    ...Object.entries(attributes).map(([name, type]) => [`${source}.${name}`, type]),
    ...(hasMetadata ? [[`${source}.metadata.<key>`, TYPES.ANY]] : []),
  ]);
}

/** Everything one decision can use, from trusted records only. */
export function buildContext(operation, { access, tenant, record, now }) {
  return {
    subject: SUBJECTS[operation.domain].toAttributes(access, tenant),
    resource: operation.resource.toAttributes(record),
    environment: ENVIRONMENT.toAttributes(now),
  };
}

/** Reads an attribute from a context. Undefined when it has no value. */
export function readAttribute(context, path) {
  const [sourceName, name] = splitPath(path);
  const own = (object, key) =>
    object !== null && typeof object === 'object' && Object.hasOwn(object, key)
      ? object[key]
      : undefined;
  const source = own(context, sourceName);
  return name.startsWith(METADATA)
    ? own(own(source, 'metadata'), name.slice(METADATA.length))
    : own(source, name);
}
