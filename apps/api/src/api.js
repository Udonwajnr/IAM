import { Router } from 'express';
import { createRateLimit } from './middleware/rate-limit.js';
import { createApplicationRouter } from './modules/applications/application.routes.js';
import { createScopeService } from './modules/applications/scope.service.js';
import { createApplicationService } from './modules/applications/application.service.js';
import { createAuthenticationController } from './modules/authentication/authentication.controller.js';
import { tokenTransportField } from './modules/authentication/authentication.schemas.js';
import { createAuthenticationSettingsRouter } from './modules/authentication/authentication-settings.routes.js';
import { createPasswordChangeService } from './modules/authentication/password-change.service.js';
import {
  createLoginRouter,
  createPasswordRouter,
} from './modules/authentication/authentication.routes.js';
import { createAuthenticationService } from './modules/authentication/authentication.service.js';
import { createRequireAuthentication } from './modules/authentication/require-authentication.js';
import { createApplicationRoleController } from './modules/application-roles/application-role.controller.js';
import { createApplicationRoleRouter } from './modules/application-roles/application-role.routes.js';
import { createApplicationRoleService } from './modules/application-roles/application-role.service.js';
import { createEndUserRoleService } from './modules/application-roles/end-user-role.service.js';
import { applicationAuthorizationService } from './modules/authorization/application-authorization.service.js';
import { authorizationService } from './modules/authorization/authorization.service.js';
import {
  createDenialRecorder,
  createRequireApplicationPermission,
  createRequirePermission,
} from './modules/authorization/require-permission.js';
import { createAuditRouter } from './modules/audit/audit.routes.js';
import { createAuditService } from './modules/audit/audit.service.js';
import { createDomainRouter } from './modules/domains/domain.routes.js';
import { createDomainService } from './modules/domains/domain.service.js';
import { createEndUserAuthenticationController } from './modules/end-user-authentication/end-user-authentication.controller.js';
import { createEndUserAuthenticationRouter } from './modules/end-user-authentication/end-user-authentication.routes.js';
import { createEndUserAuthenticationService } from './modules/end-user-authentication/end-user-authentication.service.js';
import { createRequireEndUser } from './modules/end-user-authentication/require-end-user.js';
import { createEndUserIdentityService } from './modules/end-users/end-user-identity.service.js';
import { createEndUserController } from './modules/end-users/end-user.controller.js';
import { createEndUserRouter } from './modules/end-users/end-user.routes.js';
import { createConsentRouter, createOwnConsentRouter } from './modules/consents/consent.routes.js';
import { createConsentService } from './modules/consents/consent.service.js';
import { createEndUserSessionService } from './modules/end-users/end-user-session.service.js';
import { createEndUserService } from './modules/end-users/end-user.service.js';
import { createInvitationController } from './modules/invitations/invitation.controller.js';
import {
  createInvitationAcceptanceRouter,
  createInvitationRouter,
} from './modules/invitations/invitation.routes.js';
import { createInvitationService } from './modules/invitations/invitation.service.js';
import { createMembershipController } from './modules/memberships/membership.controller.js';
import { createMembershipRouter } from './modules/memberships/membership.routes.js';
import { createMembershipService } from './modules/memberships/membership.service.js';
import { createAuthorizationService } from './modules/oauth/authorization.service.js';
import { createClientAuthentication } from './modules/oauth/client-authentication.js';
import { createOAuthRouter } from './modules/oauth/oauth.routes.js';
import { createTokenLookup } from './modules/oauth/token-lookup.js';
import { createTokenService } from './modules/oauth/token.service.js';
import { createProviderMetadata } from './modules/oidc/metadata.js';
import { createUserInfoService } from './modules/oidc/userinfo.service.js';
import { createWellKnownRouter } from './modules/oidc/well-known.routes.js';
import { createChallenges } from './modules/mfa/challenges.js';
import { createEnrollment } from './modules/mfa/enrollment.js';
import { createFactorVerification } from './modules/mfa/factor-verification.js';
import { endUserMfa, userMfa } from './modules/mfa/mfa-domains.js';
import { createMfaPolicyRouter } from './modules/mfa/mfa-policy.routes.js';
import { createMfaPolicyService } from './modules/mfa/mfa-policy.service.js';
import { createMfaSignInRouter } from './modules/mfa/mfa-sign-in.routes.js';
import { createMfaRouter } from './modules/mfa/mfa.routes.js';
import { createMfaSignInService } from './modules/mfa/mfa-sign-in.service.js';
import { createMfaManagementService, createStepUpService } from './modules/mfa/step-up.service.js';
import { createAlertRouter } from './modules/monitoring/alert.routes.js';
import { createAlertService } from './modules/monitoring/alert.service.js';
import { createOrganizationController } from './modules/organizations/organization.controller.js';
import { createOrganizationRouter } from './modules/organizations/organization.routes.js';
import { createOrganizationService } from './modules/organizations/organization.service.js';
import { createPolicyController } from './modules/policies/policy.controller.js';
import { createPolicyRouter } from './modules/policies/policy.routes.js';
import { createPolicyService } from './modules/policies/policy.service.js';
import { createRoleController } from './modules/roles/role.controller.js';
import { createRoleRouter } from './modules/roles/role.routes.js';
import { createRoleService } from './modules/roles/role.service.js';
import {
  browserSessions,
  clientSessions,
  endUserSessions,
  userSessions,
} from './modules/sessions/session-domains.js';
import { createSessionController } from './modules/sessions/session.controller.js';
import { createSessionRouter } from './modules/sessions/session.routes.js';
import { createSessionService } from './modules/sessions/session.service.js';
import { createConnectionCheck } from './modules/sso/connection-check.js';
import { createFederationService } from './modules/sso/federation.service.js';
import { createOidcProvider } from './modules/sso/oidc-provider.js';
import { createSamlProvider } from './modules/sso/saml-provider.js';
import { createServiceProvider } from './modules/sso/service-provider.js';
import {
  createSsoConnectionRouter,
  createSsoPolicyRouter,
} from './modules/sso/sso-connection.routes.js';
import {
  createSsoConnectionService,
  secretContextOf,
} from './modules/sso/sso-connection.service.js';
import { createSsoPolicyService } from './modules/sso/sso-policy.service.js';
import { createSsoRouter } from './modules/sso/sso.routes.js';
import { createStatisticsRouter } from './modules/statistics/statistics.routes.js';
import { createStatisticsService } from './modules/statistics/statistics.service.js';
import { createUserController } from './modules/users/user.controller.js';
import {
  createAuthenticatedUserRouter,
  createCurrentUserRouter,
} from './modules/users/user.routes.js';
import { createUserService } from './modules/users/user.service.js';

/**
 * Builds the routers for /api/v1, /oauth, /.well-known and /sso. Administrative
 * users and end users have separate middleware. Every route added after `createRequireAuthentication`
 * requires a signed-in administrative user.
 *
 * @param store From `createStore`, with the same `sessionCache`.
 * @param settings What is configured for signing in, to show to members.
 * @param ssoTransactions, replayCache See sso-transactions.js.
 * @param outboundFetch For addresses that customers typed in.
 * @param allowLocalProviders For development: identity providers without https.
 * @param resolveTxt Looks up TXT records.
 * @param recoveryCodeCount How many recovery codes people get at once.
 */
export function createApi({
  store,
  accessTokens,
  idTokens,
  sessionCache,
  sessionLifetimes,
  refreshCookie,
  passwordHasher,
  passwordPolicy,
  rateLimiter,
  invitationDelivery,
  webAppUrl,
  pendingRequests,
  browserCookies,
  secretBox,
  ssoTransactions,
  replayCache,
  outboundFetch,
  allowLocalProviders = false,
  resolveTxt,
  recoveryCodeCount = 10,
  settings,
  logger,
}) {
  const shared = { store, authorization: authorizationService };
  const rateLimit = createRateLimit({ rateLimiter, logger });
  /** Proving again who one is, and managing one's own second factor. */
  function createOwnMfa({ domain, sessionDomain, findPassword }) {
    const stepUp = createStepUpService({
      store,
      domain,
      sessionDomain,
      challenges: createChallenges({ domain }),
      verification: createFactorVerification({ domain, secretBox }),
      async verifyPassword(repositories, owner, password) {
        const credential = await findPassword(repositories, owner);
        const { isValid } = await passwordHasher.verify(password, credential?.passwordHash);
        return isValid && Boolean(credential?.passwordHash);
      },
    });
    const enrollment = createEnrollment({ domain, secretBox, recoveryCodeCount });
    const management = createMfaManagementService({
      store,
      domain,
      sessionDomain,
      enrollment,
      stepUp,
    });
    return { stepUp, management };
  }
  const userOwnMfa = createOwnMfa({
    domain: userMfa,
    sessionDomain: userSessions,
    findPassword: async ({ users, userCredentials }, { userId }) =>
      userCredentials.findForLogin((await users.findActiveById(userId)).normalizedEmail),
  });
  const endUserOwnMfa = createOwnMfa({
    domain: endUserMfa,
    sessionDomain: endUserSessions,
    findPassword: async ({ endUsers, endUserCredentials }, { organizationId, endUserId }) => {
      const { normalizedEmail } = await endUsers.findActiveById({ organizationId, endUserId });
      return endUserCredentials.findForLogin({ organizationId, normalizedEmail });
    },
  });
  const requirePermission = createRequirePermission({ ...shared, stepUp: userOwnMfa.stepUp });

  const organizationController = createOrganizationController({
    organizationService: createOrganizationService(shared),
  });
  const roleController = createRoleController({ roleService: createRoleService(shared) });
  const policyController = createPolicyController({
    policyService: createPolicyService({
      ...shared,
      applicationAuthorization: applicationAuthorizationService,
    }),
  });
  const applicationRoleController = createApplicationRoleController({
    applicationRoleService: createApplicationRoleService(shared),
    endUserRoleService: createEndUserRoleService(shared),
  });
  const membershipController = createMembershipController({
    membershipService: createMembershipService(shared),
  });
  const invitationController = createInvitationController({
    invitationService: createInvitationService({
      ...shared,
      delivery: invitationDelivery,
      webAppUrl,
      logger,
    }),
  });

  const endUserController = createEndUserController({
    endUserService: createEndUserService(shared),
    endUserIdentityService: createEndUserIdentityService(shared),
    endUserSessionService: createEndUserSessionService(shared),
  });
  const userController = createUserController({ userService: createUserService({ store }) });

  const sessionService = createSessionService({
    store,
    accessTokens,
    cache: sessionCache,
    domain: userSessions,
    lifetimes: sessionLifetimes.user,
  });
  const getUserCaller = ({ auth }) => ({
    owner: { userId: auth.userId },
    sessionId: auth.sessionId,
    request: auth.request,
  });
  const sessionController = createSessionController({
    sessionService,
    getCaller: getUserCaller,
    onCurrentEnded: refreshCookie.clear,
  });
  const createEndUserSessions = (domain, lifetimes) =>
    createSessionService({ store, accessTokens, cache: sessionCache, domain, lifetimes });
  const endUserSessionService = createEndUserSessions(endUserSessions, sessionLifetimes.endUser);
  const browserSessionService = createEndUserSessions(browserSessions, sessionLifetimes.browser);

  /** The step after the first factor, for one kind of account and session. */
  const createMfaSignIn = (domain, options) =>
    createMfaSignInService({
      store,
      domain,
      challenges: createChallenges({ domain }),
      verification: createFactorVerification({ domain, secretBox }),
      enrollment: createEnrollment({ domain, secretBox, recoveryCodeCount }),
      ...options,
    });
  const createEndUserMfaSignIn = (service, sessionDomain) =>
    createMfaSignIn(endUserMfa, {
      sessionService: service,
      sessionDomain,
      sessionScope: { sessionType: sessionDomain.kind.type },
    });
  const userMfaSignIn = createMfaSignIn(userMfa, { sessionService, sessionDomain: userSessions });
  const endUserMfaSignIn = createEndUserMfaSignIn(endUserSessionService, endUserSessions);
  const browserMfaSignIn = createEndUserMfaSignIn(browserSessionService, browserSessions);
  const authenticationController = createAuthenticationController({
    authenticationService: createAuthenticationService({
      store,
      passwordHasher,
      sessionService,
      mfaSignIn: userMfaSignIn,
    }),
    mfaSignIn: userMfaSignIn,
    sessionService,
    refreshCookie,
  });
  /** The same way to sign in for each kind of session that can follow. */
  const createEndUserAuthentication = (service, sessionDomain, mfaSignIn) =>
    createEndUserAuthenticationService({
      store,
      passwordHasher,
      passwordPolicy,
      sessionService: service,
      sessionDomain,
      mfaSignIn,
      applicationAuthorization: applicationAuthorizationService,
    });
  const endUserAuthenticationController = createEndUserAuthenticationController({
    endUserAuthenticationService: createEndUserAuthentication(
      endUserSessionService,
      endUserSessions,
      endUserMfaSignIn,
    ),
    mfaSignIn: endUserMfaSignIn,
  });
  const consentService = createConsentService(shared);

  const { issuer } = accessTokens;
  const publicKeys = { keys: [...accessTokens.keySet.jwks, ...idTokens.keySet.jwks] };
  const clientSessionService = createEndUserSessions(clientSessions, sessionLifetimes.endUser);
  const tokenLookup = createTokenLookup({ store, clientSessionService, accessTokens });
  const oauthAuthorizationService = createAuthorizationService({
    store,
    pendingRequests,
    endUserAuthentication: createEndUserAuthentication(
      browserSessionService,
      browserSessions,
      browserMfaSignIn,
    ),
    mfaSignIn: browserMfaSignIn,
    browserSessionService,
    issuer,
  });

  const serviceProvider = createServiceProvider({ issuer });
  const oidcProvider = createOidcProvider({
    serviceProvider,
    fetch: outboundFetch,
    readSecret: ({ clientSecretEncrypted, ...connection }) =>
      clientSecretEncrypted &&
      secretBox.decrypt(clientSecretEncrypted, secretContextOf(connection)),
    allowLocal: allowLocalProviders,
  });
  const samlProvider = createSamlProvider({ serviceProvider, replayCache });
  const federationService = createFederationService({
    store,
    transactions: ssoTransactions,
    providers: { OIDC: oidcProvider, SAML: samlProvider },
    authorizationService: oauthAuthorizationService,
    browserSessionService,
    mfaSignIn: browserMfaSignIn,
    logger,
  });
  const sso = createSsoRouter({
    federationService,
    serviceProvider,
    cookies: browserCookies,
    webAppUrl,
    rateLimit,
  });

  const oauth = createOAuthRouter({
    authorizationService: oauthAuthorizationService,
    federationService,
    tokenService: createTokenService({
      store,
      clientSessionService,
      tokenLookup,
      idTokens,
      issuer,
    }),
    userInfoService: createUserInfoService({ store, accessTokens, tokenLookup }),
    authenticateClient: createClientAuthentication({ store }),
    publicKeys,
    cookies: browserCookies,
    webAppUrl,
    rateLimit,
  });

  const wellKnown = createWellKnownRouter({
    metadata: createProviderMetadata({ issuer, idTokenAlgorithm: idTokens.keySet.algorithm }),
    publicKeys,
  });

  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.use('/auth', createLoginRouter({ controller: authenticationController, rateLimit }));
  router.use(
    '/auth/mfa/challenge',
    createMfaSignInRouter({
      controller: authenticationController.mfa,
      name: 'mfa',
      perSource: 120,
      extraFields: tokenTransportField,
      rateLimit,
    }),
  );
  router.use(
    '/organizations/:organizationId/applications/:applicationId/auth',
    createEndUserAuthenticationRouter({
      controller: endUserAuthenticationController,
      sessionController: createSessionController({
        sessionService: endUserSessionService,
        getCaller: ({ endUser }) => endUser,
      }),
      ownMfaRouter: createMfaRouter({
        ...endUserOwnMfa,
        getCaller: ({ endUser: { owner, sessionId, request } }) => ({ owner, sessionId, request }),
        name: 'end-user-own-mfa',
        rateLimit,
      }),
      ownConsentRouter: createOwnConsentRouter({ consentService }),
      requireEndUser: createRequireEndUser({
        accessTokens,
        sessionService: endUserSessionService,
        applications: store.applications,
        endUsers: store.endUsers,
      }),
      requireApplicationPermission: createRequireApplicationPermission({
        store,
        applicationAuthorization: applicationAuthorizationService,
      }),
      rateLimit,
    }),
  );

  router.use(createRequireAuthentication({ accessTokens, sessionService, users: store.users }));
  router.use(rateLimit({ name: 'api', limit: 300, windowSeconds: 60 }));

  router.use('/auth', createAuthenticatedUserRouter({ controller: userController }));
  router.use('/auth', createSessionRouter({ controller: sessionController }));
  router.use(
    '/auth/mfa',
    createMfaRouter({ ...userOwnMfa, getCaller: getUserCaller, name: 'own-mfa', rateLimit }),
  );
  router.use(
    '/auth',
    createPasswordRouter({
      passwordChangeService: createPasswordChangeService({
        store,
        passwordHasher,
        passwordPolicy,
        stepUp: userOwnMfa.stepUp,
      }),
      rateLimit,
    }),
  );
  router.use('/me', createCurrentUserRouter({ controller: userController }));
  router.use(
    '/organizations',
    createOrganizationRouter({ controller: organizationController, requirePermission, rateLimit }),
  );
  router.use(
    '/organizations/:organizationId/members',
    createMembershipRouter({ controller: membershipController, requirePermission }),
  );
  router.use(
    '/organizations/:organizationId/invitations',
    createInvitationRouter({ controller: invitationController, requirePermission, rateLimit }),
  );
  router.use(
    '/organizations/:organizationId/end-users',
    createEndUserRouter({ controller: endUserController, requirePermission }),
  );
  router.use(
    '/organizations/:organizationId/end-users/:endUserId/consents',
    createConsentRouter({ consentService, requirePermission }),
  );
  router.use(
    '/organizations/:organizationId',
    createRoleRouter({ controller: roleController, requirePermission }),
  );
  router.use(
    '/organizations/:organizationId/sso-connections',
    createSsoConnectionRouter({
      connectionService: createSsoConnectionService({
        ...shared,
        secretBox,
        checkConnection: createConnectionCheck({ oidcProvider, fetch: outboundFetch }),
        samlProvider,
        allowLocal: allowLocalProviders,
      }),
      serviceProvider,
      requirePermission,
      rateLimit,
    }),
  );
  router.use(
    '/organizations/:organizationId/sso-policy',
    createSsoPolicyRouter({ policyService: createSsoPolicyService(shared), requirePermission }),
  );
  router.use(
    '/organizations/:organizationId',
    createMfaPolicyRouter({ policyService: createMfaPolicyService(shared), requirePermission }),
  );
  router.use(
    '/organizations/:organizationId/domains',
    createDomainRouter({
      domainService: createDomainService({ ...shared, resolveTxt }),
      requirePermission,
      rateLimit,
    }),
  );
  router.use(
    '/organizations/:organizationId/policies',
    createPolicyRouter({ controller: policyController, requirePermission }),
  );
  router.use(
    '/organizations/:organizationId/applications',
    createApplicationRouter({
      applicationService: createApplicationService(shared),
      scopeService: createScopeService(shared),
      requirePermission,
    }),
  );
  router.use(
    '/organizations/:organizationId/applications/:applicationId',
    createApplicationRoleRouter({ controller: applicationRoleController, requirePermission }),
  );
  router.use(
    '/organizations/:organizationId/audit-logs',
    createAuditRouter({ auditService: createAuditService(shared), requirePermission, rateLimit }),
  );
  router.use(
    '/organizations/:organizationId/security-alerts',
    createAlertRouter({ alertService: createAlertService(shared), requirePermission }),
  );
  router.use(
    '/organizations/:organizationId/statistics',
    createStatisticsRouter({
      statisticsService: createStatisticsService(shared),
      requirePermission,
    }),
  );
  router.use(
    '/organizations/:organizationId/authentication-settings',
    createAuthenticationSettingsRouter({ settings, requirePermission }),
  );
  router.use(
    '/invitations',
    createInvitationAcceptanceRouter({ controller: invitationController, rateLimit }),
  );
  router.use(createDenialRecorder({ store, logger }));
  return { api: router, oauth, wellKnown, sso };
}
