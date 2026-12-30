import { ERROR_CODES } from '@identityhub/shared';
import { AppError, conflictError, rateLimitedError } from '../../lib/errors.js';

/** The same for a challenge that is unknown, used, expired or someone else's. */
export const invalidChallengeError = () =>
  new AppError({
    statusCode: 401,
    code: ERROR_CODES.INVALID_MFA_CHALLENGE,
    message: 'This sign-in has expired. Start again.',
  });
/** Says nothing about which kind of code it was, or whether it was used before. */
export const invalidCodeError = () =>
  new AppError({
    statusCode: 401,
    code: ERROR_CODES.INVALID_MFA_CODE,
    message: 'The code is not correct.',
  });

/** In the words of RFC 8176. Only for a factor that was really verified. */
export const METHODS = { TOTP: ['otp', 'mfa'], RECOVERY_CODE: ['mfa'] };

/** Turns the outcome of a transaction that had to commit into its error. */
export function throwProblem({ problem, lockedUntil }) {
  if (problem === 'LOCKED') {
    throw rateLimitedError(Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 1000)));
  }
  if (problem === 'CHALLENGE') throw invalidChallengeError();
  if (problem === 'NOT_STARTED' || problem === 'EXPIRED') {
    throw conflictError(ERROR_CODES.MFA_ENROLLMENT_NOT_STARTED, 'Set up the authenticator again.');
  }
  throw invalidCodeError();
}

/**
 * The second step of signing in, for one kind of account and one kind of
 * session. Until it is done there is only a challenge, and no session.
 *
 * @param domain See mfa-domains.js.
 * @param sessionDomain The domain of `sessionService`. See session-domains.js.
 * @param sessionScope Columns that every challenge of this service has, and
 *   without which it finds none.
 */
export function createMfaSignInService({
  store,
  domain,
  challenges,
  verification,
  enrollment,
  sessionService,
  sessionDomain,
  sessionScope = {},
}) {
  const { events } = domain;

  function record(tx, { subject, request, eventType, metadata, isActorKnown = false }) {
    const { actorUserId, ...fields } = domain.auditFieldsOf(subject, { isActorKnown });
    return tx.auditEvents.record({
      ...fields,
      auth: { userId: actorUserId, request },
      eventType,
      metadata: { ...fields.metadata, ...metadata },
    });
  }

  /** Uses up the challenge and starts the session, in one transaction. */
  async function finish(tx, { challenge, method, request }) {
    const { authenticatedAt, authenticationMethods } = challenge;
    await challenges.consume(tx, challenge);
    const tokens = await sessionService.start(tx, {
      owner: domain.sessionOwnerOf(challenge),
      request,
      authentication: {
        ...domain.authenticationOf(challenge),
        authenticatedAt,
        authenticationMethods: [...new Set([...authenticationMethods, ...METHODS[method]])],
        mfaVerifiedAt: new Date(),
      },
    });
    await record(tx, {
      subject: challenge,
      request,
      eventType: events.LOGIN_SUCCEEDED,
      metadata: { secondFactor: method },
      isActorKnown: true,
    });
    return { account: await domain.findAccount(tx, challenge), tokens };
  }

  /**
   * Runs a step on an open challenge, with the account and then the challenge
   * locked. A step returns `{ problem }` instead of throwing, so that what it
   * counted is kept.
   */
  async function withChallenge({ challengeToken, challengeId, context, purpose }, step) {
    const scope = { ...sessionScope, ...context, purpose };
    const found = await challenges.find(store, {
      token: challengeToken,
      id: challengeId,
      scope,
    });
    if (!found) throw invalidChallengeError();
    const outcome = await store.transaction(async (tx) => {
      const isAllowed =
        (await sessionDomain.lockOwner(tx, domain.sessionOwnerOf(found))) &&
        (await domain.canContinue(tx, found));
      const challenge = isAllowed && (await challenges.lock(tx, found));
      return challenge ? step(tx, challenge) : { problem: 'CHALLENGE' };
    });
    if (outcome.problem) throwProblem(outcome);
    return outcome;
  }

  return {
    /**
     * Decides what follows the first factor. Returns null when nothing does, and
     * otherwise the challenge. Whoever has a factor is always asked for it.
     *
     * Call in the transaction that verified the first factor, with the account
     * locked, and start a session only when it returns null.
     *
     * @param owner The owner of the session that would follow.
     * @param isRequested Whether a client asks for it, whatever the policy says.
     */
    async challenge(tx, { owner, authentication, isRequested = false, request }) {
      const hasFactor = await domain.repository(tx).hasActive(domain.ownerOf(owner));
      if (!hasFactor && !isRequested && !(await domain.isRequired(tx, owner))) return null;
      const purpose = hasFactor ? 'SIGN_IN' : 'ENROLLMENT';
      const challenge = await challenges.create(tx, {
        ...sessionScope,
        ...owner,
        purpose,
        ...authentication,
      });
      await record(tx, {
        subject: owner,
        request,
        eventType: events.CHALLENGED,
        metadata: { purpose },
      });
      return challenge;
    },

    /** The open challenge of a sign-in that waits elsewhere, or null. */
    findOpen: ({ challengeId, context }) =>
      challenges.find(store, { id: challengeId, scope: { ...sessionScope, ...context } }),

    /** @param context Where the challenge is used, which must be where it began. */
    verify: ({ code, request, ...which }) =>
      withChallenge({ ...which, purpose: 'SIGN_IN' }, async (tx, challenge) => {
        const owner = domain.ownerOf(challenge);
        const result = await verification.verify(tx, { owner, code });
        if (result.method) return finish(tx, { challenge, method: result.method, request });
        await challenges.recordFailure(tx, challenge);
        await record(tx, {
          subject: challenge,
          request,
          eventType: events.FAILED,
          metadata: { reason: result.problem },
        });
        return result;
      }),

    /** For someone who must have a second factor, and has none yet. */
    startEnrollment: ({ request, ...which }) =>
      withChallenge({ ...which, purpose: 'ENROLLMENT' }, async (tx, challenge) => {
        const { email: accountName } = await domain.findAccount(tx, challenge);
        const started = await enrollment.start(tx, {
          owner: domain.ownerOf(challenge),
          issuer: await domain.issuerOf(tx, challenge),
          accountName,
        });
        await record(tx, {
          subject: challenge,
          request,
          eventType: events.ENROLLMENT_STARTED,
          metadata: { factorId: started.factor.id },
        });
        return started;
      }),

    confirmEnrollment: ({ totpCode, request, ...which }) =>
      withChallenge({ ...which, purpose: 'ENROLLMENT' }, async (tx, challenge) => {
        const owner = domain.ownerOf(challenge);
        // Someone may have set one up in another window meanwhile. It is asked
        // for then, and cannot be replaced with the password alone.
        if (await domain.repository(tx).hasActive(owner)) return { problem: 'CHALLENGE' };
        const result = await enrollment.confirm(tx, { owner, totpCode });
        if (result.problem) return result;
        const { factor, recoveryCodes } = result;
        await record(tx, {
          subject: challenge,
          request,
          eventType: events.ENROLLED,
          metadata: { factorId: factor.id },
          isActorKnown: true,
        });
        return { ...(await finish(tx, { challenge, method: 'TOTP', request })), recoveryCodes };
      }),
  };
}
