import { ERROR_CODES } from '@identityhub/shared';
import { AppError } from '../lib/errors.js';

const BODY_PARSER_ERRORS = {
  'entity.parse.failed': {
    statusCode: 400,
    code: ERROR_CODES.INVALID_JSON,
    message: 'The request body is not valid JSON.',
  },
  'entity.too.large': {
    statusCode: 413,
    code: ERROR_CODES.PAYLOAD_TOO_LARGE,
    message: 'The request body is too large.',
  },
};

function toAppError(err) {
  if (err instanceof AppError) return err;

  const bodyParserError = BODY_PARSER_ERRORS[err?.type];
  if (bodyParserError) return new AppError({ ...bodyParserError, cause: err });

  // Other client errors raised by Express, such as a malformed URL encoding.
  if (err?.status >= 400 && err.status < 500) {
    return new AppError({
      statusCode: err.status,
      code: ERROR_CODES.BAD_REQUEST,
      message: 'The request could not be processed.',
      cause: err,
    });
  }

  return new AppError({
    statusCode: 500,
    code: ERROR_CODES.INTERNAL_ERROR,
    message: 'An unexpected error occurred.',
    cause: err,
  });
}

// Express recognises error handlers by their four parameters.
export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    next(err);
    return;
  }

  const appError = toAppError(err);
  if (appError.statusCode >= 500) {
    // The request logger includes this, with its stack, in the completion log.
    res.err = err;
  }

  res.status(appError.statusCode).set(appError.headers ?? {});
  res.json({
    error: {
      code: appError.code,
      message: appError.message,
      // Omitted from the JSON when undefined.
      details: appError.details,
      requestId: req.id,
    },
  });
}
