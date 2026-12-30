import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { PROFILES_READ } from '../authorization/operations.js';
import { credentialsBody } from '../authentication/authentication.schemas.js';
import {
  getLoginLimits,
  getRefreshLimits,
  getRegistrationLimits,
} from '../authentication/credential-limits.js';
import { createMfaSignInRouter } from '../mfa/mfa-sign-in.routes.js';
import { createSessionRouter } from '../sessions/session.routes.js';
import {
  applicationParams,
  endUserRefreshBody,
  profileParams,
  registerBody,
} from './end-user-authentication.schemas.js';

/** Shared by all ways to sign in with a password, so that they count together. */
export const END_USER_LOGIN_LIMITS = {
  name: 'end-user-login',
  // Higher than for administrators: a customer's server may sign in many
  // people from one address.
  perSource: 300,
};

/**
 * For the end users of an application. Mount before the authentication
 * middleware for administrative users, which would reject them.
 */
export function createEndUserAuthenticationRouter({
  controller,
  sessionController,
  ownConsentRouter,
  ownMfaRouter,
  requireEndUser,
  requireApplicationPermission,
  rateLimit,
}) {
  const registrationLimits = getRegistrationLimits({ name: 'end-user-registration' });
  const loginLimits = getLoginLimits({
    ...END_USER_LOGIN_LIMITS,
    // The account is the same in all applications of the organization, so
    // switching between them must not give more attempts.
    accountOf: ({ valid }) => `${valid.params.organizationId.toLowerCase()} ${valid.body.email}`,
  });

  const refreshLimits = getRefreshLimits({ name: 'end-user-refresh', perSource: 3000 });

  const router = Router({ mergeParams: true });
  router.post(
    '/register',
    validate({ params: applicationParams, body: registerBody }),
    registrationLimits.map(rateLimit),
    controller.register,
  );
  router.post(
    '/login',
    validate({ params: applicationParams, body: credentialsBody }),
    loginLimits.map(rateLimit),
    controller.login,
  );
  router.post(
    '/refresh',
    validate({ params: applicationParams, body: endUserRefreshBody }),
    refreshLimits.map(rateLimit),
    controller.refresh,
  );

  router.use(
    '/mfa/challenge',
    createMfaSignInRouter({
      controller: controller.mfa,
      name: 'end-user-mfa',
      perSource: 600,
      params: applicationParams,
      rateLimit,
    }),
  );

  // Everything below is for signed-in end users.
  router.use(requireEndUser);
  router.use(
    rateLimit({
      name: 'end-user-api',
      limit: 300,
      windowSeconds: 60,
      keyOf: (req) => req.endUser.owner.endUserId,
    }),
  );
  router.get('/me', controller.getCurrent);
  router.get('/permissions', controller.getAccess);
  router.get(
    '/profiles/:endUserId',
    validate({ params: profileParams }),
    requireApplicationPermission(PROFILES_READ),
    controller.getProfile,
  );
  router.use('/consent', ownConsentRouter);
  router.use('/mfa', ownMfaRouter);
  router.use(createSessionRouter({ controller: sessionController }));
  return router;
}
