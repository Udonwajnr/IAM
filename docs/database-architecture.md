# Database architecture

PostgreSQL 17, accessed through Prisma 7. The schema is in [schema.prisma](../apps/api/prisma/schema.prisma), and the SQL that creates it is in [migrations](../apps/api/prisma/migrations).

This document explains the decisions. Why administrative users and end users are separate is in [identity architecture](identity-architecture.md), how organizations, members and invitations behave is in [organization management](organization-management.md), and how access is decided is in [authorization architecture](authorization-architecture.md) and [ABAC architecture](abac-architecture.md). How applications use OAuth is in [OAuth 2.0 architecture](oauth2-architecture.md), identity providers are in [enterprise single sign-on](sso-architecture.md), and second factors are in [multi-factor authentication](mfa-architecture.md). It also separates what PostgreSQL guarantees from what the backend must still enforce, because neither is enough alone.

## Overview

| Group                            | Models                                                                                             | Owner                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Administrative accounts          | `User`, `Identity`, `UserPasswordCredential`                                                       | Global                                          |
| Tenancy                          | `Organization`, `Membership`, `Invitation`, `InvitationRole`                                       | Organization                                    |
| Applications                     | `Application`                                                                                      | Organization                                    |
| Access of members                | `Role`, `RolePermission`, `MembershipRole`                                                         | Organization                                    |
| Access of end users              | `ApplicationRole`, `ApplicationPermission`, `ApplicationRolePermission`, `EndUserRoleAssignment`   | Organization, through one application           |
| Policies                         | `AuthorizationPolicy`, `AuthorizationPolicyVersion`                                                | Organization, and one application for end users |
| Permission catalog               | `Permission`                                                                                       | Global                                          |
| End users                        | `EndUser`, `EndUserIdentity`, `EndUserPasswordCredential`, `EndUserSession`, `EndUserRefreshToken` | Organization                                    |
| Administrative sessions          | `Session`, `RefreshToken`                                                                          | User, optionally acting within an organization  |
| OAuth                            | `OAuthAuthorizationCode`, `OAuthScope`, `OAuthConsent`, `OAuthConsentScope`, `SubjectSector`       | Organization, through one application           |
| Second factors of administrators | `UserMfaFactor`, `UserRecoveryCode`, `UserMfaChallenge`                                            | User                                            |
| Second factors of end users      | `EndUserMfaFactor`, `EndUserRecoveryCode`, `EndUserMfaChallenge`                                   | Organization                                    |
| Who needs a second factor        | `OrganizationMfaPolicy`, `ApplicationMfaPolicy`                                                    | Organization                                    |
| Single sign-on                   | `SsoConnection`, `SsoPolicy`, `OrganizationDomain`                                                 | Organization                                    |
| Audit                            | `AuditEvent`                                                                                       | Organization, or the platform                   |
| Security alerts                  | `SecurityAlert`                                                                                    | Organization, or the platform                   |

## Entity relationships

```mermaid
erDiagram
    User ||--o{ Identity : "signs in with"
    Identity ||--o| UserPasswordCredential : "is proven by"
    EndUserIdentity ||--o| EndUserPasswordCredential : "is proven by"
    User ||--o{ Membership : "has"
    User ||--o{ Session : "has"
    User |o--o{ AuditEvent : "acts in"
    User ||--o{ Invitation : "sends"
    Organization ||--o{ Membership : "has"
    Organization ||--o{ Application : "registers"
    Organization ||--o{ Role : "defines"
    Organization ||--o{ Invitation : "is joined through"
    Organization |o--o{ AuditEvent : "records"
    Membership ||--o{ MembershipRole : "is given"
    Role ||--o{ MembershipRole : "is assigned by"
    Role ||--o{ InvitationRole : "is offered by"
    Invitation ||--o{ InvitationRole : "offers"
    Role ||--o{ RolePermission : "grants"
    Permission ||--o{ RolePermission : "is granted by"
    Membership |o--o{ Session : "gives organization context to"
    Application |o--o{ Session : "gives application context to"
    Session ||--o{ RefreshToken : "issues"
    RefreshToken |o--o| RefreshToken : "is rotated to"
    Application ||--o{ OAuthAuthorizationCode : "requests"
    Organization ||--o{ SubjectSector : "owns"
    SubjectSector |o--o{ Application : "names end users for"
    Organization ||--o{ SsoConnection : "trusts"
    User ||--o{ SsoConnection : "created"
    User ||--o{ SsoConnection : "last changed"
    Organization ||--o| SsoPolicy : "decides with"
    SsoConnection |o--o{ SsoPolicy : "is the default of"
    Organization ||--o{ OrganizationDomain : "claims"
    User ||--o{ OrganizationDomain : "added"
    SsoConnection |o--o{ OrganizationDomain : "is chosen by"
    SsoConnection |o--o{ EndUserIdentity : "vouches for"
    SsoConnection |o--o{ EndUserSession : "started"
    SsoConnection |o--o{ OAuthAuthorizationCode : "led to"
    Organization ||--o{ EndUser : "has"
    EndUser ||--o{ EndUserIdentity : "signs in with"
    EndUser ||--o{ EndUserSession : "has"
    Application ||--o{ EndUserSession : "is used in"
    EndUserSession ||--o{ EndUserRefreshToken : "issues"
    EndUserRefreshToken |o--o| EndUserRefreshToken : "is rotated to"
    EndUser ||--o{ OAuthAuthorizationCode : "authorizes"
    EndUserSession |o--o{ OAuthAuthorizationCode : "was started by"
    Application ||--o{ OAuthScope : "defines"
    ApplicationPermission |o--o{ OAuthScope : "is required by"
    EndUser ||--o{ OAuthConsent : "gives"
    Application ||--o{ OAuthConsent : "is given"
    OAuthConsent ||--o{ OAuthConsentScope : "covers"
    OAuthScope ||--o{ OAuthConsentScope : "is covered by"
    Application ||--o{ ApplicationRole : "defines"
    Application ||--o{ ApplicationPermission : "defines"
    ApplicationRole ||--o{ ApplicationRolePermission : "grants"
    ApplicationPermission ||--o{ ApplicationRolePermission : "is granted by"
    EndUser ||--o{ EndUserRoleAssignment : "is given"
    ApplicationRole ||--o{ EndUserRoleAssignment : "is assigned by"
    Organization ||--o{ AuthorizationPolicy : "defines"
    Application |o--o{ AuthorizationPolicy : "is governed by"
    User ||--o{ AuthorizationPolicy : "creates"
    User ||--o{ AuthorizationPolicy : "last edits"
    AuthorizationPolicy ||--o{ AuthorizationPolicyVersion : "was activated as"
    AuthorizationPolicyVersion |o--o| AuthorizationPolicy : "is in force for"
    User ||--o{ AuthorizationPolicyVersion : "activates"
    User ||--o{ UserMfaFactor : "proves with"
    User ||--o{ UserRecoveryCode : "can recover with"
    User ||--o{ UserMfaChallenge : "answers"
    Session |o--o{ UserMfaChallenge : "is raised by"
    EndUser ||--o{ EndUserMfaFactor : "proves with"
    EndUser ||--o{ EndUserRecoveryCode : "can recover with"
    EndUser ||--o{ EndUserMfaChallenge : "answers"
    Application ||--o{ EndUserMfaChallenge : "asks through"
    EndUserSession |o--o{ EndUserMfaChallenge : "is raised by"
    SsoConnection |o--o{ EndUserMfaChallenge : "came before"
    Organization ||--o| OrganizationMfaPolicy : "requires with"
    Organization ||--o{ ApplicationMfaPolicy : "requires with"
    Application ||--o| ApplicationMfaPolicy : "requires with"
    Organization |o--o{ SecurityAlert : "is warned by"
    AuditEvent ||--o{ SecurityAlert : "raises"
    User |o--o{ SecurityAlert : "handles"

    User {
        uuid id PK
        varchar email
        varchar normalizedEmail UK
        varchar name "nullable"
        UserStatus status
        timestamptz emailVerifiedAt "nullable"
        timestamptz createdAt
        timestamptz updatedAt
        timestamptz deletedAt "nullable"
    }
    Identity {
        uuid id PK
        uuid userId FK
        varchar provider UK "unique with providerSubject"
        varchar providerSubject UK "unique with provider"
        varchar providerIdentifier "nullable"
        timestamptz lastUsedAt "nullable"
        timestamptz createdAt
        timestamptz updatedAt
    }
    UserPasswordCredential {
        uuid identityId PK, FK
        varchar passwordHash
        timestamptz createdAt
        timestamptz updatedAt
    }
    Organization {
        uuid id PK
        varchar name
        varchar slug UK
        OrganizationStatus status
        jsonb metadata
        timestamptz createdAt
        timestamptz updatedAt
        timestamptz deletedAt "nullable"
    }
    Membership {
        uuid id PK
        uuid userId FK "unique with organizationId"
        uuid organizationId FK "unique with userId"
        MembershipStatus status
        timestamptz joinedAt "nullable"
        timestamptz createdAt
        timestamptz updatedAt
    }
    Invitation {
        uuid id PK
        uuid organizationId FK
        varchar invitedEmail "one PENDING per organization"
        varchar tokenHash UK
        InvitationStatus status
        uuid invitedByUserId FK
        int sendCount
        timestamptz lastSentAt
        timestamptz expiresAt
        timestamptz acceptedAt "nullable"
        timestamptz revokedAt "nullable"
        timestamptz createdAt
        timestamptz updatedAt
    }
    InvitationRole {
        uuid invitationId PK, FK
        uuid roleId PK, FK
        uuid organizationId FK "part of both foreign keys"
    }
    Application {
        uuid id PK
        uuid organizationId FK
        varchar name
        varchar clientId UK
        varchar clientSecretHash "nullable"
        timestamptz clientSecretCreatedAt "nullable"
        varchar previousClientSecretHash "nullable"
        timestamptz previousClientSecretExpiresAt "nullable"
        timestamptz clientSecretLastUsedAt "nullable"
        ApplicationType applicationType
        ApplicationStatus status
        text[] redirectUris
        OAuthGrantType[] grantTypes
        TokenEndpointAuthMethod tokenEndpointAuthMethod
        uuid subjectSectorId FK "nullable"
        timestamptz createdAt
        timestamptz updatedAt
    }
    Role {
        uuid id PK
        uuid organizationId FK "unique with key"
        varchar name
        varchar key UK "unique with organizationId"
        varchar description "nullable"
        boolean isSystem
        timestamptz createdAt
        timestamptz updatedAt
    }
    Permission {
        uuid id PK
        varchar name
        varchar key UK
        varchar description "nullable"
        timestamptz createdAt
    }
    RolePermission {
        uuid roleId PK, FK
        uuid permissionId PK, FK
        timestamptz createdAt
    }
    MembershipRole {
        uuid membershipId PK, FK
        uuid roleId PK, FK
        uuid organizationId FK "part of both foreign keys"
        timestamptz createdAt
    }
    ApplicationRole {
        uuid id PK
        uuid organizationId FK
        uuid applicationId FK "unique with key"
        varchar key UK "unique with applicationId"
        varchar name
        varchar description "nullable"
        timestamptz createdAt
        timestamptz updatedAt
    }
    ApplicationPermission {
        uuid id PK
        uuid organizationId FK
        uuid applicationId FK "unique with key"
        varchar key UK "unique with applicationId"
        varchar name
        varchar description "nullable"
        timestamptz createdAt
        timestamptz updatedAt
    }
    ApplicationRolePermission {
        uuid roleId PK, FK
        uuid permissionId PK, FK
        uuid organizationId FK "part of both foreign keys"
        uuid applicationId FK "part of both foreign keys"
        timestamptz createdAt
    }
    EndUserRoleAssignment {
        uuid endUserId PK, FK
        uuid roleId PK, FK
        uuid organizationId FK "part of both foreign keys"
        uuid applicationId FK
        timestamptz createdAt
    }
    Session {
        uuid id PK
        uuid userId FK
        uuid organizationId FK "nullable"
        uuid applicationId FK "nullable"
        timestamptz authenticatedAt "nullable"
        text[] authenticationMethods
        timestamptz mfaVerifiedAt "nullable"
        inet ipAddress "nullable"
        text userAgent "nullable"
        timestamptz createdAt
        timestamptz lastActivityAt
        timestamptz lastRefreshedAt "nullable"
        timestamptz expiresAt
        timestamptz idleExpiresAt
        timestamptz revokedAt "nullable"
        SessionRevocationReason revokedReason "nullable"
    }
    RefreshToken {
        uuid id PK
        uuid sessionId FK
        uuid familyId
        uuid rotatedFromId FK "nullable"
        varchar tokenHash UK
        timestamptz createdAt
        timestamptz expiresAt
        timestamptz consumedAt "nullable"
        timestamptz revokedAt "nullable"
    }
    EndUser {
        uuid id PK
        uuid organizationId FK
        varchar email
        varchar normalizedEmail
        timestamptz emailVerifiedAt "nullable"
        varchar username "nullable"
        varchar name "nullable"
        varchar givenName "nullable"
        varchar familyName "nullable"
        varchar phoneNumber "nullable"
        timestamptz phoneNumberVerifiedAt "nullable"
        EndUserStatus status
        jsonb profile
        jsonb metadata
        timestamptz createdAt
        timestamptz updatedAt
        timestamptz deletedAt "nullable"
    }
    EndUserIdentity {
        uuid id PK
        uuid organizationId FK "part of the foreign key and unique key"
        uuid endUserId FK
        varchar provider UK "unique with organizationId, providerSubject"
        varchar providerSubject UK "unique with organizationId, provider"
        varchar email "nullable"
        varchar normalizedEmail "nullable"
        timestamptz emailVerifiedAt "nullable"
        timestamptz createdAt
        timestamptz updatedAt
        uuid ssoConnectionId FK "nullable"
        varchar issuer "nullable"
        timestamptz lastAuthenticatedAt "nullable"
    }
    EndUserPasswordCredential {
        uuid identityId PK, FK
        uuid organizationId FK
        varchar passwordHash
        timestamptz createdAt
        timestamptz updatedAt
    }
    EndUserSession {
        uuid id PK
        uuid organizationId FK "part of both foreign keys"
        uuid endUserId FK
        uuid applicationId FK
        EndUserSessionType type
        text[] scopes
        varchar browserTokenHash UK "nullable"
        timestamptz authenticatedAt "nullable"
        text[] authenticationMethods
        timestamptz mfaVerifiedAt "nullable"
        MfaSource mfaSource "nullable"
        uuid ssoConnectionId FK "nullable"
        inet ipAddress "nullable"
        text userAgent "nullable"
        timestamptz createdAt
        timestamptz lastActivityAt
        timestamptz lastRefreshedAt "nullable"
        timestamptz expiresAt
        timestamptz idleExpiresAt
        timestamptz revokedAt "nullable"
        SessionRevocationReason revokedReason "nullable"
    }
    EndUserRefreshToken {
        uuid id PK
        uuid organizationId FK
        uuid sessionId FK
        uuid familyId
        uuid rotatedFromId FK "nullable"
        varchar tokenHash UK
        timestamptz createdAt
        timestamptz expiresAt
        timestamptz consumedAt "nullable"
        timestamptz revokedAt "nullable"
    }
    OAuthAuthorizationCode {
        uuid id PK
        uuid organizationId FK "part of both foreign keys"
        uuid applicationId FK
        uuid endUserId FK
        varchar codeHash UK
        text redirectUri
        text[] scopes
        varchar codeChallenge
        PkceChallengeMethod codeChallengeMethod
        varchar nonce "nullable"
        timestamptz authenticatedAt "nullable"
        text[] authenticationMethods
        timestamptz mfaVerifiedAt "nullable"
        MfaSource mfaSource "nullable"
        uuid ssoConnectionId FK "nullable"
        timestamptz createdAt
        timestamptz expiresAt
        timestamptz consumedAt "nullable"
        uuid sessionId FK "nullable"
    }
    SubjectSector {
        uuid id PK
        uuid organizationId FK "unique with identifier"
        varchar identifier UK "unique with organizationId"
        varchar secret
        timestamptz createdAt
    }
    SsoConnection {
        uuid id PK
        uuid organizationId FK
        varchar name
        SsoProtocol protocol
        SsoProviderType providerType
        SsoConnectionStatus status
        varchar issuer "nullable"
        varchar clientId FK "nullable"
        text clientSecretEncrypted "nullable"
        timestamptz clientSecretUpdatedAt "nullable"
        TokenEndpointAuthMethod clientAuthMethod "nullable"
        text[] scopes
        boolean usesUserInfo
        varchar ssoUrl "nullable"
        text[] signingCertificates
        varchar subjectAttribute "nullable"
        jsonb attributeMapping
        boolean createsEndUsers
        boolean updatesProfiles
        text[] trustedMfaMethods
        text[] trustedMfaContexts
        uuid createdByUserId FK
        uuid updatedByUserId FK
        timestamptz createdAt
        timestamptz updatedAt
        timestamptz deletedAt "nullable"
    }
    SsoPolicy {
        uuid organizationId PK, FK
        SsoEnforcement enforcement
        uuid defaultConnectionId FK "nullable"
        timestamptz updatedAt
    }
    OrganizationDomain {
        uuid id PK
        uuid organizationId FK
        varchar domain
        varchar verificationToken
        timestamptz verifiedAt "nullable"
        uuid ssoConnectionId FK "nullable"
        uuid createdByUserId FK
        timestamptz createdAt
        timestamptz updatedAt
    }
    OAuthScope {
        uuid id PK
        uuid organizationId FK "part of both foreign keys"
        uuid applicationId FK "unique with key"
        varchar key UK "unique with applicationId"
        varchar description
        uuid permissionId FK "nullable"
        timestamptz createdAt
        timestamptz updatedAt
    }
    OAuthConsent {
        uuid id PK
        uuid organizationId FK "part of both foreign keys"
        uuid applicationId FK "unique with endUserId"
        uuid endUserId FK "unique with applicationId"
        timestamptz grantedAt
        timestamptz revokedAt "nullable"
        timestamptz createdAt
    }
    OAuthConsentScope {
        uuid consentId PK, FK
        uuid scopeId PK, FK
        uuid organizationId FK "part of both foreign keys"
        uuid applicationId FK "part of both foreign keys"
    }
    AuthorizationPolicy {
        uuid id PK
        uuid organizationId FK "part of both foreign keys"
        uuid applicationId FK "nullable"
        PolicyDomain domain
        varchar key "unique unless deleted"
        varchar name
        varchar description "nullable"
        varchar action
        PolicyStatus status
        PolicyEffect effect
        jsonb condition "nullable"
        int revision
        uuid activeVersionId FK "nullable"
        uuid createdByUserId FK
        uuid updatedByUserId FK
        timestamptz createdAt
        timestamptz updatedAt
        timestamptz deletedAt "nullable"
    }
    AuthorizationPolicyVersion {
        uuid id PK
        uuid organizationId FK
        uuid policyId FK
        int version
        PolicyEffect effect
        jsonb condition "nullable"
        uuid activatedByUserId FK
        timestamptz createdAt
    }
    AuditEvent {
        uuid id PK
        uuid organizationId FK "nullable"
        AuditActorType actorType
        uuid actorId "nullable"
        uuid actorUserId FK "nullable"
        varchar eventType
        AuditCategory category
        AuditOutcome outcome
        AuditSeverity severity
        varchar resourceType "nullable"
        varchar resourceId "nullable"
        uuid applicationId "nullable"
        uuid sessionId "nullable"
        varchar requestId "nullable"
        inet ipAddress "nullable"
        text userAgent "nullable"
        jsonb metadata
        timestamptz createdAt
    }
    UserMfaFactor {
        uuid id PK
        uuid userId FK
        MfaFactorType type
        MfaFactorStatus status
        text secretEncrypted "nullable"
        BigInt lastUsedStep "nullable"
        timestamptz lastUsedAt "nullable"
        int failedAttempts
        timestamptz lockedUntil "nullable"
        timestamptz createdAt
        timestamptz updatedAt
        timestamptz verifiedAt "nullable"
        timestamptz disabledAt "nullable"
    }
    UserRecoveryCode {
        uuid id PK
        uuid userId FK
        varchar codeHash
        timestamptz usedAt "nullable"
        timestamptz createdAt
    }
    UserMfaChallenge {
        uuid id PK
        uuid userId FK
        varchar tokenHash UK
        MfaChallengePurpose purpose
        uuid sessionId FK "nullable"
        timestamptz authenticatedAt "nullable"
        text[] authenticationMethods
        int failedAttempts
        timestamptz createdAt
        timestamptz expiresAt
        timestamptz consumedAt "nullable"
    }
    EndUserMfaFactor {
        uuid id PK
        uuid organizationId FK
        uuid endUserId FK
        MfaFactorType type
        MfaFactorStatus status
        text secretEncrypted "nullable"
        BigInt lastUsedStep "nullable"
        timestamptz lastUsedAt "nullable"
        int failedAttempts
        timestamptz lockedUntil "nullable"
        timestamptz createdAt
        timestamptz updatedAt
        timestamptz verifiedAt "nullable"
        timestamptz disabledAt "nullable"
    }
    EndUserRecoveryCode {
        uuid id PK
        uuid organizationId FK
        uuid endUserId FK
        varchar codeHash
        timestamptz usedAt "nullable"
        timestamptz createdAt
    }
    EndUserMfaChallenge {
        uuid id PK
        uuid organizationId FK
        uuid endUserId FK
        uuid applicationId FK
        EndUserSessionType sessionType
        varchar tokenHash UK
        MfaChallengePurpose purpose
        uuid sessionId FK "nullable"
        timestamptz authenticatedAt "nullable"
        text[] authenticationMethods
        uuid ssoConnectionId FK "nullable"
        int failedAttempts
        timestamptz createdAt
        timestamptz expiresAt
        timestamptz consumedAt "nullable"
    }
    OrganizationMfaPolicy {
        uuid organizationId PK
        MemberMfaRequirement memberRequirement
        timestamptz memberGraceEndsAt "nullable"
        EndUserMfaRequirement endUserRequirement
        timestamptz endUserGraceEndsAt "nullable"
        timestamptz updatedAt
    }
    ApplicationMfaPolicy {
        uuid applicationId PK
        uuid organizationId FK
        EndUserMfaRequirement endUserRequirement
        timestamptz endUserGraceEndsAt "nullable"
        timestamptz updatedAt
    }
    SecurityAlert {
        uuid id PK
        uuid organizationId FK "nullable"
        varchar rule
        AuditSeverity severity
        SecurityAlertStatus status
        varchar subjectType
        varchar subjectId
        int eventCount
        timestamptz firstEventAt
        timestamptz lastEventAt
        uuid lastEventId FK
        timestamptz detectedAt
        timestamptz acknowledgedAt "nullable"
        uuid acknowledgedByUserId FK "nullable"
        timestamptz resolvedAt "nullable"
        uuid resolvedByUserId FK "nullable"
        timestamptz updatedAt
    }
```

An administrative session reaches its organization through `Membership`, and an authorization code or end-user session reaches it through `EndUser`. Direct foreign keys would add nothing, because neither parent can exist without its organization.

## Multi-tenancy

All organizations share one database and one schema. **`Organization` is the tenant.** There is no separate tenant model, because it would only mirror this one.

- An administrative account is global. Belonging to an organization is a `Membership`, so one person can manage many organizations with one login.
- An end user belongs to exactly one organization, and has no membership.
- Roles of members belong to an organization. Their permissions are a global catalog, because they name things the product can do.
- Roles and permissions of end users both belong to one application, because they name things that the customer's application can do.

### Composite foreign keys

A foreign key to `roles(id)` proves that a role exists, not that it belongs to the right organization. So tenant-owned parents have a unique `(organization_id, id)`, and children reference both columns:

```
membership_roles (organization_id, membership_id) -> memberships (organization_id, id)
membership_roles (organization_id, role_id)       -> roles       (organization_id, id)
```

There is one `organization_id` in the row and both keys use it, so the membership and the role must share an organization. No value of `organization_id` makes a mixed pair valid.

Application roles go one step further and include the application: `(organization_id, application_id, role_id)`. So a role cannot hold a permission of another application, even within the same organization.

PostgreSQL skips a composite foreign key when any of its columns is NULL. `Session` has optional context, so a session with an application and no organization would go unchecked. A `CHECK` constraint forbids that combination.

### What PostgreSQL guarantees

These hold no matter what the application code does:

- A membership can only be given roles from its own organization.
- An invitation can only offer roles from its own organization.
- An application role only holds permissions of its own application, and is only given to end users of its own organization. A role of members cannot be given to an end user, nor the reverse.
- A policy's application belongs to its organization, and its active version is one of its own.
- An authorization code's application and end user both belong to the code's organization. So do those of an end-user session and of a consent.
- An end user's identities belong to the same organization, and an email, username or external account is used by one end user in it.
- An SSO connection is used only by identities, sessions, codes, domains and the policy of its own organization.
- A domain is verified for one organization at most.
- A second factor, recovery code or challenge belongs to one administrative user, or to one end user and their organization. Never to both kinds.
- An account has at most one authenticator in use, and one being set up.
- A scope, the permission it names, and every consent that covers it belong to the same application.
- An end user has at most one consent for each application.
- A password belongs to an identity of the right kind and organization. Removing the identity removes it.
- An administrative user cannot own an end-user session, identity, code or consent, and an end user cannot have a membership or an administrative session.
- An administrative session with organization context belongs to a member of that organization, and its application belongs to it too.
- A membership, application, role or end user that is referenced by another row cannot be moved to a different organization.
- A refresh token chain cannot continue in another session or family.
- Removing a membership deletes its role assignments, its sessions in that organization, and their refresh tokens.

### What the backend must enforce

**The schema stops invalid links. It does not stop a query from reading another tenant's rows.** The existing endpoints do this already. Every later module must as well:

| Responsibility                                                                                    | Why the database does not cover it                                   |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Filter every tenant-scoped query by organization                                                  | `SELECT` without a filter returns every tenant's rows                |
| Never accept `organizationId` as something to update                                              | A row that nothing references can still be moved                     |
| Check that the user or end user, organization, membership and application are active, not deleted | A foreign key proves a row exists, not that its status allows access |
| Check expiry, revocation and consumption                                                          | They depend on the current time and on the operation                 |
| Match the redirect URI with those registered, and limit scopes                                    | They are values inside a list                                        |
| Decide who may assign roles, and protect system roles and the last owner                          | This is authorization                                                |
| Set the right organization and actor on audit events                                              | Actors may be platform staff or former members, so no key ties them  |

### How tenant context is established

1. Authentication identifies the user from the access token.
2. The organization named in the path is a claim to verify, never trusted.
3. The backend loads the membership by `(userId, organizationId)` and requires the membership, user and organization to be active. Otherwise it returns 404, so it does not reveal that the organization exists.
4. The verified organization ID is passed explicitly to services and repositories. Every repository method for tenant-owned data requires it, and uses it in the `where` clause next to the record ID.
5. Tests for each endpoint include a valid user from another organization.

### Row-Level Security

Row-Level Security (RLS) makes PostgreSQL add the tenant filter itself, which would cover a forgotten `where` clause. **It should be added later as a second layer, and is not enabled now.** Doing it properly requires:

- **A separate runtime database role** that does not own the tables. Owners and superusers bypass RLS, and local development currently connects as a superuser.
- **The tenant set per transaction**, with `set_config('app.organization_id', ..., true)`. Connections are pooled, so a setting that outlives its transaction would leak into another tenant's request. With Prisma this means wrapping every tenant-scoped operation in a transaction.
- **A policy for work that has no tenant yet**, such as finding a client by `clientId`, listing a user's organizations, and maintenance jobs.
- **A tenant column or a joining policy** for `role_permissions` and `refresh_tokens`, which find their tenant through a parent.

Enabling it before tenant context exists would either block everything or need policies loose enough to give false confidence. The best time is once authentication and the tenant-scoped repositories exist. The composite keys already in place are the groundwork.

## Constraints

Prisma creates the primary, unique and foreign keys. The migrations also add rules, by hand, that Prisma cannot express:

| Rule                                                                                                                                   | Reason                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Normalized email is trimmed and lowercase                                                                                              | Uniqueness fails if two spellings can both be stored                         |
| Slug is a valid DNS label                                                                                                              | It may become a subdomain                                                    |
| Role keys, permission keys (of members and applications) and provider names follow a fixed format                                      | They are compared exactly in code                                            |
| Scope keys have the form `resource:action`, or are `openid`, `profile` or `email`, and those have no permission                        | The three have a fixed meaning                                               |
| Sessions and codes have a time of authentication exactly when they have a method                                                       | Neither can be claimed without the other                                     |
| A code has a `nonce` only with the scope `openid`, and not after it was used                                                           | It is needed once                                                            |
| The sector of an application, and everything in a sector, reject changes (triggers)                                                    | Every end user would get a new identifier                                    |
| Sector names are lowercase, and their keys have 256 bits                                                                               | One name for each sector, and no weak key                                    |
| Password hashes are Argon2id strings                                                                                                   | A plaintext password written by mistake is rejected                          |
| A `local` identity has its account's ID as subject                                                                                     | An account has at most one password                                          |
| Secret, token and code hashes are 64 hex characters                                                                                    | A raw value written by mistake is rejected                                   |
| One `PENDING` invitation per organization and email (a partial unique index)                                                           | Two requests at once cannot both invite someone                              |
| One end user per organization and email, and per username, unless deleted (partial unique indexes)                                     | A deleted person can be added again, as a new end user                       |
| Usernames are lowercase and cannot contain `@`                                                                                         | One can never be mistaken for another person's email                         |
| Phone numbers use the international format, and cannot be verified while missing                                                       | They can be compared exactly                                                 |
| An identity's email is normalized, and cannot be verified while missing                                                                | Keeps the three email columns consistent                                     |
| Invited email is normalized, and invitation dates match its status                                                                     | It is compared with `normalizedEmail`; a revoked invitation always says when |
| SPA and native applications have no client secret, current or previous, and the authentication method `NONE`. Others never have `NONE` | They cannot keep a secret                                                    |
| A previous client secret has an end date, and exists only beside a current one                                                         | An old secret never works forever                                            |
| Machine-to-machine applications have no grant types, and `REFRESH_TOKEN` needs `AUTHORIZATION_CODE`                                    | No other combination is implemented                                          |
| A session has a cookie hash exactly when its type is `BROWSER`, and scopes only when it is `OAUTH`                                     | The types cannot be confused                                                 |
| An authorization code with a session has been used                                                                                     | The session is what it was exchanged for                                     |
| PKCE method is `S256`, and the challenge is 43 base64url characters                                                                    | `plain` is ruled out by RFC 9700, and S256 always has that length            |
| A session with an application has an organization                                                                                      | Closes the NULL gap described above                                          |
| A membership that is not an invitation has a join date                                                                                 | Keeps status and date consistent                                             |
| Sessions, refresh tokens and codes expire after they are created                                                                       | Catches swapped or miscalculated dates                                       |
| A session's idle limit is not after its absolute one                                                                                   | The absolute limit is final                                                  |
| A session with a revocation reason has a revocation time                                                                               | Keeps the two consistent                                                     |
| A refresh token is not its own predecessor                                                                                             | Prevents a loop in the chain                                                 |
| Organization, end-user and audit JSON columns are objects                                                                              | Readers can rely on the shape                                                |
| A policy has an application exactly when it is for end users                                                                           | One without an application must never be read as "all applications"          |
| A policy has an active version exactly while it is `ACTIVE`, and a deleted one is never active                                         | What is in force is never in doubt                                           |
| Policy conditions are objects or NULL, and policy keys and actions follow a fixed format                                               | A JSON `null` or a list is not a condition                                   |
| One policy per organization and key, unless deleted (a partial unique index)                                                           | A key can be used again                                                      |
| An active SSO connection has everything its protocol needs, and no field of the other protocol                                         | Nobody can sign in through a half-finished one                               |
| A stored client secret has the format of an encrypted one, and a deleted connection has none                                           | Plain text cannot be stored by mistake                                       |
| An SSO identity names its connection, issuer and matching provider, and others name none                                               | One external account has one spelling                                        |
| A domain leads to a connection only when it is verified, and is written in one way                                                     | An unproven domain has no effect                                             |
| Sessions and codes have the time and method of the sign-in together, unless an SSO connection started them                             | A provider may leave one out. It stays unknown                               |
| A second factor in use has a secret, a date when it was verified, and the step of its last code. A disabled one has no secret          | An unproven factor never counts, and nothing remains of an old one           |
| Secrets of authenticators have the format of encrypted ones, and recovery codes and challenge tokens that of digests                   | Readable values cannot be stored by mistake                                  |
| A challenge has a session exactly when it is for step-up, and otherwise a first factor                                                 | It cannot be used for the other purpose                                      |
| A second factor of an identity provider needs an SSO connection, and always names its source                                           | Nobody can claim it for a password sign-in                                   |
| A grace period exists only beside a requirement                                                                                        | A date without meaning would mislead                                         |
| Policy versions reject `UPDATE`, `DELETE` and `TRUNCATE` (a trigger)                                                                   | They explain past decisions                                                  |
| Audit events reject `UPDATE`, `DELETE` and `TRUNCATE` (a trigger)                                                                      | History is append-only                                                       |

Prisma does not see `CHECK` constraints, partial indexes or triggers. Changing or recreating a table that has them needs a manual review of the migration.

## Identifiers and timestamps

- Primary keys are UUIDv7. They reveal no row counts, and they sort by creation time, which keeps inserts close together in the index. They do contain the creation time, and they are **identifiers, never credentials**.
- Prisma generates IDs and `updatedAt`, not PostgreSQL. SQL that inserts or updates rows directly must set them.
- All timestamps are `timestamptz` with millisecond precision, to match JavaScript dates.

## Indexing

Every index serves a known lookup or a foreign key. Unique constraints are also indexes, so there is no separate index where one already begins with the right columns.

| Access pattern                                                                     | Index                                                                                                                                                   |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Find a user at sign-in                                                             | `users (normalized_email)` unique                                                                                                                       |
| Find an account from an external provider                                          | `identities (provider, provider_subject)` unique                                                                                                        |
| List a user's identities                                                           | `identities (user_id)`                                                                                                                                  |
| Find an organization by slug                                                       | `organizations (slug)` unique                                                                                                                           |
| Check a membership, or list a user's organizations                                 | `memberships (user_id, organization_id)` unique                                                                                                         |
| List an organization's members, applications or roles                              | `(organization_id, id)` unique, on each table                                                                                                           |
| Find an application by client ID                                                   | `applications (client_id)` unique                                                                                                                       |
| Find a role by key                                                                 | `roles (organization_id, key)` unique                                                                                                                   |
| Find a permission by key                                                           | `permissions (key)` unique                                                                                                                              |
| Load a membership's roles, or a role's permissions                                 | Primary keys of `membership_roles` and `role_permissions`                                                                                               |
| Decide what an end user may do in an application                                   | `end_user_role_assignments (organization_id, end_user_id, application_id)`                                                                              |
| List an application's roles or permissions                                         | `(organization_id, application_id, id)` unique, on each table                                                                                           |
| Find who has an application role, or which have a permission                       | `end_user_role_assignments (organization_id, application_id, role_id)`, `application_role_permissions (organization_id, application_id, permission_id)` |
| Load the policies for an operation                                                 | `authorization_policies (organization_id, action)`                                                                                                      |
| List an organization's policies, or those of an application                        | `(organization_id, id)` unique, and `(organization_id, application_id)`                                                                                 |
| Find a policy's latest version, or list them                                       | `authorization_policy_versions (policy_id, version)` and `(policy_id, id)`, unique                                                                      |
| Find policies by who created, edited or activated them                             | One index on each of the three columns                                                                                                                  |
| Find who has a role, or which roles have a permission                              | `membership_roles (organization_id, role_id)`, `role_permissions (permission_id)`                                                                       |
| List a user's sessions, all or in one organization                                 | `sessions (user_id, organization_id)`                                                                                                                   |
| Remove an application's sessions                                                   | `sessions (organization_id, application_id)`                                                                                                            |
| Validate a refresh token                                                           | `refresh_tokens (token_hash)` unique                                                                                                                    |
| Accept an invitation                                                               | `invitations (token_hash)` unique                                                                                                                       |
| List an organization's invitations, newest first                                   | `invitations (organization_id, id)` unique                                                                                                              |
| Find invitations sent by a user, or offering a role                                | `invitations (invited_by_user_id)`, `invitation_roles (organization_id, role_id)`                                                                       |
| Revoke a session's tokens, or one family                                           | `refresh_tokens (session_id, family_id, id)` unique                                                                                                     |
| Follow a rotation, and allow it only once                                          | `refresh_tokens (session_id, family_id, rotated_from_id)` unique                                                                                        |
| Exchange an authorization code                                                     | `oauth_authorization_codes (code_hash)` unique                                                                                                          |
| Find the scopes of a request, or list them                                         | `oauth_scopes (application_id, key)` and `(organization_id, application_id, id)`, unique                                                                |
| Find or list what an end user allowed                                              | `oauth_consents (end_user_id, application_id)` unique                                                                                                   |
| Remove consents with their application, or scopes from consents                    | `oauth_consents (organization_id, application_id)`, `oauth_consent_scopes (scope_id)`                                                                   |
| Find the scopes that name a permission                                             | `oauth_scopes (permission_id)`                                                                                                                          |
| Find the sector of an application, or a sector by name                             | `subject_sectors (organization_id, id)` and `(organization_id, identifier)`, unique                                                                     |
| Find the applications of a sector                                                  | `applications (organization_id, subject_sector_id)`                                                                                                     |
| Find a sign-in by its cookie                                                       | `end_user_sessions (browser_token_hash)` unique                                                                                                         |
| Remove codes with their session                                                    | `oauth_authorization_codes (session_id)`                                                                                                                |
| Remove codes with their application or end user                                    | `(organization_id, application_id)` and `(organization_id, end_user_id)`                                                                                |
| List an organization's end users                                                   | `end_users (organization_id, id)` unique                                                                                                                |
| Find an end user by email or username                                              | `(organization_id, normalized_email)` and `(organization_id, username)`, unique and partial                                                             |
| Find an end user from an external account                                          | `end_user_identities (organization_id, provider, provider_subject)` unique                                                                              |
| Find or unlink the accounts of an SSO connection, or end its sessions              | `(organization_id, sso_connection_id)` on identities, sessions, codes and domains                                                                       |
| Find someone's second factor, or lock the one in use                               | `(user_id)` and `(organization_id, end_user_id)`, with partial unique indexes for active and pending ones                                               |
| Use a recovery code                                                                | `(user_id, code_hash)` and `(organization_id, end_user_id, code_hash)`, unique                                                                          |
| Answer a challenge, or end those of an account, session, application or connection | `token_hash` unique, and one index on each of the others                                                                                                |
| Find an account's password at sign-in                                              | Primary keys of `user_password_credentials` and `end_user_password_credentials`                                                                         |
| List an end user's identities                                                      | `end_user_identities (organization_id, end_user_id, id)`                                                                                                |
| Revoke an end user's sessions, or an application's                                 | `end_user_sessions (organization_id, end_user_id)` and `(organization_id, application_id)`                                                              |
| Validate or rotate an end-user refresh token                                       | As for `refresh_tokens`                                                                                                                                 |
| Page through an organization's audit log, newest first                             | `audit_events (organization_id, created_at DESC, id DESC)`                                                                                              |
| Filter that log by actor, category, action, resource or application                | `audit_events (organization_id, <column>, created_at DESC, id DESC)`, one for each                                                                      |
| Find the events of a request                                                       | `audit_events (organization_id, request_id)`                                                                                                            |
| Look for security alerts                                                           | `audit_events (event_type, created_at)`                                                                                                                 |
| Find failures and refusals                                                         | `audit_events_unsuccessful_idx`, only over events that did not succeed                                                                                  |
| List alerts, and keep one unresolved for each rule and subject                     | `security_alerts (organization_id, status, id DESC)`, and a partial unique index                                                                        |
| Review one user's actions                                                          | `audit_events (actor_user_id, created_at DESC)`                                                                                                         |

`(organization_id, id)` does two jobs. It is the target of the composite foreign keys, and because UUIDv7 sorts by time, it lists an organization's records in creation order.

**Left out on purpose.** Searching end users by part of a name or email scans the organization's rows. Add a trigram index (`pg_trgm`) when an organization is large enough to need it. Status columns have too few distinct values to help alone. Expiry columns need an index when a cleanup job exists. The audit log has more indexes than any other table, because the dashboard filters by each of them. They slow the table with the most writes: measure before adding one.

## Deletion

| Data                                       | Policy                                                                        | Reason                                                                                                                                |
| ------------------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `User`, `Organization`                     | Soft delete with `deletedAt`                                                  | Recoverable, and history still refers to them                                                                                         |
| `EndUser`                                  | Soft delete with `deletedAt`, then purge later                                | Past activity can still be explained. See [retention](identity-architecture.md#retention)                                             |
| `EndUserIdentity`, with its password       | Hard delete                                                                   | It is a way in, and the external account may be added again. SSO identities of a deleted end user [stay](sso-architecture.md#linking) |
| `Membership`                               | Hard delete                                                                   | Access must end at once. The audit log keeps the history                                                                              |
| `Invitation`                               | Keep, and close by status                                                     | Shows who was invited, by whom and what happened                                                                                      |
| `Application`                              | Disable, or hard delete                                                       | Deleting removes its codes, sessions, scopes and consents. No endpoint deletes one                                                    |
| `Role`                                     | Hard delete, only when unassigned                                             | Nobody silently loses access                                                                                                          |
| `Permission`, `ApplicationPermission`      | Hard delete, only when unused                                                 | Same reason                                                                                                                           |
| `ApplicationRole`                          | Hard delete, with its assignments                                             | An end user needs no role, and there may be too many to change by hand                                                                |
| `EndUserRoleAssignment`                    | Hard delete, also when the end user is deleted                                | Access must end at once. The audit log keeps the history                                                                              |
| Sessions and refresh tokens, of both kinds | Revoke, then purge later                                                      | A revoked token must stay on record to detect its reuse                                                                               |
| Second factors                             | Disable, without the secret. Pending ones are deleted when a new setup starts | Shows when a factor was in use                                                                                                        |
| Recovery codes                             | Mark used. All are deleted when they are replaced                             | How many are left is counted                                                                                                          |
| Challenges                                 | Mark consumed, then purge later. Open ones are deleted when all sessions end  | A second use must fail                                                                                                                |
| `OAuthAuthorizationCode`                   | Mark consumed, then purge later. Unused ones are deleted when access ends     | A second use must be recognized as an attack                                                                                          |
| `OAuthConsent`                             | Revoke with `revokedAt`. Giving it again starts without the old scopes        | Shows that access was given and taken back                                                                                            |
| `OAuthScope`                               | Hard delete, also from consents                                               | Nobody can use it any longer                                                                                                          |
| `SsoConnection`                            | Soft delete with `deletedAt`, without its secret and links                    | Sessions and audit events still refer to it                                                                                           |
| `OrganizationDomain`                       | Hard delete                                                                   | Another organization may verify it then                                                                                               |
| `SubjectSector`                            | Never                                                                         | Its key would be lost, and with it the identifiers                                                                                    |
| `AuthorizationPolicy`                      | Soft delete with `deletedAt`, only when not active                            | Its versions explain past decisions                                                                                                   |
| `AuthorizationPolicyVersion`               | Never                                                                         | Same reason                                                                                                                           |
| `AuditEvent`                               | Never, through the application                                                | Evidence                                                                                                                              |

Foreign keys follow one principle. **Parts of a record cascade with it** (a user's or end user's identities and sessions, a session's tokens). **Independent records block deletion** (an organization's applications, roles, members and end users), so removing a tenant is always a deliberate series of steps.

**The emails of deleted users and slugs of deleted organizations stay reserved.** Otherwise someone could register a former customer's slug, or an email still tied to past records, and be mistaken for the original. End users are different: their organization decides who they are, and a new one always has a new ID.

**An application with policies, even deleted ones, cannot be hard-deleted**, and neither can an organization or user behind a policy version. Versions cannot be removed, so disable or soft-delete instead.

**Audit events block hard deletion of their user and organization.** Clearing the reference instead would make a tenant's events look like platform events. To honor an erasure request, replace the personal fields in the `users` row and delete its identities, keeping the ID. Audit `metadata`, `ip_address` and `user_agent` may also hold personal data, so they need a retention policy before launch.

## Sensitive data

| Data                                                                     | Stored as                                                                                                                                                  |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client secrets of applications, refresh tokens, codes, invitation tokens | SHA-256 digest in lowercase hex                                                                                                                            |
| Passwords                                                                | Argon2id string with its salt and settings, in tables of their own. See [authentication architecture](authentication-architecture.md#password-credentials) |
| Secrets of authenticator apps                                            | Encrypted with AES-256-GCM, tied to their account. See [multi-factor authentication](mfa-architecture.md#encryption-and-keys)                              |
| Recovery codes, challenge tokens                                         | SHA-256 digest in lowercase hex                                                                                                                            |
| PKCE challenge                                                           | As received. It is already a digest                                                                                                                        |
| Client secrets of identity providers                                     | Encrypted with AES-256-GCM. See [enterprise single sign-on](sso-architecture.md#secrets-keys-and-certificates)                                             |
| Keys of subject sectors                                                  | Plain. See [below](#decisions-to-revisit)                                                                                                                  |
| Email, username, name, phone, IP address, user agent                     | Plain. Personal data                                                                                                                                       |

SHA-256 suits these values because the server generates them with 256 bits of randomness, or 80 for recovery codes, which people must type. Neither can be guessed. It is **not** suitable for passwords, which use Argon2id.

When a `CHECK` constraint fails, PostgreSQL returns the whole rejected row in the error and Prisma attaches it as `err.meta`. The API logger records only an error's type, message, code and stack, so those values do not reach the logs.

`providerIdentifier` is the name of an account at its provider, such as an email. It is for display. Accounts are matched only by provider and `providerSubject`.

### Refresh token rotation

- Each sign-in starts a `familyId`. Each rotation creates a token that points to the previous one through `rotatedFromId`.
- A unique constraint lets a token have only one successor, so when two requests race, one fails.
- Presenting a token whose `consumedAt` is set is replay. The response is to revoke the family and end the session. See [session and token management](session-and-token-management.md#reuse).

## Decisions to revisit

- **`Session.applicationId` and `organizationId` have no use yet.** Signing in as an administrator is not limited to an organization, and end users have their own sessions. Remove them if no phase needs such a limited session.
- **The session ID is in access tokens, but is not a credential.** It proves nothing without the signature. Refresh tokens are the only secret of a session, and only their hashes are stored.
- **An application has at most two secrets**, the current one and a previous one with an end date, as columns. A separate table would be needed for more, or for naming them.
- **The key of a subject sector is stored as it is.** It protects against applications that compare notes, not against someone who can read the database and sees the end users themselves. Encrypting it would add a second key whose loss changes every identifier.
- **Session and code scopes are lists of keys, without a foreign key.** They record what was granted at the time. A scope that was deleted since is left out when a token is issued.
- **The permission catalog covers only what is built.** Each phase adds its permissions in a migration, and grants them to the system roles of existing organizations in the same migration.

## Scaling

- **Audit events** grow fastest. Partition by month when size makes retention or maintenance slow. The primary key would then have to include `created_at`.
- **Expired sessions, tokens and codes** need a scheduled purge, in batches, by whole token family.
- **`lastActivityAt`** is updated at most every 5 minutes for each session, not on every request.
- **Read replicas** can serve audit and reporting. Session, revocation and permission checks must read from the primary, because replicas lag.
- **Large tenants** can be moved or sharded by `organization_id`, which tenant-owned tables carry or reach through one parent.

## Working with the schema

| Command                               | Purpose                                               |
| ------------------------------------- | ----------------------------------------------------- |
| `npm run db:deploy`                   | Apply pending migrations                              |
| `npm run db:status`                   | Show which migrations are applied                     |
| `npm run db:migrate -- --name <name>` | Create and apply a migration after editing the schema |

| Migration                           | Contents                                                                                                                                                          |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init_schema`                       | Enums, tables, indexes and foreign keys, generated by Prisma                                                                                                      |
| `integrity_checks`                  | `CHECK` constraints and the append-only audit trigger                                                                                                             |
| `require_array_columns`             | Makes list columns `NOT NULL`, which Prisma does not do                                                                                                           |
| `add_invitations`                   | Invitations, their roles, and their `CHECK` constraints and partial index                                                                                         |
| `seed_permission_catalog`           | The first nine permissions                                                                                                                                        |
| `add_end_users`                     | End users with their identities, sessions and refresh tokens                                                                                                      |
| `authorization_codes_for_end_users` | Codes refer to an end user instead of a member                                                                                                                    |
| `add_end_user_permissions`          | Seven permissions, granted to existing owners and administrators                                                                                                  |
| `add_password_credentials`          | Passwords of both kinds of accounts, and the rule for `local` identities                                                                                          |
| `add_session_lifecycle`             | Idle limits, last refresh and revocation reasons of both kinds of sessions                                                                                        |
| `add_application_roles`             | Roles and permissions of applications, and their assignment to end users                                                                                          |
| `add_role_permissions`              | Ten permissions, granted to existing system roles, and two more system roles for existing organizations                                                           |
| `add_authorization_policies`        | Policies and their versions, with `CHECK` constraints and the append-only trigger                                                                                 |
| `add_policy_permissions`            | Eight permissions, granted to existing system roles                                                                                                               |
| `add_oauth`                         | Scopes, consents, types of sessions, and client settings. Existing applications get an authentication method and no grants                                        |
| `add_oauth_permissions`             | Six permissions, granted to existing system roles                                                                                                                 |
| `add_application_disabled_reason`   | A reason for sessions that end with their application                                                                                                             |
| `add_openid_connect`                | Time and method of authentication, the nonce of codes, the standard scopes, and subject sectors. Sign-ins that exist get the start of their session as their time |

`authorization_codes_for_end_users` stops if the table has any rows, because a code issued to a member cannot be converted. No released version issues codes. If it does stop, nothing in it has been applied. Review and delete the rows, run `prisma migrate resolve --rolled-back <migration>`, and deploy again.

Never edit a migration that has been applied. Review the generated SQL, and add `NOT NULL` by hand for any new list column.

Integration tests create a separate database, named after the development one with `_test` appended, build it from the migrations, and drop it afterwards.
