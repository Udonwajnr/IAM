import { generateToken, hashToken } from '../../lib/tokens.js';

const LIFETIME_MS = 5 * 60 * 1000;
/** Scanning a code and saving the recovery codes takes longer than typing. */
const ENROLLMENT_LIFETIME_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
/** A recognizable start, so that it is never mistaken for an access token. */
const PREFIX = 'ihub_mfa_';

/**
 * The state between the first and the second factor. A challenge is kept in
 * PostgreSQL, so that using it up and starting the session is one transaction,
 * and no outage of Redis can skip or repeat it.
 *
 * It is not a session: the token opens nothing but the next step.
 */
export function createChallenges({ domain }) {
  return {
    /**
     * @param fields What it is bound to: the owner, the purpose, and either a
     *   session to raise or the first factor of the session that will follow.
     */
    async create(tx, fields) {
      const token = PREFIX + generateToken();
      const lifetime = fields.purpose === 'ENROLLMENT' ? ENROLLMENT_LIFETIME_MS : LIFETIME_MS;
      const { id, expiresAt } = await domain.repository(tx).createChallenge({
        ...fields,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + lifetime),
      });
      return { id, token, purpose: fields.purpose, expiresAt };
    },

    /**
     * Finds a challenge that can still be answered, without locking it.
     *
     * @param token What the client holds. Give `id` instead only where something
     *   else shows whose challenge it is, as at the authorization server.
     * @param scope Where it is being used, such as the application or session.
     */
    async find(repositories, { token, id, scope }) {
      const key = token === undefined ? { id } : { tokenHash: hashToken(token) };
      const found = await domain.repository(repositories).findChallenge({ key, scope });
      return isOpen(found) ? found : null;
    },

    /** Locks it until the transaction ends. Null when someone was faster. */
    async lock(tx, { id }) {
      const challenge = await domain.repository(tx).lockChallenge(id);
      return isOpen(challenge) ? challenge : null;
    },

    recordFailure: (tx, { id }) => domain.repository(tx).recordChallengeFailure(id),

    /** Uses it up. Throws if it was not locked before, instead of continuing. */
    async consume(tx, { id }) {
      if (!(await domain.repository(tx).consumeChallenge({ id, now: new Date() }))) {
        throw new Error('The challenge was used by another request');
      }
    },
  };
}

function isOpen(challenge) {
  return (
    challenge !== null &&
    challenge.consumedAt === null &&
    challenge.expiresAt > new Date() &&
    challenge.failedAttempts < MAX_ATTEMPTS
  );
}
