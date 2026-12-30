/**
 * An expected failure in the words of RFC 6749. The OAuth endpoints use their
 * own error format, so this is not an `AppError`. The description is sent to
 * the client.
 */
export class OAuthError extends Error {
  constructor(error, description, { statusCode = 400, headers = {} } = {}) {
    super(description);
    this.name = 'OAuthError';
    this.error = error;
    this.statusCode = statusCode;
    this.headers = headers;
  }
}

export const invalidRequest = (description) => new OAuthError('invalid_request', description);
export const invalidScope = (description) => new OAuthError('invalid_scope', description);

/** One answer for every reason, so it says nothing about codes and tokens that were stolen. */
export const invalidGrant = () =>
  new OAuthError(
    'invalid_grant',
    'The code or token is not valid, has expired or was used before.',
  );

/**
 * A problem with an authorization request that must be shown to the person,
 * because there is no redirect URI that can be trusted.
 */
export class UntrustedRequestError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = 'UntrustedRequestError';
    this.reason = reason;
  }
}

/** Someone came back from an identity provider, and nothing waits for them here. */
export class ExpiredSignInError extends Error {
  constructor() {
    super('The sign-in is unknown, was used before, or has expired');
    this.name = 'ExpiredSignInError';
  }
}
