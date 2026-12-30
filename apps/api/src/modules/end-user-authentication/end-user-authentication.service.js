import { ERROR_CODES } from '@identityhub/shared';
import { AppError, notFoundError } from '../../lib/errors.js';
import { PROFILES_READ } from '../authorization/operations.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { LOCAL_PROVIDER } from '../authentication/local-provider.js';
import { checkPasswordLogin, invalidCredentialsError } from '../authentication/password-login.js';
import { translateEndUserConflicts } from '../end-users/end-user-conflicts.js';

/** In the words of RFC 8176. Add others only when they were really used. */
const PASSWORD = 'pwd';

/**
 * Registers and signs in the end users of one organization, through one of its
 * applications. Never touches administrative users or memberships.
 *
 * @param mfaSignIn The step after the password, for the same kind of session.
 */
export function createEndUserAuthenticationService({
  store,
  passwordHasher,
  passwordPolicy,
  sessionService,
  sessionDomain,
  mfaSignIn,
  applicationAuthorization,
}) {
  /** The same answer whether an application is missing, disabled or someone else's. */
  async function requireApplication(repositories, context) {
    if (!(await repositories.applications.findForSignIn(context))) throw notFoundError();
  }

  /**
   * An organization can require single sign-on. Checked before a password is
   * looked at, and again under the lock on the organization, which the change
   * of that rule waits for.
   */
  async function requirePasswordAllowed(repositories, { organizationId }) {
    if (await repositories.ssoPolicies.isPasswordAllowed({ organizationId })) return;
    throw new AppError({
      statusCode: 403,
      code: ERROR_CODES.SSO_REQUIRED,
      message: 'This organization requires single sign-on.',
    });
  }

  // The actor stays empty: it can only be an administrative user.
  const record = (repositories, { context, request, endUserId, eventType, metadata }) =>
    repositories.auditEvents.record({
      auth: { request },
      organizationId: context.organizationId,
      eventType,
      resourceType: 'end_user',
      resourceId: endUserId,
      metadata: { applicationId: context.applicationId, ...metadata },
    });

  return {
    /**
     * An email that is taken is always refused, also when its end user has no
     * password. The address is not verified, so anyone could have typed it.
     */
    async register({ context, email, password, profile, request }) {
      const { organizationId } = context;
      passwordPolicy.assertAcceptable({ password, email });
      await requireApplication(store, context);
      await requirePasswordAllowed(store, context);
      const passwordHash = await passwordHasher.hash(password);

      return translateEndUserConflicts(() =>
        store.transaction(async (tx) => {
          // Checked again under a lock, because the organization may have been
          // deactivated since.
          if (!(await tx.organizations.lockActiveShared(organizationId))) throw notFoundError();
          await requireApplication(tx, context);
          await requirePasswordAllowed(tx, context);

          const endUser = await tx.endUsers.create({
            organizationId,
            fields: { ...profile, email, normalizedEmail: email },
          });
          const identity = await tx.endUserIdentities.create({
            organizationId,
            endUserId: endUser.id,
            provider: LOCAL_PROVIDER,
            providerSubject: endUser.id,
          });
          await tx.endUserCredentials.create({
            organizationId,
            identityId: identity.id,
            passwordHash,
          });
          await record(tx, {
            context,
            request,
            endUserId: endUser.id,
            eventType: AUDIT_EVENTS.END_USER_REGISTERED,
          });
          return endUser;
        }),
      );
    },

    /**
     * Returns `{ endUser, tokens }`, or `{ challenge }` and no session when a
     * second factor is needed first.
     */
    async login({ context, email, password, needsMfa, request }) {
      const { organizationId } = context;
      await requireApplication(store, context);
      await requirePasswordAllowed(store, context);
      const account = await store.endUserCredentials.findForLogin({
        organizationId,
        normalizedEmail: email,
      });
      const { refusal, upgradedHash } = await checkPasswordLogin({
        passwordHasher,
        account,
        password,
      });

      if (refusal) {
        await record(store, {
          context,
          request,
          endUserId: account?.endUserId,
          eventType: AUDIT_EVENTS.END_USER_LOGIN_FAILED,
          metadata: { reason: refusal },
        });
        throw invalidCredentialsError();
      }

      const { endUserId, identityId, passwordHash } = account;
      return store.transaction(async (tx) => {
        // First, because it locks the account. Refused when the end user,
        // application or organization was deactivated, or the password removed,
        // while the password was checked.
        const owner = { ...context, endUserId };
        const isCurrent =
          (await sessionDomain.lockOwner(tx, owner)) &&
          (await tx.endUserCredentials.isCurrentHash({ organizationId, identityId, passwordHash }));
        if (!isCurrent) throw invalidCredentialsError();
        await requirePasswordAllowed(tx, context);

        if (upgradedHash) {
          await tx.endUserCredentials.replaceHash({
            organizationId,
            identityId,
            currentHash: passwordHash,
            newHash: upgradedHash,
          });
        }
        const authentication = { authenticatedAt: new Date(), authenticationMethods: [PASSWORD] };
        const challenge = await mfaSignIn.challenge(tx, {
          owner,
          authentication,
          isRequested: needsMfa,
          request,
        });
        if (challenge) return { challenge };

        const tokens = await sessionService.start(tx, { owner, request, authentication });
        await record(tx, {
          context,
          request,
          endUserId,
          eventType: AUDIT_EVENTS.END_USER_LOGIN_SUCCEEDED,
        });
        return { endUser: await tx.endUsers.findById({ organizationId, endUserId }), tokens };
      });
    },

    /** What they may do in this application now, whatever their token was issued with. */
    getAccess: ({ endUser }) => applicationAuthorization.getAccess(store, { endUser }),

    /** Anyone's own profile, and those of others where a policy allows it. */
    getProfile: ({ endUser, endUserId }) =>
      applicationAuthorization.authorizeOnResource(store, {
        endUser,
        action: PROFILES_READ,
        resourceId: endUserId,
      }),

    async refresh({ context, refreshToken, request }) {
      await requireApplication(store, context);
      return sessionService.refresh({ context, refreshToken, request });
    },
  };
}
