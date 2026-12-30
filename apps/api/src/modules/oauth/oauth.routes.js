import cors from 'cors';
import express, { Router } from 'express';
import { forbiddenError } from '../../lib/errors.js';
import { getRequestContext } from '../../lib/request-context.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { validate } from '../../middleware/validate.js';
import { toEnrollmentResponse } from '../mfa/mfa.schemas.js';
import { readBearerToken } from '../authentication/bearer-token.js';
import { getLoginLimits, getRefreshLimits } from '../authentication/credential-limits.js';
import { END_USER_LOGIN_LIMITS } from '../end-user-authentication/end-user-authentication.routes.js';
import { sendPublicKeys } from '../oidc/well-known.routes.js';
import { invalidRequest } from './oauth-errors.js';
import { OAUTH_PATHS } from './oauth-paths.js';
import { authorizationErrorPage, oauthErrorHandler } from './oauth-error-handler.js';
import {
  approveBody,
  interactionParams,
  mfaBody,
  mfaSetupBody,
  signInBody,
  ssoBody,
  toOAuthTokenResponse,
} from './oauth.schemas.js';

const BODY_LIMIT = '20kb';
/** Goes into a URL, which has to fit into the headers of a request. */
const AUTHORIZE_BODY_LIMIT = '8kb';
const FORM = 'application/x-www-form-urlencoded';
const PER_SOURCE = 3000;

const noStore = (_req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
  next();
};

/** RFC 6749 allows only form bodies here, and no parameter twice. */
function requireForm(req, _res, next) {
  if (!req.is(FORM)) {
    throw invalidRequest(`The body must be ${FORM}.`);
  }
  const repeated = Object.keys(req.body).find((name) => typeof req.body[name] !== 'string');
  if (repeated) throw invalidRequest('A parameter must not be repeated.');
  // An empty parameter counts as left out.
  req.body = Object.fromEntries(Object.entries(req.body).filter(([, value]) => value !== ''));
  next();
}

/** For clients. No cookies are read here, so any website may call them. */
function createClientRouter({
  tokenService,
  userInfoService,
  authenticateClient,
  publicKeys,
  rateLimit,
}) {
  const router = Router();
  router.use(
    cors({
      origin: '*',
      methods: ['GET', 'POST'],
      exposedHeaders: ['WWW-Authenticate', 'Retry-After'],
      maxAge: 600,
    }),
  );

  // The first address of the keys. Clients find the other one in the metadata.
  router.get('/jwks', (_req, res) => {
    sendPublicKeys(res, publicKeys);
  });

  const userInfoLimits = getRefreshLimits({ name: 'oauth-userinfo', perSource: PER_SOURCE });
  const userInfo = [
    noStore,
    userInfoLimits.map(rateLimit),
    async (req, res) => {
      const token = readBearerToken(req);
      res.json(await userInfoService.get({ token, request: getRequestContext(req) }));
    },
  ];
  router.get('/userinfo', userInfo);
  router.post('/userinfo', userInfo);

  const limits = getRefreshLimits({ name: 'oauth-token', perSource: PER_SOURCE });
  const forClients = [
    noStore,
    limits.map(rateLimit),
    express.urlencoded({ extended: false, limit: BODY_LIMIT }),
    requireForm,
    async (req, _res, next) => {
      const request = getRequestContext(req);
      const { body } = req;
      const client = await authenticateClient({ header: req.get('Authorization'), body, request });
      req.oauth = { client, body, request };
      next();
    },
  ];
  router.post('/token', forClients, async (req, res) => {
    res.json(toOAuthTokenResponse(await tokenService.issue(req.oauth)));
  });
  router.post('/revoke', forClients, async (req, res) => {
    await tokenService.revoke(req.oauth);
    res.status(200).end();
  });
  router.post('/introspect', forClients, async (req, res) => {
    res.json(await tokenService.introspect(req.oauth));
  });
  router.use(oauthErrorHandler);
  return router;
}

/** For the sign-in page of IdentityHub, and no other website. */
function createInteractionRouter({
  authorizationService,
  federationService,
  cookies,
  webAppUrl,
  rateLimit,
}) {
  const router = Router();
  router.use(cors({ origin: webAppUrl, credentials: true, methods: ['GET', 'POST'] }));
  router.use(noStore);
  // Browsers attach cookies by themselves, and always send Origin with a POST.
  router.use((req, _res, next) => {
    if (req.method !== 'GET' && req.get('Origin') !== webAppUrl) {
      throw forbiddenError('This origin may not continue a sign-in.');
    }
    next();
  });
  router.use(express.json({ limit: BODY_LIMIT }));

  const loadInteraction = async (req, _res, next) => {
    const interaction = await authorizationService.loadInteraction({
      id: req.valid.params.interactionId,
      browserToken: cookies.readBrowser(req),
    });
    const { applicationId } = interaction.pending;
    req.interaction = {
      interaction,
      signInToken: cookies.readSignIn(req, applicationId),
      request: getRequestContext(req),
    };
    next();
  };
  const interaction = [validate({ params: interactionParams }), loadInteraction];
  // The same limits as for signing in through the application, with one count.
  const loginLimits = getLoginLimits({
    ...END_USER_LOGIN_LIMITS,
    accountOf: (req) => {
      const { organizationId } = req.interaction.interaction.pending;
      return `${organizationId} ${req.valid.body.email}`;
    },
  });

  router.get('/:interactionId', interaction, async (req, res) => {
    res.json(await authorizationService.getStep(req.interaction));
  });
  router.post(
    '/:interactionId/sign-in',
    validate({ params: interactionParams, body: signInBody }),
    loadInteraction,
    loginLimits.map(rateLimit),
    async (req, res) => {
      const { signInToken: previousToken, ...input } = req.interaction;
      const { next, signInToken } = await authorizationService.signIn({
        ...input,
        ...req.valid.body,
        previousToken,
      });
      if (signInToken) {
        cookies.setSignIn(res, input.interaction.pending.applicationId, signInToken);
      }
      res.json(next);
    },
  );

  // On top of the limits of the challenge and the factor in PostgreSQL.
  const mfaLimits = getLoginLimits({
    name: 'end-user-mfa',
    perSource: 600,
    accountOf: (req) => req.interaction.interaction.pending.mfa?.id ?? 'none',
  }).map(rateLimit);
  const answerMfa =
    ({ isEnrollment }) =>
    async (req, res) => {
      const { interaction: waiting, signInToken: previousToken, request } = req.interaction;
      const { next, signInToken } = await authorizationService.verifyMfa({
        interaction: waiting,
        code: req.valid.body,
        isEnrollment,
        previousToken,
        request,
      });
      cookies.setSignIn(res, waiting.pending.applicationId, signInToken);
      res.json(next);
    };
  router.post(
    '/:interactionId/mfa',
    validate({ params: interactionParams, body: mfaBody }),
    loadInteraction,
    mfaLimits,
    answerMfa({ isEnrollment: false }),
  );
  router.post('/:interactionId/mfa-setup', interaction, mfaLimits, async (req, res) => {
    res
      .status(201)
      .json(toEnrollmentResponse(await authorizationService.startMfaSetup(req.interaction)));
  });
  router.post(
    '/:interactionId/mfa-setup/verify',
    validate({ params: interactionParams, body: mfaSetupBody }),
    loadInteraction,
    mfaLimits,
    answerMfa({ isEnrollment: true }),
  );
  router.post('/:interactionId/continue', interaction, async (req, res) => {
    res.json(await authorizationService.resume(req.interaction));
  });
  router.post(
    '/:interactionId/sso',
    validate({ params: interactionParams, body: ssoBody }),
    loadInteraction,
    getRefreshLimits({ name: 'sso-start', perSource: PER_SOURCE }).map(rateLimit),
    async (req, res) => {
      const { interaction: waiting, request } = req.interaction;
      const { email } = req.valid.body;
      const browserToken = cookies.readBrowser(req);
      res.json(
        await federationService.start({ interaction: waiting, email, browserToken, request }),
      );
    },
  );
  router.post('/:interactionId/sign-out', interaction, async (req, res) => {
    const step = await authorizationService.signOut(req.interaction);
    cookies.clearSignIn(res, req.interaction.interaction.pending.applicationId);
    res.json(step);
  });
  router.post(
    '/:interactionId/approve',
    validate({ params: interactionParams, body: approveBody }),
    loadInteraction,
    async (req, res) => {
      res.json(await authorizationService.approve({ ...req.interaction, ...req.valid.body }));
    },
  );
  router.post('/:interactionId/deny', interaction, async (req, res) => {
    res.json(await authorizationService.deny(req.interaction));
  });
  router.use(errorHandler);
  return router;
}

/** For browsers that an application sends here. Not readable by any script. */
function createAuthorizationRouter({ authorizationService, cookies, webAppUrl, rateLimit }) {
  const router = Router();
  const limits = getRefreshLimits({ name: 'oauth-authorize', perSource: PER_SOURCE });
  router.use(noStore, limits.map(rateLimit));

  // OpenID Connect Core section 3.1.2.1. Continues as a GET, because browsers
  // leave cookies out of a form that another website submits.
  router.post('/', express.text({ type: FORM, limit: AUTHORIZE_BODY_LIMIT }), (req, res) => {
    const parameters = new URLSearchParams(typeof req.body === 'string' ? req.body : '');
    res.status(303).set('Location', `${OAUTH_PATHS.AUTHORIZE}?${parameters}`).end();
  });
  router.get('/', async (req, res) => {
    // Not `req.query`, which hides what was repeated in some cases.
    const { searchParams: parameters } = new URL(req.originalUrl, 'http://localhost');
    const { redirectTo, interactionId, error } = await authorizationService.authorize({
      parameters,
      browserToken: cookies.ensureBrowser(req, res),
      readSignIn: (applicationId) => cookies.readSignIn(req, applicationId),
      request: getRequestContext(req),
    });
    if (error?.statusCode >= 500) res.err = error;
    // Set by hand, because `res.redirect` would encode the registered address again.
    const location = redirectTo ?? `${webAppUrl}/authorize?request=${interactionId}`;
    res.status(302).set('Location', location).end();
  });
  router.use(authorizationErrorPage);
  return router;
}

/**
 * The OAuth 2.0 endpoints, mounted at /oauth. Each group has its own rules for
 * other websites and its own format for errors, so this goes before the
 * middleware that the rest of the API shares.
 */
export function createOAuthRouter(dependencies) {
  const router = Router();
  router.use('/authorize', createAuthorizationRouter(dependencies));
  router.use('/interactions', createInteractionRouter(dependencies));
  router.use(createClientRouter(dependencies));
  return router;
}
