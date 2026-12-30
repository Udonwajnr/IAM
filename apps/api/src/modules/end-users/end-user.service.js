import { isDeepStrictEqual } from 'node:util';
import { ERROR_CODES } from '@identityhub/shared';
import { normalizeEmail } from '../../lib/email.js';
import { conflictError, notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { translateEndUserConflicts } from './end-user-conflicts.js';

export function createEndUserService({ store, authorization }) {
  /** Authorizes a change to an end user, locks them, and returns the record. */
  async function authorizeEndUserChange(tx, { auth, organizationId, endUserId, permission }) {
    const access = await authorization.authorizeDataChange(tx, {
      auth,
      organizationId,
      permission,
    });
    const endUser = await tx.endUsers.findByIdForUpdate({ organizationId, endUserId });
    if (!endUser) throw notFoundError();
    await authorization.requirePolicies(tx, { access, action: permission, record: endUser });
    return endUser;
  }

  // Events name the fields that changed, never their values: they are personal
  // data, and events cannot be edited or deleted later.
  const record = (tx, { auth, organizationId, endUserId, eventType, metadata }) =>
    tx.auditEvents.record({
      auth,
      organizationId,
      eventType,
      resourceType: 'end_user',
      resourceId: endUserId,
      metadata,
    });

  /** With how they can sign in. One after another, as a transaction needs. */
  async function withDetails(repositories, endUser) {
    const owner = { organizationId: endUser.organizationId, endUserId: endUser.id };
    const identities = await repositories.endUserIdentities.findAll(owner);
    const hasSecondFactor = await repositories.endUserMfa.hasActive(owner);
    return { endUser, identities, hasSecondFactor };
  }

  async function changeStatus({ auth, organizationId, endUserId, from, to, eventType, message }) {
    return store.transaction(async (tx) => {
      const endUser = await authorizeEndUserChange(tx, {
        auth,
        organizationId,
        endUserId,
        permission: PERMISSIONS.END_USERS_SUSPEND,
      });
      if (endUser.status !== from) {
        throw conflictError(ERROR_CODES.INVALID_STATUS_CHANGE, message);
      }

      const updated = await tx.endUsers.updateStatus({ organizationId, endUserId, status: to });
      const metadata =
        to === 'SUSPENDED'
          ? {
              revokedSessions: await tx.endUserSessions.revokeForEndUser({
                organizationId,
                endUserId,
                reason: 'ACCOUNT_SUSPENDED',
              }),
            }
          : {};
      await record(tx, { auth, organizationId, endUserId, eventType, metadata });
      return withDetails(tx, updated);
    });
  }

  return {
    create({ auth, organizationId, fields }) {
      return translateEndUserConflicts(() =>
        store.transaction(async (tx) => {
          await authorization.authorizeDataChange(tx, {
            auth,
            organizationId,
            permission: PERMISSIONS.END_USERS_CREATE,
          });
          const endUser = await tx.endUsers.create({
            organizationId,
            fields: { ...fields, normalizedEmail: normalizeEmail(fields.email) },
          });
          await record(tx, {
            auth,
            organizationId,
            endUserId: endUser.id,
            eventType: AUDIT_EVENTS.END_USER_CREATED,
          });
          return { endUser, identities: [], hasSecondFactor: false };
        }),
      );
    },

    async list({ auth, organizationId, ...query }) {
      await authorization.authorize(store, {
        auth,
        organizationId,
        permission: PERMISSIONS.END_USERS_READ,
      });
      return store.endUsers.findPage({ organizationId, ...query });
    },

    async get({ auth, organizationId, endUserId }) {
      await authorization.authorize(store, {
        auth,
        organizationId,
        permission: PERMISSIONS.END_USERS_READ,
      });
      const endUser = await store.endUsers.findById({ organizationId, endUserId });
      if (!endUser) throw notFoundError();
      return withDetails(store, endUser);
    },

    update({ auth, organizationId, endUserId, changes }) {
      return translateEndUserConflicts(() =>
        store.transaction(async (tx) => {
          const before = await authorizeEndUserChange(tx, {
            auth,
            organizationId,
            endUserId,
            permission: PERMISSIONS.END_USERS_UPDATE,
          });
          const changedFields = Object.keys(changes).filter(
            (field) => !isDeepStrictEqual(changes[field], before[field]),
          );
          if (changedFields.length === 0) return withDetails(tx, before);

          const fields = { ...changes };
          // Verification belongs to one address or number, so a new one starts
          // unverified. Changing only the capitals in an email keeps it.
          const normalizedEmail = changes.email && normalizeEmail(changes.email);
          const isNewEmail = Boolean(normalizedEmail) && normalizedEmail !== before.normalizedEmail;
          if (isNewEmail) Object.assign(fields, { normalizedEmail, emailVerifiedAt: null });
          if (changedFields.includes('phoneNumber')) fields.phoneNumberVerifiedAt = null;

          const endUser = await tx.endUsers.updateFields({ organizationId, endUserId, fields });
          await record(tx, {
            auth,
            organizationId,
            endUserId,
            eventType: AUDIT_EVENTS.END_USER_UPDATED,
            metadata: { changedFields },
          });
          if (isNewEmail) {
            await record(tx, {
              auth,
              organizationId,
              endUserId,
              eventType: AUDIT_EVENTS.END_USER_EMAIL_CHANGED,
              metadata: { wasVerified: before.emailVerifiedAt !== null },
            });
          }
          return withDetails(tx, endUser);
        }),
      );
    },

    suspend: (input) =>
      changeStatus({
        ...input,
        from: 'ACTIVE',
        to: 'SUSPENDED',
        eventType: AUDIT_EVENTS.END_USER_SUSPENDED,
        message: 'This end user is already suspended.',
      }),

    /** Sessions that were revoked stay revoked. The person signs in again. */
    reactivate: (input) =>
      changeStatus({
        ...input,
        from: 'SUSPENDED',
        to: 'ACTIVE',
        eventType: AUDIT_EVENTS.END_USER_REACTIVATED,
        message: 'Only a suspended end user can be reactivated.',
      }),

    /**
     * For someone who has lost their authenticator and all recovery codes. Also
     * ends every session, in case it was not them who asked. Where a policy
     * requires a second factor, they set up a new one when they next sign in.
     */
    resetMfa({ auth, organizationId, endUserId }) {
      return store.transaction(async (tx) => {
        const owner = { organizationId, endUserId };
        const permission = PERMISSIONS.END_USERS_RESET_MFA;
        await authorizeEndUserChange(tx, { auth, ...owner, permission });
        if ((await tx.endUserMfa.disableAll(owner, new Date())) === 0) return;
        const reason = 'MFA_CHANGED';
        const revokedSessions = await tx.endUserSessions.revokeForEndUser({ ...owner, reason });
        const eventType = AUDIT_EVENTS.END_USER_MFA_RESET;
        await record(tx, { auth, ...owner, eventType, metadata: { revokedSessions } });
      });
    },

    /**
     * Keeps the record, and removes every way to use it. An administrator can
     * then add the same external account to a new end user.
     */
    remove({ auth, organizationId, endUserId }) {
      return store.transaction(async (tx) => {
        await authorizeEndUserChange(tx, {
          auth,
          organizationId,
          endUserId,
          permission: PERMISSIONS.END_USERS_DELETE,
        });
        const revokedSessions = await tx.endUserSessions.revokeForEndUser({
          organizationId,
          endUserId,
          reason: 'ACCOUNT_DELETED',
        });
        const removedIdentities = await tx.endUserIdentities.removeAllButSso({
          organizationId,
          endUserId,
        });
        const removedRoles = await tx.endUserRoles.removeAll({ organizationId, endUserId });
        await tx.endUsers.markDeleted({ organizationId, endUserId });
        await record(tx, {
          auth,
          organizationId,
          endUserId,
          eventType: AUDIT_EVENTS.END_USER_DEACTIVATED,
          metadata: { revokedSessions, removedIdentities, removedRoles },
        });
      });
    },
  };
}
