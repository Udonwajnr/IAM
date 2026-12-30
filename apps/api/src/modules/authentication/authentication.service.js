import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { checkPasswordLogin, invalidCredentialsError } from './password-login.js';

/** Signs in administrative users. End users have their own service. */
/**
 * @param mfaSignIn The step after the password, from `createMfaSignInService`.
 */
export function createAuthenticationService({ store, passwordHasher, sessionService, mfaSignIn }) {
  return {
    /**
     * Needs no organization. A user may belong to several or to none yet, and
     * access to each is decided from the membership on every request.
     *
     * Returns `{ user, tokens }`, or `{ challenge }` and no session when a second
     * factor is needed first.
     */
    async login({ email, password, request }) {
      const account = await store.userCredentials.findForLogin(email);
      const { refusal, upgradedHash } = await checkPasswordLogin({
        passwordHasher,
        account,
        password,
      });

      if (refusal) {
        await store.auditEvents.record({
          auth: { request },
          eventType: AUDIT_EVENTS.USER_LOGIN_FAILED,
          resourceType: 'user',
          resourceId: account?.userId,
          metadata: { reason: refusal },
        });
        throw invalidCredentialsError();
      }

      const { userId, identityId, passwordHash } = account;
      return store.transaction(async (tx) => {
        // First, because it locks the account. Refused when the account was
        // suspended, or its password changed, while the password was checked.
        const isCurrent =
          (await tx.users.lockActiveShared(userId)) &&
          (await tx.userCredentials.isCurrentHash({ identityId, passwordHash }));
        if (!isCurrent) throw invalidCredentialsError();

        if (upgradedHash) {
          await tx.userCredentials.replaceHash({
            identityId,
            currentHash: passwordHash,
            newHash: upgradedHash,
          });
        }
        await tx.userCredentials.markUsed(identityId);

        const authentication = { authenticatedAt: new Date(), authenticationMethods: ['pwd'] };
        const challenge = await mfaSignIn.challenge(tx, {
          owner: { userId },
          authentication,
          request,
        });
        if (challenge) return { challenge };

        const tokens = await sessionService.start(tx, {
          owner: { userId },
          request,
          authentication,
        });
        await tx.auditEvents.record({
          auth: { userId, request },
          eventType: AUDIT_EVENTS.USER_LOGIN_SUCCEEDED,
          resourceType: 'user',
          resourceId: userId,
        });
        return { user: await tx.users.findAccount(userId), tokens };
      });
    },
  };
}
