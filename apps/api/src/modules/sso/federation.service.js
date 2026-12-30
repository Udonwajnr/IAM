import { ERROR_CODES } from '@identityhub/shared';
import { AppError, conflictError } from '../../lib/errors.js';
import { hashToken } from '../../lib/tokens.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { browserSessions } from '../sessions/session-domains.js';
import { ExpiredSignInError } from '../oauth/oauth-errors.js';
import { isProvisioningRace, resolveAccount } from './account-resolution.js';
import { describeMethods, hasTrustedMfa } from './mfa-evidence.js';
import { FederationError } from './federation-error.js';
import { isRecentEnough } from './sign-in-time.js';

/** What the sign-in page may say. Everything else is a general failure. */
const PROBLEMS = {
  NO_ACCOUNT: 'NO_ACCESS',
  ACCOUNT_DELETED: 'NO_ACCESS',
  ACCOUNT_SUSPENDED: 'NO_ACCESS',
  ACCOUNT_INACTIVE: 'NO_ACCESS',
  EMAIL_IN_USE: 'NO_ACCESS',
  EMAIL_MISSING: 'NO_ACCESS',
  NOT_RECENT: 'NOT_RECENT',
};
const problemOf = (reason) => PROBLEMS[reason] ?? 'FAILED';

const domainOf = (email) => email?.slice(email.lastIndexOf('@') + 1);

/**
 * Signs people in at the authorization server through the identity provider of
 * their organization. It takes the place of the password, and of nothing else:
 * sessions, consent, codes and tokens work as after any other sign-in.
 *
 * Two values must agree before anyone is signed in. The transaction shows that
 * an answer belongs to a request from here, and the browser cookie that it
 * comes back to the browser that made it.
 *
 * @param providers `{ OIDC, SAML }`, each with `start` and `finish`.
 * @param mfaSignIn The step after it, when the provider has not shown a second
 *   factor that its connection trusts.
 * @param authorizationService Knows the authorization request that is waiting.
 */
export function createFederationService({
  store,
  transactions,
  providers,
  authorizationService,
  browserSessionService,
  mfaSignIn,
  logger,
}) {
  const record = (repositories, { context, request, eventType, metadata }) =>
    repositories.auditEvents.record({
      auth: { request },
      organizationId: context.organizationId,
      eventType,
      resourceType: 'sso_connection',
      resourceId: context.connectionId,
      metadata: { applicationId: context.applicationId, ...metadata },
    });

  /** Runs a step. A refusal is recorded, and becomes a problem to show. */
  async function attempt({ context, request }, step) {
    try {
      return { value: await step() };
    } catch (err) {
      if (!(err instanceof FederationError)) throw err;
      const { reason, details, cause } = err;
      if (cause) logger.warn({ reason, err: cause }, 'Single sign-on was refused');
      await record(store, {
        context,
        request,
        eventType: AUDIT_EVENTS.SSO_LOGIN_FAILED,
        metadata: { ...details, reason },
      });
      return { problem: problemOf(reason) };
    }
  }

  /** The domain decides when it leads somewhere, and otherwise the default. */
  async function chooseConnection({ organizationId, email }) {
    const domain = domainOf(email);
    const byDomain =
      domain && (await store.ssoConnections.findByDomain({ organizationId, domain }));
    if (byDomain) return byDomain;
    const { defaultConnection } = await store.ssoPolicies.findWaysToSignIn({ organizationId });
    return (
      defaultConnection &&
      store.ssoConnections.findUsable({ organizationId, connectionId: defaultConnection.id })
    );
  }

  /** The active connection of a transaction. It may have changed since. */
  async function loadConnection({ organizationId, connectionId, issuer }) {
    const connection = await store.ssoConnections.findUsable({ organizationId, connectionId });
    if (!connection || connection.issuer !== issuer) {
      throw new FederationError('CONNECTION_NOT_ACTIVE');
    }
    return connection;
  }

  /** The transaction, if it was started for this connection. */
  async function takeTransaction({ state, connectionId, protocol }) {
    const transaction = state && (await transactions.take(state));
    if (!transaction) throw new ExpiredSignInError();
    const { context } = transaction;
    if (context.connectionId !== connectionId || context.protocol !== protocol) {
      throw new ExpiredSignInError();
    }
    return transaction;
  }

  /** Verifies the answer of a provider, before anything is done with it. */
  const verify = ({ transaction, request, ...answer }) =>
    attempt({ context: transaction.context, request }, async () => {
      const { context, checks, startedAt } = transaction;
      const connection = await loadConnection(context);
      return providers[context.protocol].finish(connection, { ...answer, checks, startedAt });
    });

  /**
   * The authorization request that waits in this browser. Without it, someone
   * could send their own answer to another person, who would then be signed in
   * as them (login CSRF).
   */
  async function loadInteraction({ transaction, browserToken, request }) {
    const { context, interactionId } = transaction;
    try {
      if (!browserToken || hashToken(browserToken) !== transaction.browserHash) {
        throw new ExpiredSignInError();
      }
      return await authorizationService.loadInteraction({ id: interactionId, browserToken });
    } catch (err) {
      if (err instanceof AppError && err.statusCode !== 404) throw err;
      await record(store, {
        context,
        request,
        eventType: AUDIT_EVENTS.SSO_LOGIN_FAILED,
        metadata: { reason: 'BROWSER_OR_REQUEST_UNKNOWN' },
      });
      throw new ExpiredSignInError();
    }
  }

  /** Finds or creates the end user, and starts their session. */
  function startSession({ context, external, needsMfa, request }) {
    const { organizationId, applicationId, connectionId } = context;
    return store.transaction(async (tx) => {
      // Held until the end. Changes to the connection wait for it, so none can
      // be disabled between this look at it and the new session.
      if (!(await tx.organizations.lockActiveShared(organizationId))) {
        throw new FederationError('ACCOUNT_INACTIVE');
      }
      const connection = await tx.ssoConnections.findUsable({ organizationId, connectionId });
      if (connection?.issuer !== external.issuer) {
        throw new FederationError('CONNECTION_NOT_ACTIVE');
      }
      const { endUserId, identityId, ignored } = await resolveAccount(tx, {
        connection,
        external,
        applicationId,
        request,
      });
      const { authenticatedAt, contextClass } = external;
      const isMfaTrusted = hasTrustedMfa(connection, external);
      const authenticationMethods = describeMethods(external.authenticationMethods, isMfaTrusted);
      const owner = { organizationId, applicationId, endUserId };
      const authentication = {
        authenticatedAt,
        authenticationMethods,
        ssoConnectionId: connectionId,
      };
      if (!(await browserSessions.lockOwner(tx, owner))) {
        throw new FederationError('ACCOUNT_INACTIVE', { details: { endUserId } });
      }
      const endUser = await tx.endUsers.findById({ organizationId, endUserId });
      const challenge =
        !isMfaTrusted &&
        (await mfaSignIn.challenge(tx, {
          owner,
          authentication,
          isRequested: needsMfa,
          request,
        }));
      if (challenge) return { endUser, challenge };

      const tokens = await browserSessionService.start(tx, {
        owner,
        request,
        authentication: {
          ...authentication,
          ...(isMfaTrusted && {
            mfaVerifiedAt: authenticatedAt ?? new Date(),
            mfaSource: 'IDENTITY_PROVIDER',
          }),
        },
      });
      await tx.auditEvents.record({
        auth: { request },
        organizationId,
        eventType: AUDIT_EVENTS.END_USER_LOGIN_SUCCEEDED,
        resourceType: 'end_user',
        resourceId: endUserId,
        metadata: {
          applicationId,
          ssoConnectionId: connectionId,
          identityId,
          authenticationMethods,
          isMfaTrusted,
          ...(contextClass && { contextClass }),
          ...(ignored.length > 0 && { ignoredAttributes: ignored }),
        },
      });
      return { endUser, tokens };
    });
  }

  /**
   * Two first sign-ins of one person can meet. The second fails on what the
   * first has just created, and finds the account when it tries again.
   */
  async function startSessionOnce(input) {
    try {
      return await startSession(input);
    } catch (err) {
      if (!isProvisioningRace(err) && err.reason !== 'EMAIL_IN_USE') throw err;
      return startSession(input);
    }
  }

  /**
   * Signs in the person whom a provider vouched for, and continues with the
   * authorization request.
   *
   * @param outcome From `verify`.
   */
  async function complete({ transaction, outcome, browserToken, readSignIn, request }) {
    const { context } = transaction;
    const interaction = await loadInteraction({ transaction, browserToken, request });
    const { applicationId, signedInAfter, needsMfa } = interaction.pending;

    let { problem, value: signedIn } = outcome;
    if (!problem) {
      ({ problem, value: signedIn } = await attempt({ context, request }, () => {
        const external = outcome.value;
        if (!isRecentEnough(external.authenticatedAt, signedInAfter)) {
          throw new FederationError('NOT_RECENT');
        }
        return startSessionOnce({ context, external, needsMfa, request });
      }));
    }
    if (problem) {
      await authorizationService.setProblem(interaction, problem);
      return { interactionId: interaction.id };
    }

    const { endUser, tokens, challenge } = signedIn;
    if (challenge) {
      await authorizationService.setChallenge(interaction, { challenge, isBySso: true });
      return { interactionId: interaction.id };
    }
    const next = await authorizationService.completeSso({
      interaction,
      session: tokens.session,
      endUser,
      signInToken: tokens.cookieToken,
      previousToken: readSignIn(applicationId),
      request,
    });
    return {
      redirectTo: next.redirectTo,
      interactionId: interaction.id,
      applicationId,
      signInToken: tokens.cookieToken,
    };
  }

  return {
    /** Returns the address of the provider to send the browser to. */
    async start({ interaction, email, browserToken, request }) {
      const { id: interactionId, pending } = interaction;
      const { organizationId, applicationId, signedInAfter } = pending;
      const connection = await chooseConnection({ organizationId, email });
      if (!connection) {
        throw conflictError(
          ERROR_CODES.SSO_NOT_AVAILABLE,
          'Single sign-on is not set up for this address.',
        );
      }
      const { id: connectionId, protocol, issuer } = connection;
      const context = { organizationId, applicationId, connectionId, protocol, issuer };

      const { value: redirectTo, problem } = await attempt({ context, request }, async () => {
        const { url } = await transactions.begin(async (state) => {
          const startedAt = Date.now();
          const started = await providers[protocol].start(connection, {
            state,
            signedInAfter,
            prompts: pending.asksForSignIn ? ['login'] : [],
            loginHint: email ?? pending.loginHint,
          });
          return {
            url: started.url,
            content: {
              context,
              interactionId,
              browserHash: hashToken(browserToken),
              checks: started.checks,
              startedAt,
            },
          };
        });
        return url;
      });
      if (problem) {
        await authorizationService.setProblem(interaction, problem);
        throw conflictError(
          ERROR_CODES.SSO_PROVIDER_UNREACHABLE,
          'The identity provider cannot be reached now. Try again shortly.',
        );
      }
      await record(store, { context, request, eventType: AUDIT_EVENTS.SSO_LOGIN_STARTED });
      return { redirectTo };
    },

    /** The provider sent the browser back with a code. */
    async finishOidc({ connectionId, parameters, browserToken, readSignIn, request }) {
      const [state, ...repeated] = parameters.getAll('state');
      if (repeated.length > 0) throw new ExpiredSignInError();
      const transaction = await takeTransaction({ state, connectionId, protocol: 'OIDC' });
      // Before the code is used, so that nobody can use up someone else's.
      await loadInteraction({ transaction, browserToken, request });
      const outcome = await verify({ transaction, request, parameters, state });
      return complete({ transaction, outcome, browserToken, readSignIn, request });
    },

    /**
     * The provider made the browser post its answer. Browsers leave the cookies
     * out of that, so it is verified and then waits for `finishSaml`.
     */
    async receiveSaml({ connectionId, samlResponse, relayState, request }) {
      const transaction = await takeTransaction({
        state: relayState,
        connectionId,
        protocol: 'SAML',
      });
      const outcome = await verify({ transaction, request, samlResponse });
      return transactions.saveResult({ transaction, outcome });
    },

    async finishSaml({ connectionId, resultId, browserToken, readSignIn, request }) {
      const result = resultId && (await transactions.takeResult(resultId));
      if (result?.transaction.context.connectionId !== connectionId) throw new ExpiredSignInError();
      const { transaction, outcome } = result;
      const { value } = outcome;
      if (value?.authenticatedAt) value.authenticatedAt = new Date(value.authenticatedAt);
      return complete({ transaction, outcome, browserToken, readSignIn, request });
    },
  };
}
