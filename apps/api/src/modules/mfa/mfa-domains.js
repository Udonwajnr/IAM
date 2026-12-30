import { AUDIT_EVENTS } from '../audit/audit-events.js';

/**
 * The two kinds of accounts that can have a second factor. Every service is
 * built for exactly one of them, as with sessions (see session-domains.js).
 *
 * - `ownerOf` gives the columns that say whose factor it is. All of them are
 *   part of every query.
 * - `secretContextOf` ties an encrypted secret to its account and its domain, so
 *   that one copied to another account cannot be read there.
 * - `sessionOwnerOf` gives the owner of the session that follows a challenge.
 * - `canContinue` tells, under the locks of the sign-in, whether the way that
 *   the first factor was given is still allowed.
 */
export const userMfa = {
  events: {
    CHALLENGED: AUDIT_EVENTS.USER_MFA_CHALLENGED,
    FAILED: AUDIT_EVENTS.USER_MFA_FAILED,
    ENROLLMENT_STARTED: AUDIT_EVENTS.USER_MFA_ENROLLMENT_STARTED,
    ENROLLED: AUDIT_EVENTS.USER_MFA_ENROLLED,
    DISABLED: AUDIT_EVENTS.USER_MFA_DISABLED,
    RECOVERY_CODES_REPLACED: AUDIT_EVENTS.USER_MFA_RECOVERY_CODES_REPLACED,
    STEP_UP_STARTED: AUDIT_EVENTS.USER_STEP_UP_STARTED,
    STEP_UP_SUCCEEDED: AUDIT_EVENTS.USER_STEP_UP_SUCCEEDED,
    STEP_UP_FAILED: AUDIT_EVENTS.USER_STEP_UP_FAILED,
    LOGIN_SUCCEEDED: AUDIT_EVENTS.USER_LOGIN_SUCCEEDED,
  },
  repository: (store) => store.userMfa,
  ownerOf: ({ userId }) => ({ userId }),
  sessionOwnerOf: ({ userId }) => ({ userId }),
  secretContextOf: ({ id, userId }) => `user-mfa-factor:${userId}:${id}`,
  isRequired: (tx, { userId }) => tx.mfaPolicies.isRequiredForUser({ userId }),
  canContinue: async () => true,
  mfaSourceFields: {},
  authenticationOf: () => ({}),
  findAccount: (tx, { userId }) => tx.users.findAccount(userId),
  issuerOf: async () => 'IdentityHub',
  /** The actor only once they have proved who they are: a password can be stolen. */
  auditFieldsOf: ({ userId }, { isActorKnown }) => ({
    actorUserId: isActorKnown ? userId : undefined,
    resourceType: 'user',
    resourceId: userId,
  }),
};

export const endUserMfa = {
  events: {
    CHALLENGED: AUDIT_EVENTS.END_USER_MFA_CHALLENGED,
    FAILED: AUDIT_EVENTS.END_USER_MFA_FAILED,
    ENROLLMENT_STARTED: AUDIT_EVENTS.END_USER_MFA_ENROLLMENT_STARTED,
    ENROLLED: AUDIT_EVENTS.END_USER_MFA_ENROLLED,
    DISABLED: AUDIT_EVENTS.END_USER_MFA_DISABLED,
    RECOVERY_CODES_REPLACED: AUDIT_EVENTS.END_USER_MFA_RECOVERY_CODES_REPLACED,
    STEP_UP_STARTED: AUDIT_EVENTS.END_USER_STEP_UP_STARTED,
    STEP_UP_SUCCEEDED: AUDIT_EVENTS.END_USER_STEP_UP_SUCCEEDED,
    STEP_UP_FAILED: AUDIT_EVENTS.END_USER_STEP_UP_FAILED,
    LOGIN_SUCCEEDED: AUDIT_EVENTS.END_USER_LOGIN_SUCCEEDED,
  },
  repository: (store) => store.endUserMfa,
  ownerOf: ({ organizationId, endUserId }) => ({ organizationId, endUserId }),
  sessionOwnerOf: ({ organizationId, endUserId, applicationId }) => ({
    organizationId,
    endUserId,
    applicationId,
  }),
  secretContextOf: ({ id, organizationId, endUserId }) =>
    `end-user-mfa-factor:${organizationId}:${endUserId}:${id}`,
  isRequired: (tx, { organizationId, applicationId }) =>
    tx.mfaPolicies.isRequiredForEndUser({ organizationId, applicationId }),
  /** Requiring single sign-on, or disabling a connection, also ends challenges. */
  canContinue: async (tx, { organizationId, ssoConnectionId }) =>
    ssoConnectionId
      ? (await tx.ssoConnections.findUsable({ organizationId, connectionId: ssoConnectionId })) !==
        null
      : tx.ssoPolicies.isPasswordAllowed({ organizationId }),
  mfaSourceFields: { mfaSource: 'IDENTITYHUB' },
  authenticationOf: ({ ssoConnectionId }) => ({ ssoConnectionId, mfaSource: 'IDENTITYHUB' }),
  findAccount: (tx, { organizationId, endUserId }) =>
    tx.endUsers.findById({ organizationId, endUserId }),
  /** The app shows it above the code. End users know the organization, not us. */
  issuerOf: async (tx, { organizationId }) =>
    (await tx.organizations.findActiveById(organizationId)).name,
  // The actor stays empty: it can only be an administrative user.
  auditFieldsOf: ({ organizationId, endUserId, applicationId }) => ({
    organizationId,
    resourceType: 'end_user',
    resourceId: endUserId,
    metadata: { applicationId },
  }),
};
