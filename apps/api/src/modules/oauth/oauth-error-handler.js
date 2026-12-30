import { AppError } from '../../lib/errors.js';
import {
  ExpiredSignInError,
  invalidRequest,
  OAuthError,
  UntrustedRequestError,
} from './oauth-errors.js';

/** Any error in the words of RFC 6749, without internal details. */
function toOAuthError(err) {
  if (err instanceof OAuthError) return err;
  if (err instanceof AppError && [429, 503].includes(err.statusCode)) {
    const { statusCode, headers } = err;
    return new OAuthError('temporarily_unavailable', err.message, { statusCode, headers });
  }
  // From the body parser, such as a body that is too large.
  if (err?.status >= 400 && err.status < 500) return invalidRequest('The body cannot be read.');
  return new OAuthError('server_error', 'An unexpected error occurred.', { statusCode: 500 });
}

/** For endpoints that clients call. */
// Express recognises error handlers by their four parameters.
export function oauthErrorHandler(err, _req, res, next) {
  if (res.headersSent) {
    next(err);
    return;
  }
  const { error, message, statusCode, headers } = toOAuthError(err);
  if (statusCode >= 500) res.err = err;
  res.status(statusCode).set(headers).json({ error, error_description: message });
}

const escapeHtml = (text) =>
  text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const page = ({ title, message, requestId }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body { margin: 0; padding: 4rem 1.5rem; background: #edf3f4; color: #17254a; font: 1rem/1.6 system-ui, sans-serif; }
main { max-width: 34rem; margin: 0 auto; }
h1 { font-size: 1.75rem; line-height: 1.25; }
small { color: #46557a; overflow-wrap: anywhere; }
</style>
</head>
<body>
<main>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(message)}</p>
<p><small>Request ID: ${escapeHtml(requestId)}</small></p>
</main>
</body>
</html>
`;

const PAGE_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const pickStatus = ({ statusCode, headers }) => ({ statusCode, headers });

function describeError(err) {
  if (err instanceof UntrustedRequestError) {
    return {
      statusCode: 400,
      title: 'This sign-in link does not work',
      message: `${err.message} Go back to the application and tell its developers.`,
    };
  }
  if (err instanceof ExpiredSignInError) {
    return {
      statusCode: 400,
      title: 'This sign-in cannot be continued',
      message:
        'It has expired, was already used, or began in another browser. Go back to the application and sign in again.',
    };
  }
  return {
    // `toOAuthError` gives an error, whose own message is for clients.
    ...pickStatus(toOAuthError(err)),
    title: 'Sign-in is not available now',
    message: 'Wait a moment, then go back to the application and try again.',
  };
}

/**
 * For the authorization endpoint and the way back from identity providers, which
 * people visit with a browser. It shows a page and never redirects: every error
 * that may be sent to the client has been turned into a redirect before.
 */
export function authorizationErrorPage(err, req, res, next) {
  if (res.headersSent) {
    next(err);
    return;
  }
  const { statusCode, headers, title, message } = describeError(err);
  if (statusCode >= 500) res.err = err;
  res
    .status(statusCode)
    .set({ ...headers, 'Content-Security-Policy': PAGE_POLICY, 'X-Frame-Options': 'DENY' })
    .type('html')
    .send(page({ title, message, requestId: req.id }));
}
