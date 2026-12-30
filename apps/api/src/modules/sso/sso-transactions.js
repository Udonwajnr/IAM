import { serviceUnavailableError } from '../../lib/errors.js';
import { generateToken, hashToken, TOKEN_PATTERN } from '../../lib/tokens.js';

const TRANSACTION_SECONDS = 10 * 60;
/** Only as long as a browser needs to follow a redirect. */
const RESULT_SECONDS = 60;
const TRANSACTION = 'transaction';
const RESULT = 'result';

/**
 * What must be remembered between sending someone to an identity provider and
 * their return. It is kept in Redis for the same reasons as pending requests.
 *
 * The key is the digest of a random value that travels through the browser, as
 * `state` or `RelayState`, and says nothing by itself. The content is encrypted,
 * because it includes the PKCE verifier and what a provider said about someone.
 * Everything can be taken once. Without Redis, nobody can sign in this way.
 */
export function createSsoTransactions({ redis, secretBox }) {
  // Change the number with the content, so that no version reads what another wrote.
  const nameOf = (kind, id) => `sso:${kind}:1:${hashToken(id)}`;

  async function orUnavailable(callback) {
    try {
      return await callback();
    } catch (err) {
      throw serviceUnavailableError(err);
    }
  }

  function save(kind, id, content, seconds) {
    const name = nameOf(kind, id);
    const value = secretBox.encrypt(JSON.stringify(content), name);
    const expiration = { type: 'EX', value: seconds };
    return orUnavailable(() => redis.set(name, value, { expiration }));
  }

  /** Returns it to only one of several callers, and null to all others. */
  async function take(kind, id) {
    if (!TOKEN_PATTERN.test(id)) return null;
    const name = nameOf(kind, id);
    const value = await orUnavailable(() => redis.getDel(name));
    return value && JSON.parse(secretBox.decrypt(value, name));
  }

  return {
    /**
     * Saves a transaction whose content depends on its own state.
     *
     * @param build Receives the state, and returns `{ content, ...rest }`.
     */
    async begin(build) {
      const state = generateToken();
      const { content, ...rest } = await build(state);
      await save(TRANSACTION, state, content, TRANSACTION_SECONDS);
      return rest;
    },
    take: (state) => take(TRANSACTION, state),

    async saveResult(content) {
      const id = generateToken();
      await save(RESULT, id, content, RESULT_SECONDS);
      return id;
    },
    takeResult: (id) => take(RESULT, id),
  };
}

/** Remembers SAML assertions until they expire, so that none works twice. */
export function createReplayCache({ redis }) {
  return {
    /** Returns false when the assertion was seen before. */
    async remember(key, expiresAt) {
      try {
        const answer = await redis.set(`sso:assertion:1:${hashToken(key)}`, '1', {
          condition: 'NX',
          expiration: { type: 'PXAT', value: Math.ceil(expiresAt) },
        });
        return answer === 'OK';
      } catch (err) {
        // Told apart from an assertion that is not valid.
        throw Object.assign(serviceUnavailableError(err), { isUnavailable: true });
      }
    },
  };
}
