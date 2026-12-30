import express, { Router } from 'express';
import { z } from 'zod';
import { getRequestContext } from '../../lib/request-context.js';
import { getRefreshLimits } from '../authentication/credential-limits.js';
import { authorizationErrorPage } from '../oauth/oauth-error-handler.js';
import { ExpiredSignInError } from '../oauth/oauth-errors.js';

const PER_SOURCE = 1000;
/** Responses with many attributes and a long certificate chain are this large. */
const SAML_BODY_LIMIT = '256kb';

/**
 * Where identity providers send people back to, mounted at /sso. Only browsers
 * come here, on their way from another site, so every answer is a redirect or a
 * page, and nothing is readable by a script.
 */
export function createSsoRouter({
  federationService,
  serviceProvider,
  cookies,
  webAppUrl,
  rateLimit,
}) {
  const router = Router();
  const limits = getRefreshLimits({ name: 'sso-callback', perSource: PER_SOURCE });
  router.use((_req, res, next) => {
    // The address contains a code or a token. No other site may learn it.
    res.set({
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  }, limits.map(rateLimit));

  router.param('connectionId', (_req, _res, next, id) => {
    next(z.uuid().safeParse(id).success ? undefined : new ExpiredSignInError());
  });
  // Not `req.query`, which hides what was repeated in some cases.
  const readParameters = (req) => new URL(req.originalUrl, 'http://localhost').searchParams;
  const readBrowser = (req) => ({
    browserToken: cookies.readBrowser(req),
    readSignIn: (applicationId) => cookies.readSignIn(req, applicationId),
    request: getRequestContext(req),
  });
  const redirect = (res, location) => res.status(303).set('Location', location).end();

  /** On to the client, or to the sign-in page for whatever is left to do. */
  function send(res, { signInToken, applicationId, redirectTo, interactionId }) {
    if (signInToken) cookies.setSignIn(res, applicationId, signInToken);
    redirect(res, redirectTo ?? `${webAppUrl}/authorize?request=${interactionId}`);
  }

  router.get('/oidc/:connectionId/callback', async (req, res) => {
    const { connectionId } = req.params;
    const parameters = readParameters(req);
    send(
      res,
      await federationService.finishOidc({ connectionId, parameters, ...readBrowser(req) }),
    );
  });

  router.post(
    '/saml/:connectionId/acs',
    express.urlencoded({ extended: false, limit: SAML_BODY_LIMIT, parameterLimit: 10 }),
    async (req, res) => {
      const { SAMLResponse: samlResponse, RelayState: relayState } = req.body ?? {};
      if (typeof samlResponse !== 'string' || typeof relayState !== 'string') {
        throw new ExpiredSignInError();
      }
      const { connectionId } = req.params;
      const resultId = await federationService.receiveSaml({
        connectionId,
        samlResponse,
        relayState,
        request: getRequestContext(req),
      });
      const path = serviceProvider.samlCompletionPath({ id: connectionId });
      redirect(res, `${path}?result=${resultId}`);
    },
  );
  router.get('/saml/:connectionId/complete', async (req, res) => {
    const { connectionId } = req.params;
    const resultId = readParameters(req).get('result');
    send(res, await federationService.finishSaml({ connectionId, resultId, ...readBrowser(req) }));
  });
  router.use(authorizationErrorPage);
  return router;
}
