import { generateToken, TOKEN_PATTERN } from '../../lib/tokens.js';

/**
 * The cookies of the authorization server. Both are unreadable for scripts, and
 * end with the browser session.
 *
 * - `browser` ties a pending request to the browser that started it.
 * - `sign-in` is the end user's session, one for each application. An
 *   organization's applications do not share a sign-in.
 *
 * `SameSite=Lax`, because people arrive at the authorization endpoint from the
 * site of the application. Lax sends no cookie with a POST from another site.
 */
export function createBrowserCookies({ isSecure }) {
  const prefix = isSecure ? '__Host-identityhub' : 'identityhub';
  const browserName = `${prefix}_browser`;
  const signInName = (applicationId) => `${prefix}_signin_${applicationId}`;
  const options = { httpOnly: true, secure: isSecure, sameSite: 'lax', path: '/' };

  function read(req, name) {
    for (const part of (req.get('Cookie') ?? '').split(';')) {
      const [key, value] = part.trim().split('=');
      if (key === name && TOKEN_PATTERN.test(value)) return value;
    }
    return null;
  }

  return {
    readBrowser: (req) => read(req, browserName),
    /** The same value for all requests of a browser, so that several tabs work. */
    ensureBrowser(req, res) {
      const token = read(req, browserName) ?? generateToken();
      res.cookie(browserName, token, options);
      return token;
    },
    readSignIn: (req, applicationId) => read(req, signInName(applicationId)),
    setSignIn: (res, applicationId, token) => res.cookie(signInName(applicationId), token, options),
    clearSignIn: (res, applicationId) => res.clearCookie(signInName(applicationId), options),
  };
}
