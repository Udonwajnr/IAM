import { forbiddenError } from '../../lib/errors.js';

/**
 * Carries the refresh token of the dashboard, where scripts cannot read it.
 *
 * - With https, the `__Host-` prefix makes browsers refuse the cookie unless it
 *   was set by exactly this host. A compromised sibling domain therefore cannot
 *   plant one and make someone work in the attacker's account.
 * - `SameSite=Strict` requires the dashboard to be on the same site as the API,
 *   such as app.example.com and api.example.com.
 *
 * @param allowedOrigins Browser origins that may use the cookie.
 */
export function createRefreshCookie({ isSecure, allowedOrigins }) {
  const name = isSecure ? '__Host-identityhub_refresh' : 'identityhub_refresh';
  const pattern = new RegExp(`(?:^|;\\s*)${name}=([\\w-]+)`);
  const options = { httpOnly: true, secure: isSecure, sameSite: 'strict', path: '/' };

  return {
    /**
     * The token, or null. Throws when the request does not come from an allowed
     * origin: browsers attach cookies by themselves, also when another page
     * causes the request. They always send Origin with a POST.
     */
    read(req) {
      const token = pattern.exec(req.get('Cookie') ?? '')?.[1] ?? null;
      if (token && !allowedOrigins.includes(req.get('Origin'))) {
        throw forbiddenError('This origin may not use the session cookie.');
      }
      return token;
    },
    set: (res, token, expires) => res.cookie(name, token, { ...options, expires }),
    clear: (res) => res.clearCookie(name, options),
  };
}
