import { ERROR_CODES } from '@identityhub/shared';
import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { conflictError, notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';

/**
 * Account administration by an operator of the installation, through the command
 * line. There is no public registration for administrative users.
 */
export function createUserAccountService({ store, passwordHasher, passwordPolicy }) {
  const record = (tx, { userId, eventType, metadata }) =>
    tx.auditEvents.record({
      auth: { request: {} },
      eventType,
      resourceType: 'user',
      resourceId: userId,
      metadata: { source: 'command-line', ...metadata },
    });

  async function findUser(tx, email) {
    const user = await tx.users.findByEmailForUpdate(email);
    if (!user) throw notFoundError();
    return user;
  }

  function changeStatus({ email, status, eventType, message }) {
    return store.transaction(async (tx) => {
      const user = await findUser(tx, email);
      if (user.status === status) {
        throw conflictError(ERROR_CODES.INVALID_STATUS_CHANGE, message);
      }
      await tx.users.updateStatus({ id: user.id, status });
      const revokedSessions =
        status === 'SUSPENDED'
          ? await tx.sessions.revokeForUser({ userId: user.id, reason: 'ACCOUNT_SUSPENDED' })
          : undefined;
      await record(tx, { userId: user.id, eventType, metadata: { revokedSessions } });
      return { userId: user.id };
    });
  }

  return {
    async create({ email, name, password, isEmailVerified }) {
      passwordPolicy.assertAcceptable({ password, email });
      const passwordHash = await passwordHasher.hash(password);
      try {
        return await store.transaction(async (tx) => {
          const { id: userId } = await tx.users.create({ email, name, isEmailVerified });
          await tx.userCredentials.setPassword({ userId, passwordHash });
          await record(tx, { userId, eventType: AUDIT_EVENTS.USER_CREATED });
          return { userId };
        });
      } catch (err) {
        if (isUniqueViolation(err, 'users_normalized_email_key')) {
          throw conflictError(
            ERROR_CODES.EMAIL_TAKEN,
            'An account with this email address already exists.',
            err,
          );
        }
        throw err;
      }
    },

    /**
     * Also ends all sessions and unfinished sign-ins: whoever knew the old
     * password may be in one.
     */
    async setPassword({ email, password }) {
      passwordPolicy.assertAcceptable({ password, email });
      const passwordHash = await passwordHasher.hash(password);
      return store.transaction(async (tx) => {
        const user = await findUser(tx, email);
        await tx.userCredentials.setPassword({ userId: user.id, passwordHash });
        const revokedSessions = await tx.sessions.revokeForUser({
          userId: user.id,
          reason: 'PASSWORD_CHANGED',
        });
        await record(tx, {
          userId: user.id,
          eventType: AUDIT_EVENTS.USER_PASSWORD_SET,
          metadata: { revokedSessions },
        });
        return { userId: user.id };
      });
    },

    /**
     * For someone who has lost their authenticator and all recovery codes. An
     * operator must first make sure who is asking.
     */
    resetMfa: ({ email }) =>
      store.transaction(async (tx) => {
        const { id: userId } = await findUser(tx, email);
        if ((await tx.userMfa.disableAll({ userId }, new Date())) === 0) {
          throw conflictError(ERROR_CODES.MFA_NOT_SET_UP, 'This account has no second factor.');
        }
        const revokedSessions = await tx.sessions.revokeForUser({ userId, reason: 'MFA_CHANGED' });
        const eventType = AUDIT_EVENTS.USER_MFA_RESET;
        await record(tx, { userId, eventType, metadata: { revokedSessions } });
        return { userId };
      }),

    suspend: ({ email }) =>
      changeStatus({
        email,
        status: 'SUSPENDED',
        eventType: AUDIT_EVENTS.USER_SUSPENDED,
        message: 'This account is already suspended.',
      }),

    /** Ended sessions stay ended. The person signs in again. */
    reactivate: ({ email }) =>
      changeStatus({
        email,
        status: 'ACTIVE',
        eventType: AUDIT_EVENTS.USER_REACTIVATED,
        message: 'This account is not suspended.',
      }),
  };
}
