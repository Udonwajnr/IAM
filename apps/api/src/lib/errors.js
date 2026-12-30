import { ERROR_CODES } from '@identityhub/shared';

/**
 * An expected failure whose code, message and details are safe to return to the
 * client. Anything else that is thrown is reported as a generic 500.
 */
export class AppError extends Error {
  constructor({ statusCode, code, message, details, headers, cause }) {
    super(message, { cause });
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

/** Also used for records of another tenant, so their existence is not revealed. */
export function notFoundError() {
  return new AppError({
    statusCode: 404,
    code: ERROR_CODES.NOT_FOUND,
    message: 'The requested resource was not found.',
  });
}

export function validationError(details) {
  return new AppError({
    statusCode: 400,
    code: ERROR_CODES.VALIDATION_FAILED,
    message: 'The request is not valid.',
    details,
  });
}

/** Says nothing about why, which would only help someone testing stolen tokens. */
export function unauthenticatedError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.UNAUTHENTICATED,
    message: 'Sign in to continue.',
    headers: { 'WWW-Authenticate': 'Bearer' },
  });
}

export function forbiddenError(message = 'You do not have permission to do this.') {
  return new AppError({ statusCode: 403, code: ERROR_CODES.FORBIDDEN, message });
}

export function conflictError(code, message, cause) {
  return new AppError({ statusCode: 409, code, message, cause });
}

export function serviceUnavailableError(cause) {
  return new AppError({
    statusCode: 503,
    code: ERROR_CODES.SERVICE_UNAVAILABLE,
    message: 'This is temporarily unavailable. Try again shortly.',
    cause,
  });
}

export function rateLimitedError(retryAfterSeconds) {
  return new AppError({
    statusCode: 429,
    code: ERROR_CODES.RATE_LIMITED,
    message: `Too many requests. Try again in ${retryAfterSeconds} seconds.`,
    headers: { 'Retry-After': String(retryAfterSeconds) },
  });
}
