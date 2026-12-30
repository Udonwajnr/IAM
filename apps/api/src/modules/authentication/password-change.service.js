import { invalidCredentialsError } from './password-login.js';
import { validationError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';

/**
 * Changing one's own password, for administrative users. Needs the current
 * password and, like every change to how someone signs in, a recent proof: with
 * the second factor when there is one.
 */
export function createPasswordChangeService({ store, passwordHasher, passwordPolicy, stepUp }) {
  return {
    async change({ auth, currentPassword, newPassword }) {
      const { userId, sessionId, normalizedEmail } = auth;
      const owner = { userId };
      await stepUp.requireRecent(store, { owner, sessionId });
      passwordPolicy.assertAcceptable({
        password: newPassword,
        email: normalizedEmail,
        path: 'newPassword',
      });
      const event = { auth, resourceType: 'user', resourceId: userId };
      const account = await store.userCredentials.findForLogin(normalizedEmail);
      // Slow on purpose, so not while anything is locked.
      const { isValid } = await passwordHasher.verify(currentPassword, account?.passwordHash);
      if (!isValid || !account?.passwordHash) {
        await store.auditEvents.record({
          ...event,
          eventType: AUDIT_EVENTS.USER_PASSWORD_CHANGE_FAILED,
          metadata: { reason: 'WRONG_PASSWORD' },
        });
        throw validationError([
          { path: 'currentPassword', message: 'This is not your current password' },
        ]);
      }
      const passwordHash = await passwordHasher.hash(newPassword);

      await store.transaction(async (tx) => {
        // Refused when the account was suspended, or its password changed, meanwhile.
        const isCurrent =
          (await tx.users.findByEmailForUpdate(normalizedEmail))?.status === 'ACTIVE' &&
          (await tx.userCredentials.isCurrentHash({
            identityId: account.identityId,
            passwordHash: account.passwordHash,
          }));
        if (!isCurrent) throw invalidCredentialsError();
        await stepUp.requireRecent(tx, { owner, sessionId });
        await tx.userCredentials.setPassword({ userId, passwordHash });
        // Whoever knew the old password may be in one of them.
        const revokedSessions = await tx.sessions.revokeOthers({
          owner,
          exceptId: sessionId,
          reason: 'PASSWORD_CHANGED',
        });
        await tx.sessions.endPendingSignIns({ userId });
        await tx.auditEvents.record({
          ...event,
          eventType: AUDIT_EVENTS.USER_PASSWORD_CHANGED,
          metadata: { revokedSessions },
        });
      });
    },
  };
}
