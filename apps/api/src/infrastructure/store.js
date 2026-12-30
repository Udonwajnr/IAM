import {
  createApplicationRoleRepository,
  createEndUserRoleRepository,
} from '../modules/application-roles/application-role.repository.js';
import { createApplicationRepository } from '../modules/applications/application.repository.js';
import { createAuditRepository } from '../modules/audit/audit.repository.js';
import { createAlertRepository } from '../modules/monitoring/alert.repository.js';
import { createDomainRepository } from '../modules/domains/domain.repository.js';
import { createEndUserCredentialRepository } from '../modules/end-users/end-user-credential.repository.js';
import { createEndUserIdentityRepository } from '../modules/end-users/end-user-identity.repository.js';
import {
  createBrowserSessionRepository,
  createEndUserSessionRepository,
} from '../modules/end-users/end-user-session.repository.js';
import { createEndUserRepository } from '../modules/end-users/end-user.repository.js';
import { createInvitationRepository } from '../modules/invitations/invitation.repository.js';
import {
  createEndUserMfaRepository,
  createUserMfaRepository,
} from '../modules/mfa/mfa.repository.js';
import { createMfaPolicyRepository } from '../modules/mfa/mfa-policy.repository.js';
import { createMembershipRepository } from '../modules/memberships/membership.repository.js';
import {
  createAuthorizationCodeRepository,
  createOAuthConsentRepository,
  createOAuthScopeRepository,
} from '../modules/oauth/oauth.repository.js';
import { createSubjectSectorRepository } from '../modules/oidc/subject-sector.repository.js';
import { createOrganizationRepository } from '../modules/organizations/organization.repository.js';
import { createPolicyRepository } from '../modules/policies/policy.repository.js';
import { createRoleRepository } from '../modules/roles/role.repository.js';
import { createSessionRepository } from '../modules/sessions/session.repository.js';
import {
  createSsoConnectionRepository,
  createSsoPolicyRepository,
} from '../modules/sso/sso.repository.js';
import { createStatisticsRepository } from '../modules/statistics/statistics.repository.js';
import { createUserCredentialRepository } from '../modules/users/user-credential.repository.js';
import { createUserRepository } from '../modules/users/user.repository.js';

function createRepositories(client, { onSessionsRevoked, onAuditEvent, onAuditFailure }) {
  return {
    applicationRoles: createApplicationRoleRepository(client),
    applications: createApplicationRepository(client),
    auditEvents: createAuditRepository(client, {
      onRecorded: onAuditEvent,
      onFailure: onAuditFailure,
    }),
    authorizationCodes: createAuthorizationCodeRepository(client),
    browserSessions: createBrowserSessionRepository(client, { onSessionsRevoked }),
    domains: createDomainRepository(client),
    endUserCredentials: createEndUserCredentialRepository(client),
    endUserIdentities: createEndUserIdentityRepository(client),
    endUserRoles: createEndUserRoleRepository(client),
    endUserMfa: createEndUserMfaRepository(client),
    endUsers: createEndUserRepository(client),
    endUserSessions: createEndUserSessionRepository(client, { onSessionsRevoked }),
    invitations: createInvitationRepository(client),
    memberships: createMembershipRepository(client),
    mfaPolicies: createMfaPolicyRepository(client),
    oauthConsents: createOAuthConsentRepository(client),
    oauthScopes: createOAuthScopeRepository(client),
    organizations: createOrganizationRepository(client),
    policies: createPolicyRepository(client),
    roles: createRoleRepository(client),
    securityAlerts: createAlertRepository(client),
    sessions: createSessionRepository(client, { onSessionsRevoked }),
    ssoConnections: createSsoConnectionRepository(client),
    ssoPolicies: createSsoPolicyRepository(client),
    statistics: createStatisticsRepository(client),
    subjectSectors: createSubjectSectorRepository(client),
    userCredentials: createUserCredentialRepository(client),
    userMfa: createUserMfaRepository(client),
    users: createUserRepository(client),
  };
}

/**
 * All repositories, plus `transaction`, which passes the callback a set bound
 * to one database transaction. Inside it, use only the set that was passed.
 *
 * Every revocation of sessions, by any service, reaches the cache from here,
 * and only once it is committed. The same is true for audit events.
 *
 * @param onAuditEvent Receives every event that was stored. Must not throw.
 * @param onAuditFailure Called when one could not be stored, which also fails
 *   the operation it belongs to.
 */
export function createStore(
  client,
  { sessionCache, onAuditEvent = () => {}, onAuditFailure = () => {} },
) {
  return {
    ...createRepositories(client, {
      onSessionsRevoked: sessionCache.markRevoked,
      onAuditEvent,
      onAuditFailure,
    }),

    async transaction(callback) {
      const revokedKeys = [];
      const auditEvents = [];
      const observers = {
        onSessionsRevoked: (keys) => revokedKeys.push(...keys),
        onAuditEvent: (event) => auditEvents.push(event),
        onAuditFailure,
      };
      const result = await client.$transaction((tx) => callback(createRepositories(tx, observers)));
      auditEvents.forEach(onAuditEvent);
      await sessionCache.markRevoked(revokedKeys);
      return result;
    },
  };
}
