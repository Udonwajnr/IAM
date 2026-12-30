import { getRequestContext } from '../../lib/request-context.js';
import { invalidRefreshTokenError } from '../sessions/session.service.js';
import { toChallengeResponse, toEnrollmentResponse } from '../mfa/mfa.schemas.js';
import { toLoginResponse, toTokenResponse } from './authentication.schemas.js';

export function createAuthenticationController({
  authenticationService,
  mfaSignIn,
  sessionService,
  refreshCookie,
}) {
  /** Puts the refresh token in the cookie or in the body, never in both. */
  function deliver(res, tokens, isCookie) {
    if (!isCookie) return tokens;
    refreshCookie.set(res, tokens.refreshToken, tokens.refreshTokenExpiresAt);
    return { ...tokens, refreshToken: undefined };
  }

  const complete = (res, { user, tokens }, tokenTransport) =>
    toLoginResponse({ user, tokens: deliver(res, tokens, tokenTransport === 'cookie') });

  return {
    async login(req, res) {
      const { tokenTransport, ...credentials } = req.valid.body;
      const { challenge, ...signedIn } = await authenticationService.login({
        ...credentials,
        request: getRequestContext(req),
      });
      res.json(
        challenge ? toChallengeResponse(challenge) : complete(res, signedIn, tokenTransport),
      );
    },

    /** The step after the password. See mfa-sign-in.routes.js. */
    mfa: {
      async verify(req, res) {
        const { challengeToken, tokenTransport, ...code } = req.valid.body;
        const request = getRequestContext(req);
        const { account: user, tokens } = await mfaSignIn.verify({ challengeToken, code, request });
        res.json(complete(res, { user, tokens }, tokenTransport));
      },
      async startEnrollment(req, res) {
        const { challengeToken } = req.valid.body;
        const request = getRequestContext(req);
        const started = await mfaSignIn.startEnrollment({ challengeToken, request });
        res.status(201).json(toEnrollmentResponse(started));
      },
      async confirmEnrollment(req, res) {
        const { tokenTransport, ...input } = req.valid.body;
        const {
          recoveryCodes,
          account: user,
          tokens,
        } = await mfaSignIn.confirmEnrollment({
          ...input,
          request: getRequestContext(req),
        });
        res.json({ ...complete(res, { user, tokens }, tokenTransport), recoveryCodes });
      },
    },

    /**
     * The new token leaves the way the old one came. A script in the dashboard
     * could otherwise ask for the cookie's token in the body, and steal it.
     */
    async refresh(req, res) {
      const fromBody = req.valid.body.refreshToken;
      const fromCookie = fromBody ? null : refreshCookie.read(req);
      const refreshToken = fromBody ?? fromCookie;
      try {
        if (!refreshToken) throw invalidRefreshTokenError();
        const request = getRequestContext(req);
        const tokens = await sessionService.refresh({ refreshToken, request });
        res.json(toTokenResponse(deliver(res, tokens, Boolean(fromCookie))));
      } catch (err) {
        if (fromCookie && err.statusCode === 401) refreshCookie.clear(res);
        throw err;
      }
    },
  };
}
