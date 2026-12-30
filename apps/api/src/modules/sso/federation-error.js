/**
 * Why a sign-in through an identity provider failed. The reason goes to the
 * audit log. People see only a general message, because the details would help
 * someone who is probing.
 */
export class FederationError extends Error {
  /** @param details Safe for the audit log: no tokens, assertions or addresses. */
  constructor(reason, { cause, details } = {}) {
    super(`Sign-in through the identity provider failed: ${reason}`, { cause });
    this.name = 'FederationError';
    this.reason = reason;
    this.details = details;
  }
}
