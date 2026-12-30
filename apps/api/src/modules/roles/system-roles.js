import { PERMISSIONS } from '../authorization/permissions.js';

export const OWNER_ROLE_KEY = 'owner';

const P = PERMISSIONS;

/**
 * Roles that every organization is created with. When this changes, add a
 * migration that does the same for the organizations that already exist.
 */
export const SYSTEM_ROLES = Object.freeze([
  {
    key: OWNER_ROLE_KEY,
    name: 'Owner',
    description: 'Full control of the organization',
    permissions: Object.values(P),
  },
  {
    key: 'admin',
    name: 'Administrator',
    description: 'Manages settings, members, invitations and end users',
    permissions: Object.values(P).filter((key) => key !== P.ORGANIZATIONS_DEACTIVATE),
  },
  {
    key: 'developer',
    name: 'Developer',
    description: 'Defines the roles and permissions of applications',
    // Without end users, whose data is personal.
    permissions: [
      P.ORGANIZATIONS_READ,
      P.MEMBERS_READ,
      P.ROLES_READ,
      P.APPLICATION_ROLES_READ,
      P.APPLICATION_ROLES_CREATE,
      P.APPLICATION_ROLES_UPDATE,
      P.APPLICATION_ROLES_DELETE,
      P.APPLICATION_PERMISSIONS_MANAGE,
      P.APPLICATIONS_READ,
      P.APPLICATIONS_CREATE,
      P.APPLICATIONS_UPDATE,
      P.APPLICATIONS_MANAGE_OAUTH,
      P.APPLICATIONS_MANAGE_SECRETS,
      P.POLICIES_READ,
    ],
  },
  {
    key: 'security-admin',
    name: 'Security administrator',
    description: 'Manages members, roles and the access of end users',
    // Can only manage members and roles with no more access than this.
    permissions: [
      P.ORGANIZATIONS_READ,
      P.MEMBERS_READ,
      P.MEMBERS_READ_ACCOUNT,
      P.MEMBERS_UPDATE,
      P.MEMBERS_REMOVE,
      P.INVITATIONS_READ,
      P.INVITATIONS_REVOKE,
      P.ROLES_READ,
      P.ROLES_CREATE,
      P.ROLES_UPDATE,
      P.ROLES_DELETE,
      P.APPLICATION_ROLES_READ,
      P.END_USERS_READ,
      P.END_USERS_SUSPEND,
      P.END_USERS_MANAGE_ROLES,
      P.END_USERS_MANAGE_CONSENTS,
      P.END_USERS_MANAGE_SESSIONS,
      P.APPLICATIONS_READ,
      P.APPLICATIONS_DISABLE,
      P.SSO_CONNECTIONS_READ,
      P.MFA_POLICY_READ,
      P.DOMAINS_READ,
      P.POLICIES_READ,
      P.POLICIES_CREATE,
      P.POLICIES_UPDATE,
      P.POLICIES_ACTIVATE,
      P.POLICIES_DISABLE,
      P.POLICIES_DELETE,
      P.POLICIES_EVALUATE,
      P.AUDIT_LOGS_READ,
      P.AUDIT_LOGS_EXPORT,
      P.SECURITY_ALERTS_READ,
      P.SECURITY_ALERTS_MANAGE,
    ],
  },
  {
    key: 'viewer',
    name: 'Viewer',
    description: 'Can view the organization and its members',
    permissions: [P.ORGANIZATIONS_READ, P.MEMBERS_READ, P.ROLES_READ],
  },
]);
