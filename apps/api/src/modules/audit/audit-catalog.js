import { AUDIT_EVENTS as E, END_USER_SESSION_EVENTS, USER_SESSION_EVENTS } from './audit-events.js';

export const ACTOR_TYPES = Object.freeze({
  /** An administrative user, from the control plane. */
  USER: 'USER',
  /** Someone who signs in to an application, from the data plane. */
  END_USER: 'END_USER',
  /** An OAuth client that acted for itself. */
  API_CLIENT: 'API_CLIENT',
  /** IdentityHub, or an operator at the command line. */
  SYSTEM: 'SYSTEM',
  /** Nobody proved who they are, as in a failed sign-in. */
  ANONYMOUS: 'ANONYMOUS',
});

export const CATEGORIES = Object.freeze([
  'AUTHENTICATION',
  'AUTHORIZATION',
  'ORGANIZATION',
  'MEMBERSHIP',
  'IDENTITY',
  'APPLICATION',
  'SESSION',
  'TOKEN',
  'OAUTH',
  'OIDC',
  'SSO',
  'MFA',
  'SECURITY',
]);

export const OUTCOMES = Object.freeze({
  SUCCESS: 'SUCCESS',
  /** It was tried and did not work. */
  FAILURE: 'FAILURE',
  /** It was refused by a rule or by a person. */
  DENIED: 'DENIED',
});

export const SEVERITIES = Object.freeze({
  /** Routine. */
  INFO: 'INFO',
  /** Changes who can do what, or how people sign in. */
  NOTICE: 'NOTICE',
  /** Refused or failed. One is normal, many are not. */
  WARNING: 'WARNING',
  /** Hardly ever happens without an attack or a serious fault. */
  CRITICAL: 'CRITICAL',
});

const { USER, END_USER, API_CLIENT, SYSTEM, ANONYMOUS } = ACTOR_TYPES;
const { SUCCESS, FAILURE, DENIED } = OUTCOMES;
const { INFO, NOTICE, WARNING, CRITICAL } = SEVERITIES;

/** Classifies several events of one category. The rest of a line are exceptions. */
const group = (category, defaults, events) =>
  Object.entries(events).map(([eventType, exceptions]) => [
    eventType,
    Object.freeze({
      category,
      outcome: SUCCESS,
      severity: INFO,
      actor: USER,
      ...defaults,
      ...exceptions,
    }),
  ]);

const refused = { outcome: FAILURE, severity: WARNING };

const sessionEvents = (events, actor) => [
  ...group(
    'SESSION',
    { actor },
    {
      [events.CREATED]: {},
      [events.REVOKED]: {},
      [events.ALL_REVOKED]: { severity: NOTICE },
      [events.EXPIRED]: { actor: SYSTEM },
    },
  ),
  ...group(
    'TOKEN',
    { actor },
    {
      [events.TOKEN_ROTATED]: {},
      [events.TOKEN_REUSED]: { outcome: DENIED, severity: CRITICAL, actor: ANONYMOUS },
      [events.TOKEN_FAMILY_REVOKED]: { severity: WARNING, actor: SYSTEM },
      [events.REFRESH_REJECTED]: { ...refused, actor: ANONYMOUS },
    },
  ),
];

/**
 * What every event means: its category, outcome and severity, and who acts when
 * the caller does not say. An event that is missing here cannot be recorded, so
 * a new one has to be classified on purpose. `outcome` can be overridden by
 * events that report a result.
 */
export const AUDIT_CATALOG = Object.freeze(
  Object.fromEntries([
    ...group(
      'ORGANIZATION',
      { severity: NOTICE },
      {
        [E.ORGANIZATION_CREATED]: {},
        [E.ORGANIZATION_UPDATED]: {},
        [E.ORGANIZATION_DEACTIVATED]: { severity: WARNING },
      },
    ),
    ...group(
      'MEMBERSHIP',
      { severity: NOTICE },
      {
        [E.MEMBERSHIP_SUSPENDED]: {},
        [E.MEMBERSHIP_REACTIVATED]: {},
        [E.MEMBERSHIP_REMOVED]: {},
        [E.INVITATION_CREATED]: {},
        [E.INVITATION_RESENT]: { severity: INFO },
        [E.INVITATION_REVOKED]: {},
        [E.INVITATION_ACCEPTED]: {},
      },
    ),
    ...group(
      'AUTHORIZATION',
      { severity: NOTICE },
      {
        [E.MEMBERSHIP_ROLES_CHANGED]: {},
        [E.MEMBERSHIP_ROLE_ASSIGNED]: {},
        [E.MEMBERSHIP_ROLE_REMOVED]: {},
        [E.ROLE_CREATED]: {},
        [E.ROLE_UPDATED]: {},
        [E.ROLE_DELETED]: {},
        [E.ROLE_PERMISSIONS_CHANGED]: {},
        [E.AUTHORIZATION_DENIED]: { outcome: DENIED, severity: WARNING },
        [E.APPLICATION_ROLE_CREATED]: {},
        [E.APPLICATION_ROLE_UPDATED]: {},
        [E.APPLICATION_ROLE_DELETED]: {},
        [E.APPLICATION_ROLE_PERMISSIONS_CHANGED]: {},
        [E.APPLICATION_PERMISSION_CREATED]: {},
        [E.APPLICATION_PERMISSION_UPDATED]: {},
        [E.APPLICATION_PERMISSION_DELETED]: {},
        [E.END_USER_ROLE_ASSIGNED]: {},
        [E.END_USER_ROLE_REMOVED]: {},
        [E.POLICY_CREATED]: {},
        [E.POLICY_UPDATED]: {},
        [E.POLICY_VALIDATED]: { severity: INFO },
        [E.POLICY_ACTIVATED]: { severity: WARNING },
        [E.POLICY_DISABLED]: { severity: WARNING },
        [E.POLICY_DELETED]: {},
      },
    ),
    ...group(
      'APPLICATION',
      { severity: NOTICE },
      {
        [E.APPLICATION_REGISTERED]: {},
        [E.APPLICATION_UPDATED]: { severity: INFO },
        [E.APPLICATION_OAUTH_UPDATED]: {},
        [E.APPLICATION_SECRET_GENERATED]: {},
        [E.APPLICATION_SECRET_ROTATED]: {},
        [E.APPLICATION_SECRET_REVOKED]: {},
        [E.APPLICATION_DISABLED]: { severity: WARNING },
        [E.APPLICATION_ENABLED]: {},
      },
    ),
    ...group(
      'OAUTH',
      { actor: END_USER },
      {
        [E.OAUTH_SCOPE_CREATED]: { actor: USER, severity: NOTICE },
        [E.OAUTH_SCOPE_UPDATED]: { actor: USER, severity: NOTICE },
        [E.OAUTH_SCOPE_DELETED]: { actor: USER, severity: NOTICE },
        [E.OAUTH_AUTHORIZATION_REQUESTED]: { actor: ANONYMOUS },
        [E.OAUTH_AUTHORIZATION_REJECTED]: { ...refused, actor: ANONYMOUS },
        [E.OAUTH_CONSENT_GRANTED]: {},
        [E.OAUTH_CONSENT_DENIED]: { outcome: DENIED },
        [E.OAUTH_CONSENT_REVOKED]: {},
        [E.OAUTH_CODE_ISSUED]: {},
        [E.OAUTH_CODE_REUSED]: { outcome: DENIED, severity: CRITICAL, actor: API_CLIENT },
        [E.OAUTH_TOKEN_ISSUED]: { actor: API_CLIENT },
        [E.OAUTH_TOKEN_REJECTED]: { ...refused, actor: API_CLIENT },
        [E.OAUTH_TOKEN_REVOKED]: { actor: API_CLIENT },
        [E.OAUTH_CLIENT_AUTHENTICATION_FAILED]: { ...refused, actor: ANONYMOUS },
      },
    ),
    ...group(
      'OIDC',
      { actor: API_CLIENT },
      {
        [E.OIDC_ID_TOKEN_ISSUED]: {},
        [E.OIDC_USERINFO_RETURNED]: {},
        [E.OIDC_USERINFO_REJECTED]: refused,
      },
    ),
    ...group(
      'SSO',
      { severity: NOTICE },
      {
        [E.SSO_CONNECTION_CREATED]: {},
        [E.SSO_CONNECTION_UPDATED]: {},
        [E.SSO_CONNECTION_TESTED]: { severity: INFO },
        [E.SSO_CONNECTION_ACTIVATED]: { severity: WARNING },
        [E.SSO_CONNECTION_DISABLED]: { severity: WARNING },
        [E.SSO_CONNECTION_DELETED]: { severity: WARNING },
        [E.SSO_POLICY_UPDATED]: { severity: WARNING },
        [E.SSO_LOGIN_STARTED]: { severity: INFO, actor: ANONYMOUS },
        [E.SSO_LOGIN_FAILED]: { ...refused, actor: ANONYMOUS },
        [E.DOMAIN_ADDED]: {},
        [E.DOMAIN_VERIFIED]: {},
        [E.DOMAIN_VERIFICATION_FAILED]: refused,
        [E.DOMAIN_UPDATED]: {},
        [E.DOMAIN_REMOVED]: {},
      },
    ),
    ...group(
      'SECURITY',
      { severity: NOTICE },
      {
        [E.SIGNING_KEY_ACTIVATED]: { actor: SYSTEM },
        [E.SIGNING_KEY_ROTATED]: { actor: SYSTEM },
        [E.AUDIT_LOG_EXPORTED]: {},
        [E.SECURITY_ALERT_RAISED]: { severity: WARNING, actor: SYSTEM },
        [E.SECURITY_ALERT_ACKNOWLEDGED]: { severity: INFO },
        [E.SECURITY_ALERT_RESOLVED]: {},
      },
    ),
    ...group(
      'IDENTITY',
      { severity: NOTICE },
      {
        [E.USER_CREATED]: { actor: SYSTEM },
        [E.USER_SUSPENDED]: { actor: SYSTEM },
        [E.USER_REACTIVATED]: { actor: SYSTEM },
        [E.USER_PROFILE_UPDATED]: { severity: INFO },
        [E.END_USER_REGISTERED]: { severity: INFO, actor: END_USER },
        [E.END_USER_PROVISIONED]: { severity: INFO, actor: SYSTEM },
        [E.END_USER_CREATED]: {},
        [E.END_USER_UPDATED]: { severity: INFO, actor: SYSTEM },
        [E.END_USER_EMAIL_CHANGED]: {},
        [E.END_USER_SUSPENDED]: {},
        [E.END_USER_REACTIVATED]: {},
        [E.END_USER_DEACTIVATED]: { severity: WARNING },
        [E.END_USER_IDENTITY_ADDED]: {},
        [E.END_USER_IDENTITY_REMOVED]: {},
      },
    ),
    ...group(
      'AUTHENTICATION',
      {},
      {
        [E.USER_PASSWORD_SET]: { severity: NOTICE, actor: SYSTEM },
        [E.USER_PASSWORD_CHANGED]: { severity: NOTICE },
        [E.USER_PASSWORD_CHANGE_FAILED]: refused,
        [E.USER_LOGIN_SUCCEEDED]: {},
        [E.USER_LOGIN_FAILED]: { ...refused, actor: ANONYMOUS },
        [E.END_USER_LOGIN_SUCCEEDED]: { actor: END_USER },
        [E.END_USER_LOGIN_FAILED]: { ...refused, actor: ANONYMOUS },
      },
    ),
    ...group(
      'MFA',
      { severity: NOTICE },
      {
        [E.MFA_POLICY_UPDATED]: { severity: WARNING },
        // The password was right, which a thief can also manage.
        [E.USER_MFA_CHALLENGED]: { severity: INFO, actor: ANONYMOUS },
        [E.USER_MFA_FAILED]: { ...refused, actor: ANONYMOUS },
        [E.USER_MFA_ENROLLMENT_STARTED]: { severity: INFO, actor: ANONYMOUS },
        [E.USER_MFA_ENROLLED]: {},
        [E.USER_MFA_DISABLED]: { severity: WARNING },
        [E.USER_MFA_RECOVERY_CODES_REPLACED]: {},
        [E.USER_MFA_RESET]: { severity: WARNING, actor: SYSTEM },
        [E.USER_STEP_UP_STARTED]: { severity: INFO },
        [E.USER_STEP_UP_SUCCEEDED]: { severity: INFO },
        [E.USER_STEP_UP_FAILED]: refused,
        [E.END_USER_MFA_CHALLENGED]: { severity: INFO, actor: ANONYMOUS },
        [E.END_USER_MFA_FAILED]: { ...refused, actor: ANONYMOUS },
        [E.END_USER_MFA_ENROLLMENT_STARTED]: { severity: INFO, actor: END_USER },
        [E.END_USER_MFA_ENROLLED]: { actor: END_USER },
        [E.END_USER_MFA_DISABLED]: { severity: WARNING, actor: END_USER },
        [E.END_USER_MFA_RECOVERY_CODES_REPLACED]: { actor: END_USER },
        [E.END_USER_MFA_RESET]: { severity: WARNING },
        [E.END_USER_STEP_UP_STARTED]: { severity: INFO, actor: END_USER },
        [E.END_USER_STEP_UP_SUCCEEDED]: { severity: INFO, actor: END_USER },
        [E.END_USER_STEP_UP_FAILED]: { ...refused, actor: END_USER },
      },
    ),
    ...sessionEvents(USER_SESSION_EVENTS, USER),
    ...sessionEvents(END_USER_SESSION_EVENTS, END_USER),
  ]),
);
