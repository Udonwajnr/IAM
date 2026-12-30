import { ERROR_CODES } from '@identityhub/shared';
import { conflictError, notFoundError, serviceUnavailableError } from '../../lib/errors.js';
import { generateToken, hashToken } from '../../lib/tokens.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { clientSessions } from '../sessions/session-domains.js';
import {
  identifyClient,
  isOpenIdRequest,
  parseAuthorizationRequest,
  readState,
} from './authorization-request.js';
import { asksForMfa } from '../mfa/assurance.js';
import { OPENID } from '../oidc/oidc-scopes.js';
import { invalidScope, OAuthError } from './oauth-errors.js';
import { addParameters, isExclusiveRedirectUri, isRegisteredRedirectUri } from './redirect-uris.js';
import { findGrantableScopes } from './scopes.js';

const CODE_LIFETIME_MS = 60 * 1000;

const accessDenied = (description) => new OAuthError('access_denied', description);
/** When the sign-in must have happened at the earliest, or null. */
function getSignInLimit({ now, prompts, maxAge }) {
  if (prompts.includes('login')) return now;
  return maxAge === undefined ? null : now - maxAge * 1000;
}
const describeRejection = (err, isOpenId) => ({ error: err.error, ...(isOpenId && { isOpenId }) });
const isSameSet = (a, b) => a.length === b.length && a.every((value) => b.includes(value));

/**
 * The authorization endpoint, and the steps a person takes after it: signing
 * in and deciding. Every path to a code goes through `issueCode`.
 *
 * A *request* is a validated authorization request. It is remembered in
 * `pendingRequests` while someone signs in or decides, and nothing about it is
 * read from the browser again.
 *
 * @param endUserAuthentication Signs in with a password, and starts a session
 *   that is kept in a cookie.
 * @param mfaSignIn The step after the password or single sign-on.
 * @param browserSessionService The service for those sessions.
 */
export function createAuthorizationService({
  store,
  pendingRequests,
  endUserAuthentication,
  mfaSignIn,
  browserSessionService,
  issuer,
}) {
  const contextOf = ({ organizationId, applicationId }) => ({ organizationId, applicationId });

  const record = (repositories, { request, context, eventType, metadata, resource }) =>
    repositories.auditEvents.record({
      auth: { request },
      organizationId: context.organizationId,
      eventType,
      resourceType: resource?.type ?? 'application',
      resourceId: resource?.id ?? context.applicationId,
      metadata: resource ? { applicationId: context.applicationId, ...metadata } : metadata,
    });

  /** RFC 9207: `iss` lets a client that uses several servers tell who answered. */
  const respond = ({ redirectUri, state }, parameters) =>
    addParameters(redirectUri, { ...parameters, state, iss: issuer });
  const respondWithError = (target, { error, message }) =>
    respond(target, { error, error_description: message });

  /** The sign-in of a cookie, when it still counts for this request. */
  async function findSignIn(repositories, pending, signInToken) {
    if (!signInToken) return null;
    const session = await repositories.browserSessions.findByToken({
      ...contextOf(pending),
      tokenHash: hashToken(signInToken),
    });
    if (!session) return null;
    const { authenticatedAt, ssoConnectionId } = session;
    // An identity provider may not say when someone signed in. That is enough
    // only for clients that do not ask. Older sessions did not record it.
    if (!authenticatedAt && !ssoConnectionId) return null;
    // The policy may be newer than the sign-in, or the client may ask for more.
    const needsMfa =
      pending.needsMfa || (await repositories.mfaPolicies.isRequiredForEndUser(contextOf(pending)));
    if (needsMfa && !session.mfaVerifiedAt) return null;
    const isRecent =
      pending.signedInAfter === null ||
      pending.signedInWith === session.id ||
      (authenticatedAt !== null && authenticatedAt >= pending.signedInAfter);
    const { organizationId, endUserId } = session;
    const endUser =
      isRecent && (await repositories.endUsers.findActiveById({ organizationId, endUserId }));
    return endUser ? { endUser, session } : null;
  }

  /** What this person can approve, and whether they must be asked. */
  async function planConsent(repositories, pending, { endUserId }) {
    const owner = { ...contextOf(pending), endUserId };
    const keys = pending.scopes;
    const scopes = await findGrantableScopes(repositories, { owner, keys });
    if (scopes.length === 0) {
      throw accessDenied('The end user has none of the access that was asked for.');
    }
    const approved = await findGrantableScopes(repositories, { owner, keys, isConsented: true });
    return { scopes, isNeeded: pending.needsConsent || approved.length < scopes.length };
  }

  /**
   * Issues a code. Call in a transaction that holds `lockOwner`, so that nothing
   * it was based on changes before it is stored.
   */
  async function issueCode(tx, { pending, signIn, scopes, request }) {
    const {
      authenticatedAt,
      authenticationMethods,
      mfaVerifiedAt,
      mfaSource,
      ssoConnectionId,
      endUserId,
    } = signIn.session;
    const code = generateToken();
    const owner = { ...contextOf(pending), endUserId };
    await tx.authorizationCodes.create({
      owner,
      codeHash: hashToken(code),
      redirectUri: pending.redirectUri,
      codeChallenge: pending.codeChallenge,
      scopes: scopes.map(({ key }) => key),
      nonce: pending.nonce,
      authenticatedAt,
      authenticationMethods,
      mfaVerifiedAt,
      mfaSource,
      ssoConnectionId,
      expiresAt: new Date(Date.now() + CODE_LIFETIME_MS),
    });
    await record(tx, {
      request,
      context: pending,
      eventType: AUDIT_EVENTS.OAUTH_CODE_ISSUED,
      metadata: { endUserId, scopes: scopes.map(({ key }) => key) },
    });
    return respond(pending, { code });
  }

  /** Locks what a code depends on, and reads the sign-in again. */
  async function lockSignIn(tx, pending, { signInToken, endUserId }) {
    const owner = { ...contextOf(pending), endUserId };
    const isActive = await clientSessions.lockOwner(tx, owner);
    const signIn = isActive && (await findSignIn(tx, pending, signInToken));
    return signIn && signIn.endUser.id === endUserId ? signIn : null;
  }

  /** Issues a code when nobody needs to be asked, or returns null. */
  function answerWithoutAsking({ pending, signInToken, endUserId, request, onIssued }) {
    return store.transaction(async (tx) => {
      const signIn = await lockSignIn(tx, pending, { signInToken, endUserId });
      if (!signIn) return null;
      const { scopes, isNeeded } = await planConsent(tx, pending, { endUserId });
      if (isNeeded) return null;
      const redirectTo = await issueCode(tx, { pending, signIn, scopes, request });
      await onIssued?.();
      return redirectTo;
    });
  }

  /** Several answers to one request must not all succeed. */
  async function takePending(id) {
    if (!(await pendingRequests.take(id))) throw notFoundError();
  }

  /** Validates a request, and collects what must be remembered of it. */
  async function createPending({ parameters, client, redirectUri, browserToken }) {
    const { prompts, maxAge, acrValues, ...parsed } = parseAuthorizationRequest(parameters, {
      client,
    });
    const { scopes } = parsed;
    const context = { organizationId: client.organizationId, applicationId: client.id };
    const known = await store.oauthScopes.findByKeys({ owner: context, keys: scopes });
    if (known.length < scopes.length) {
      throw invalidScope('The client asked for a scope that it may not use.');
    }

    const pending = {
      ...context,
      clientId: client.clientId,
      redirectUri,
      ...parsed,
      signedInAfter: getSignInLimit({ now: Date.now(), prompts, maxAge }),
      asksForSignIn: prompts.includes('login'),
      // Both are set by single sign-on. See `completeSso`.
      signedInWith: null,
      problem: null,
      // The challenge of someone who has passed the first factor.
      mfa: null,
      needsMfa: asksForMfa(acrValues),
      needsConsent: prompts.includes('consent') || !isExclusiveRedirectUri(client, redirectUri),
      browserHash: hashToken(browserToken),
    };
    return { pending, isSilent: prompts.includes('none') };
  }

  /** The pending request of this browser, with its client as it is now. */
  async function loadInteraction({ id, browserToken }) {
    const pending = await pendingRequests.find(id).catch((err) => {
      throw serviceUnavailableError(err);
    });
    if (!pending || !browserToken || pending.browserHash !== hashToken(browserToken)) {
      throw notFoundError();
    }
    const client = await store.applications.findClient({ clientId: pending.clientId });
    const isUsable =
      client?.isUsable &&
      client.grantTypes.includes('AUTHORIZATION_CODE') &&
      isRegisteredRedirectUri(client, pending.redirectUri);
    if (!isUsable) throw notFoundError();
    return { id, pending, client };
  }

  const describeClient = ({ client, pending }) => ({
    application: { name: client.name },
    organization: { name: client.organizationName },
    redirectUri: pending.redirectUri,
  });
  /** Shown to anyone, so it says no more about the organization than it must. */
  async function signInStep(interaction, { loginHint } = {}) {
    const { organizationId, problem } = interaction.pending;
    const ways = await store.ssoPolicies.findWaysToSignIn({ organizationId });
    return {
      step: 'SIGN_IN',
      ...describeClient(interaction),
      loginHint: loginHint ?? null,
      isPasswordAllowed: ways.isPasswordAllowed,
      sso: {
        providerName: ways.defaultConnection?.name ?? null,
        isByEmail: ways.hasDomains,
        problem,
      },
    };
  }

  const secondFactorStep = (interaction, { purpose }) => ({
    step: 'SECOND_FACTOR',
    ...describeClient(interaction),
    isEnrollment: purpose === 'ENROLLMENT',
  });

  /** The challenge that this request waits for, while it can be answered. */
  function findChallenge({ mfa, ...pending }) {
    return mfa && mfaSignIn.findOpen({ challengeId: mfa.id, context: contextOf(pending) });
  }

  /** Changes the request to wait for the second factor. */
  async function setChallenge(interaction, { challenge: { id, purpose }, isBySso = false }) {
    await updatePending(interaction, { mfa: { id, isBySso }, problem: null });
    return secondFactorStep(interaction, { purpose });
  }

  const consentStep = (interaction, { endUser }, { scopes }) => ({
    step: 'CONSENT',
    ...describeClient(interaction),
    account: { id: endUser.id, name: endUser.name, email: endUser.email },
    scopes: scopes.map(({ key, description }) => ({ key, description })),
  });

  /** Ends a request with an error for the client. */
  async function reject({ id, pending }, { error, request, eventType, metadata }) {
    await takePending(id);
    await record(store, { request, context: pending, eventType, metadata });
    return { redirectTo: respondWithError(pending, error) };
  }

  /** Ends the sign-in at IdentityHub. What clients received is not affected. */
  async function endSignIn({ interaction, signInToken, request }) {
    if (!signInToken) return;
    const session = await store.browserSessions.findByToken({
      ...contextOf(interaction.pending),
      tokenHash: hashToken(signInToken),
    });
    if (!session) return;
    await browserSessionService.revoke({
      owner: clientSessions.ownerOf(session),
      sessionId: session.id,
      reason: 'SIGNED_OUT',
      request,
    });
  }

  /** Turns errors that are meant for the client into the redirect that carries them. */
  async function answerErrors(interaction, request, callback) {
    try {
      return await callback();
    } catch (err) {
      if (!(err instanceof OAuthError)) throw err;
      return reject(interaction, {
        error: err,
        request,
        eventType: AUDIT_EVENTS.OAUTH_AUTHORIZATION_REJECTED,
        metadata: describeRejection(err, interaction.pending.scopes.includes(OPENID)),
      });
    }
  }

  /**
   * Continues after someone signed in, in whatever way. Returns the answer for
   * the client, or the consent that is needed first.
   */
  async function continueSignedIn({ interaction, endUser, signInToken, previousToken, request }) {
    if (previousToken) await endSignIn({ interaction, signInToken: previousToken, request });
    const { id, pending } = interaction;
    return answerErrors(interaction, request, async () => {
      const redirectTo = await answerWithoutAsking({
        pending,
        signInToken,
        endUserId: endUser.id,
        request,
        onIssued: () => takePending(id),
      });
      if (redirectTo) return { redirectTo };
      const consent = await planConsent(store, pending, { endUserId: endUser.id });
      return consentStep(interaction, { endUser }, consent);
    });
  }

  /** Changes what is remembered of a request, unless it has ended meanwhile. */
  async function updatePending({ id, pending }, changes) {
    try {
      await pendingRequests.update(id, { ...pending, ...changes });
    } catch (err) {
      throw serviceUnavailableError(err);
    }
  }

  return {
    loadInteraction,

    setChallenge,

    /** Lets the page say why single sign-on did not work, or no longer say it. */
    setProblem: (interaction, problem) => updatePending(interaction, { problem }),

    /**
     * Continues after single sign-on. The provider has shown that the sign-in is
     * as recent as the client asked, so it counts for the rest of this request.
     */
    async completeSso({ interaction, session, ...input }) {
      const changes = { signedInWith: session.id, problem: null };
      await updatePending(interaction, changes);
      const pending = { ...interaction.pending, ...changes };
      return continueSignedIn({ ...input, interaction: { ...interaction, pending } });
    },

    /**
     * Handles an authorization request. Returns `redirectTo`, with an answer
     * for the client, or `interactionId` when a person must do something first.
     *
     * @param readSignIn Returns the sign-in cookie for an application.
     */
    async authorize({ parameters, browserToken, readSignIn, request }) {
      let identified;
      try {
        identified = await identifyClient(parameters, store.applications);
      } catch (err) {
        if (err.client) {
          await record(store, {
            request,
            context: { organizationId: err.client.organizationId, applicationId: err.client.id },
            eventType: AUDIT_EVENTS.OAUTH_AUTHORIZATION_REJECTED,
            metadata: { error: err.reason },
          });
        }
        throw err;
      }

      const { client, redirectUri } = identified;
      const context = { organizationId: client.organizationId, applicationId: client.id };
      try {
        const signInToken = readSignIn(client.id);
        const { pending, isSilent } = await createPending({
          ...identified,
          parameters,
          browserToken,
        });
        await record(store, {
          request,
          context,
          eventType: AUDIT_EVENTS.OAUTH_AUTHORIZATION_REQUESTED,
          metadata: { scopes: pending.scopes },
        });

        const signIn = await findSignIn(store, pending, signInToken);
        const redirectTo =
          signIn &&
          (await answerWithoutAsking({
            pending,
            signInToken,
            endUserId: signIn.endUser.id,
            request,
          }));
        if (redirectTo) return { redirectTo };
        if (isSilent) {
          throw signIn
            ? new OAuthError('consent_required', 'The end user must be asked for consent.')
            : new OAuthError('login_required', 'The end user must sign in.');
        }
        try {
          return { interactionId: await pendingRequests.save(pending) };
        } catch (cause) {
          throw Object.assign(
            new OAuthError('temporarily_unavailable', 'Try again shortly.', { statusCode: 503 }),
            { cause },
          );
        }
      } catch (err) {
        if (!(err instanceof OAuthError)) throw err;
        await record(store, {
          request,
          context,
          eventType: AUDIT_EVENTS.OAUTH_AUTHORIZATION_REJECTED,
          metadata: describeRejection(err, isOpenIdRequest(parameters)),
        });
        const target = { redirectUri, state: readState(parameters) };
        return { redirectTo: respondWithError(target, err), error: err };
      }
    },

    /** Which step a person is at. */
    getStep({ interaction, signInToken, request }) {
      const { pending } = interaction;
      return answerErrors(interaction, request, async () => {
        const signIn = await findSignIn(store, pending, signInToken);
        if (!signIn) {
          const challenge = await findChallenge(pending);
          return challenge
            ? secondFactorStep(interaction, challenge)
            : signInStep(interaction, pending);
        }
        const consent = await planConsent(store, pending, { endUserId: signIn.endUser.id });
        return consentStep(interaction, signIn, consent);
      });
    },

    /** Returns the next step, and the token for the sign-in cookie, if there is one yet. */
    async signIn({ interaction, email, password, previousToken, request }) {
      const { endUser, tokens, challenge } = await endUserAuthentication.login({
        context: contextOf(interaction.pending),
        email,
        password,
        needsMfa: interaction.pending.needsMfa,
        request,
      });
      if (challenge) return { next: await setChallenge(interaction, { challenge }) };
      const signInToken = tokens.cookieToken;
      const next = await continueSignedIn({
        interaction,
        endUser,
        signInToken,
        previousToken,
        request,
      });
      return { next, signInToken };
    },

    /** The secret for someone who must set up a second factor first. */
    startMfaSetup: ({ interaction: { pending }, request }) =>
      mfaSignIn.startEnrollment({
        challengeId: pending.mfa?.id ?? null,
        context: contextOf(pending),
        request,
      }),

    /**
     * Takes the second factor, or the first code of a new one. Then continues
     * like `signIn`. After a setup it first shows the recovery codes, once: the
     * code for the client would expire while someone writes them down.
     */
    async verifyMfa({ interaction, code, isEnrollment, previousToken, request }) {
      const { pending } = interaction;
      const answer = {
        challengeId: pending.mfa?.id ?? null,
        context: contextOf(pending),
        request,
      };
      const { account, tokens, recoveryCodes } = isEnrollment
        ? await mfaSignIn.confirmEnrollment({ ...answer, totpCode: code.totpCode })
        : await mfaSignIn.verify({ ...answer, code });
      const changes = {
        mfa: null,
        // A provider has shown that its sign-in is recent enough. See `completeSso`.
        ...(pending.mfa.isBySso && { signedInWith: tokens.session.id }),
      };
      await updatePending(interaction, changes);
      if (isEnrollment) {
        if (previousToken) await endSignIn({ interaction, signInToken: previousToken, request });
        const next = { step: 'RECOVERY_CODES', ...describeClient(interaction), recoveryCodes };
        return { next, signInToken: tokens.cookieToken };
      }
      const next = await continueSignedIn({
        interaction: { ...interaction, pending: { ...pending, ...changes } },
        endUser: account,
        signInToken: tokens.cookieToken,
        previousToken,
        request,
      });
      return { next, signInToken: tokens.cookieToken };
    },

    /** Goes on after the recovery codes were shown. */
    async resume({ interaction, signInToken, request }) {
      const signIn = await findSignIn(store, interaction.pending, signInToken);
      if (!signIn) return signInStep(interaction, interaction.pending);
      return continueSignedIn({ interaction, endUser: signIn.endUser, signInToken, request });
    },

    /** Lets someone continue with another account. */
    async signOut({ interaction, signInToken, request }) {
      await endSignIn({ interaction, signInToken, request });
      await updatePending(interaction, { mfa: null });
      return signInStep(interaction);
    },

    /**
     * Records the consent and issues the code. The page sends what it showed, so
     * nobody approves as another account, or scopes they have not seen.
     */
    approve({ interaction, endUserId, scopes: shownScopes, signInToken, request }) {
      const { id, pending } = interaction;
      const changedError = () =>
        conflictError(
          ERROR_CODES.ACCOUNT_CHANGED,
          'Your sign-in or the requested access has changed. Check it again.',
        );

      return answerErrors(interaction, request, () =>
        store.transaction(async (tx) => {
          const signIn = await lockSignIn(tx, pending, { signInToken, endUserId });
          if (!signIn) throw changedError();
          const { scopes } = await planConsent(tx, pending, { endUserId });
          const keys = scopes.map(({ key }) => key);
          if (!isSameSet(keys, shownScopes)) throw changedError();

          const consentId = await tx.oauthConsents.grant({
            owner: { ...contextOf(pending), endUserId },
            scopeIds: scopes.map((scope) => scope.id),
          });
          await record(tx, {
            request,
            context: pending,
            eventType: AUDIT_EVENTS.OAUTH_CONSENT_GRANTED,
            resource: { type: 'oauth_consent', id: consentId },
            metadata: { endUserId, scopes: keys },
          });
          const redirectTo = await issueCode(tx, { pending, signIn, scopes, request });
          await takePending(id);
          return { redirectTo };
        }),
      );
    },

    /** Also possible before signing in. */
    async deny({ interaction, signInToken, request }) {
      const { pending } = interaction;
      const signIn = await findSignIn(store, pending, signInToken);
      return reject(interaction, {
        error: accessDenied('The end user did not allow this.'),
        request,
        eventType: AUDIT_EVENTS.OAUTH_CONSENT_DENIED,
        metadata: { endUserId: signIn?.endUser.id, scopes: pending.scopes },
      });
    },
  };
}
