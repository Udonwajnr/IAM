import { ERROR_CODES } from '@identityhub/shared';
import { AppError, conflictError } from '../../lib/errors.js';
import { invalidChallengeError, METHODS, throwProblem } from './mfa-sign-in.service.js';

/** How long someone counts as having just proved who they are. */
export const STEP_UP_SECONDS = 10 * 60;
const RECENT_MS = STEP_UP_SECONDS * 1000;

/** The client asks for the proof, and then sends the same request again. */
const stepUpRequiredError = () =>
  new AppError({
    statusCode: 403,
    code: ERROR_CODES.STEP_UP_REQUIRED,
    message: 'Confirm that it is you, then try again.',
  });

/**
 * Asks someone who is signed in to prove again who they are, before something
 * sensitive. Whoever has a second factor must use it, and others their password.
 *
 * @param domain, sessionDomain As for signing in.
 * @param verifyPassword `(store, owner, password)`, whether it is theirs now.
 */
export function createStepUpService({
  store,
  domain,
  sessionDomain,
  challenges,
  verification,
  verifyPassword,
}) {
  const { events } = domain;
  const isRecent = (time) => time !== null && Date.now() - time.getTime() < RECENT_MS;

  function record(tx, { owner, sessionId, request, eventType, metadata }) {
    const { actorUserId, ...fields } = domain.auditFieldsOf(owner, { isActorKnown: true });
    return tx.auditEvents.record({
      ...fields,
      auth: { userId: actorUserId, request },
      eventType,
      metadata: { ...fields.metadata, sessionId, ...metadata },
    });
  }

  return {
    /**
     * Throws unless this session proved it a short time ago. Always asks
     * PostgreSQL, so without an answer the request fails.
     */
    async requireRecent(repositories, { owner, sessionId }) {
      const [session, hasFactor] = await Promise.all([
        sessionDomain
          .repository(repositories)
          .findUsable({ id: sessionId, owner, now: new Date() }),
        domain.repository(repositories).hasActive(domain.ownerOf(owner)),
      ]);
      const provedAt = session && (hasFactor ? session.mfaVerifiedAt : session.authenticatedAt);
      if (!provedAt || !isRecent(provedAt)) throw stepUpRequiredError();
    },

    begin: ({ owner, sessionId, request }) =>
      store.transaction(async (tx) => {
        const isMfa = await domain.repository(tx).hasActive(domain.ownerOf(owner));
        const challenge = await challenges.create(tx, {
          ...owner,
          ...(sessionDomain.kind && { sessionType: sessionDomain.kind.type }),
          sessionId,
          purpose: 'STEP_UP',
        });
        await record(tx, { owner, sessionId, request, eventType: events.STEP_UP_STARTED });
        return { ...challenge, methods: isMfa ? ['TOTP', 'RECOVERY_CODE'] : ['PASSWORD'] };
      }),

    /** Raises the session of the caller, and no other. */
    async verify({ owner, sessionId, challengeToken, code, request }) {
      const scope = { ...owner, sessionId, purpose: 'STEP_UP' };
      const found = await challenges.find(store, { token: challengeToken, scope });
      if (!found) throw invalidChallengeError();
      // Slow on purpose, so not while anything is locked.
      const isPassword =
        code.password !== undefined && (await verifyPassword(store, owner, code.password));

      const outcome = await store.transaction(async (tx) => {
        if (!(await sessionDomain.lockOwner(tx, owner))) return { problem: 'CHALLENGE' };
        const sessions = sessionDomain.repository(tx);
        await sessions.lockSession(sessionId);
        const now = new Date();
        const session = await sessions.findUsable({ id: sessionId, owner, now });
        const challenge = session && (await challenges.lock(tx, found));
        if (!challenge) return { problem: 'CHALLENGE' };

        const mfaOwner = domain.ownerOf(owner);
        const hasFactor = await domain.repository(tx).hasActive(mfaOwner);
        let result;
        if (code.password === undefined) {
          result = await verification.verify(tx, { owner: mfaOwner, code });
        } else {
          // Not instead of a second factor, also when one was just added.
          result = isPassword && !hasFactor ? { method: 'PASSWORD' } : { problem: 'WRONG_CODE' };
        }
        if (result.problem) {
          await challenges.recordFailure(tx, challenge);
          await record(tx, {
            owner,
            sessionId,
            request,
            eventType: events.STEP_UP_FAILED,
            metadata: { reason: result.problem },
          });
          return result;
        }

        await challenges.consume(tx, challenge);
        const { method } = result;
        const methods = method === 'PASSWORD' ? ['pwd'] : METHODS[method];
        await sessions.raise({
          id: sessionId,
          owner,
          fields: {
            authenticationMethods: [...new Set([...session.authenticationMethods, ...methods])],
            ...(method === 'PASSWORD'
              ? { authenticatedAt: now }
              : { mfaVerifiedAt: now, ...domain.mfaSourceFields }),
            // Sessions from before this was recorded.
            ...(session.authenticatedAt === null && { authenticatedAt: now }),
          },
        });
        await record(tx, {
          owner,
          sessionId,
          request,
          eventType: events.STEP_UP_SUCCEEDED,
          metadata: { method },
        });
        return { method };
      });
      if (outcome.problem) throwProblem(outcome);
      return { validUntil: new Date(Date.now() + RECENT_MS) };
    },
  };
}

/**
 * Managing one's own second factor. Every change needs a recent proof, and ends
 * the other sessions: someone else may be in one.
 */
export function createMfaManagementService({ store, domain, sessionDomain, enrollment, stepUp }) {
  const { events } = domain;

  /** Runs a change with the account locked, after checking the proof again. */
  async function change({ owner, sessionId, request }, callback) {
    const outcome = await store.transaction(async (tx) => {
      if (!(await sessionDomain.lockOwner(tx, owner))) throw invalidChallengeError();
      await stepUp.requireRecent(tx, { owner, sessionId });
      const record = (eventType, metadata) => {
        const { actorUserId, ...fields } = domain.auditFieldsOf(owner, { isActorKnown: true });
        return tx.auditEvents.record({
          ...fields,
          auth: { userId: actorUserId, request },
          eventType,
          metadata: { ...fields.metadata, ...metadata },
        });
      };
      return callback(tx, { mfaOwner: domain.ownerOf(owner), record });
    });
    if (outcome?.problem) throwProblem(outcome);
    return outcome;
  }

  const endOtherSessions = (tx, { mfaOwner, sessionId }) =>
    sessionDomain
      .repository(tx)
      .revokeOthers({ owner: mfaOwner, exceptId: sessionId, reason: 'MFA_CHANGED' });

  return {
    async list({ owner }) {
      const mfa = domain.repository(store);
      const mfaOwner = domain.ownerOf(owner);
      const [factors, recoveryCodesLeft, isRequired] = await Promise.all([
        mfa.list(mfaOwner),
        mfa.countRecoveryCodes(mfaOwner),
        domain.isRequired(store, owner),
      ]);
      return { factors, recoveryCodesLeft, isRequired };
    },

    startEnrollment: (caller) =>
      change(caller, async (tx, { mfaOwner, record }) => {
        const { email: accountName } = await domain.findAccount(tx, caller.owner);
        const issuer = await domain.issuerOf(tx, caller.owner);
        const started = await enrollment.start(tx, { owner: mfaOwner, issuer, accountName });
        await record(events.ENROLLMENT_STARTED, { factorId: started.factor.id });
        return started;
      }),

    /** The new factor was just used, so this session counts as having it. */
    confirmEnrollment: ({ totpCode, ...caller }) =>
      change(caller, async (tx, { mfaOwner, record }) => {
        const { owner, sessionId } = caller;
        const result = await enrollment.confirm(tx, { owner: mfaOwner, totpCode });
        if (result.problem) return result;
        const { factor, isReplacement, recoveryCodes } = result;
        const now = new Date();
        const sessions = sessionDomain.repository(tx);
        const session = await sessions.findUsable({ id: sessionId, owner, now });
        await sessions.raise({
          id: sessionId,
          owner,
          fields: {
            authenticationMethods: [
              ...new Set([...session.authenticationMethods, ...METHODS.TOTP]),
            ],
            mfaVerifiedAt: now,
            ...domain.mfaSourceFields,
          },
        });
        const revokedSessions = await endOtherSessions(tx, { mfaOwner, sessionId });
        await record(events.ENROLLED, { factorId: factor.id, isReplacement, revokedSessions });
        return { factor, recoveryCodes };
      }),

    regenerateRecoveryCodes: (caller) =>
      change(caller, async (tx, { mfaOwner, record }) => {
        if (!(await domain.repository(tx).hasActive(mfaOwner))) throw notEnabledError();
        const recoveryCodes = await enrollment.replaceRecoveryCodes(tx, mfaOwner);
        await record(events.RECOVERY_CODES_REPLACED);
        return { recoveryCodes };
      }),

    /** @param factorId Only this one, or everything when it is left out. */
    disable: ({ factorId, ...caller }) =>
      change(caller, async (tx, { mfaOwner, record }) => {
        const mfa = domain.repository(tx);
        const factors = await mfa.list(mfaOwner);
        const isKnown = factorId ? factors.some(({ id }) => id === factorId) : factors.length > 0;
        if (!isKnown) throw notEnabledError();
        // Replacing it is possible at any time.
        if (await domain.isRequired(tx, caller.owner)) {
          throw conflictError(
            ERROR_CODES.MFA_REQUIRED_BY_POLICY,
            'A second factor is required here, so the only one cannot be removed. Set up a new one instead.',
          );
        }
        await mfa.disableAll(mfaOwner, new Date());
        const { sessionId } = caller;
        const revokedSessions = await endOtherSessions(tx, { mfaOwner, sessionId });
        await record(events.DISABLED, { factorIds: factors.map(({ id }) => id), revokedSessions });
      }),
  };
}

const notEnabledError = () =>
  new AppError({
    statusCode: 404,
    code: ERROR_CODES.NOT_FOUND,
    message: 'There is no such second factor.',
  });
