# Authorization architecture

How IdentityHub decides what someone may do. Who they are is decided before that, in [authentication architecture](authentication-architecture.md). Being signed in never means being allowed.

IdentityHub uses role-based access control (RBAC): people have roles, and roles hold permissions. Code always asks for a permission, never for a role. For a few operations, policies then limit when the permission can be used. That is [attribute-based access control](abac-architecture.md) (ABAC), and this document covers what comes before it.

## Overview

There are two separate systems, for the [two kinds of people](identity-architecture.md):

|                 | Control plane                               | Data plane                                         |
| --------------- | ------------------------------------------- | -------------------------------------------------- |
| Who             | Members, who manage an organization         | End users, who use its applications                |
| Question        | May Ada change this organization's members? | May Grace approve invoices in this shop?           |
| Roles belong to | An organization                             | One application                                    |
| Permissions are | Defined by IdentityHub, the same everywhere | Defined by the customer, for each application      |
| Given to        | A membership                                | An end user, for one application                   |
| Decided by      | `authorization.service.js`                  | `application-authorization.service.js`             |
| Enforced by     | The IdentityHub API                         | The customer's application, or a guard in this API |

They have different tables, services and guards, and share only the final comparison. A role of one system cannot be given to a person of the other: the foreign keys do not allow it. An end user who holds an application permission named `members:update` can do nothing in IdentityHub with it.

## Control plane

A member's access in an organization is every permission of every role of their membership there. There are no permissions that take access away, no inheritance between roles, and no wildcards.

```mermaid
erDiagram
    Organization ||--o{ Membership : "has"
    User ||--o{ Membership : "has"
    Organization ||--o{ Role : "defines"
    Membership ||--o{ MembershipRole : "is given"
    Role ||--o{ MembershipRole : "is assigned by"
    Role ||--o{ RolePermission : "grants"
    Permission ||--o{ RolePermission : "is granted by"

    Membership {
        uuid id
        uuid userId
        uuid organizationId
        MembershipStatus status
    }
    Role {
        uuid id
        uuid organizationId
        varchar key "unique in the organization"
        boolean isSystem
    }
    Permission {
        uuid id
        varchar key "unique"
    }
    MembershipRole {
        uuid organizationId "in both foreign keys"
        uuid membershipId
        uuid roleId
    }
    RolePermission {
        uuid roleId
        uuid permissionId
    }
```

## Data plane

An end user has no membership. Their roles are assigned for one application at a time, and the same person can be an approver in one application and have no role in the next.

```mermaid
erDiagram
    Organization ||--o{ Application : "registers"
    Organization ||--o{ EndUser : "has"
    Application ||--o{ ApplicationRole : "defines"
    Application ||--o{ ApplicationPermission : "defines"
    ApplicationRole ||--o{ ApplicationRolePermission : "grants"
    ApplicationPermission ||--o{ ApplicationRolePermission : "is granted by"
    EndUser ||--o{ EndUserRoleAssignment : "is given"
    ApplicationRole ||--o{ EndUserRoleAssignment : "is assigned by"

    ApplicationRole {
        uuid id
        uuid organizationId
        uuid applicationId
        varchar key "unique in the application"
    }
    ApplicationPermission {
        uuid id
        uuid organizationId
        uuid applicationId
        varchar key "unique in the application"
    }
    ApplicationRolePermission {
        uuid organizationId "in both foreign keys"
        uuid applicationId "in both foreign keys"
        uuid roleId
        uuid permissionId
    }
    EndUserRoleAssignment {
        uuid organizationId "in both foreign keys"
        uuid applicationId
        uuid endUserId
        uuid roleId
    }
```

IdentityHub stores and evaluates these roles. The application enforces them, because only it knows what an invoice is. It asks with the end user's own token:

```
GET /api/v1/organizations/:organizationId/applications/:applicationId/auth/permissions

{
  "roles": [{ "id": "0197c2a4-...", "key": "approver", "name": "Approver" }],
  "permissions": ["invoices:approve", "invoices:read"]
}
```

An application starts without roles or permissions. IdentityHub does not guess at business roles such as "Manager".

## Models

| Model                       | Purpose                                                |
| --------------------------- | ------------------------------------------------------ |
| `Permission`                | What members can be allowed to do. A global catalog    |
| `Role`                      | A set of those permissions, in one organization        |
| `RolePermission`            | Which permission is in which role                      |
| `MembershipRole`            | Which member has which role                            |
| `ApplicationPermission`     | What end users can be allowed to do in one application |
| `ApplicationRole`           | A set of those permissions, in the same application    |
| `ApplicationRolePermission` | Which permission is in which application role          |
| `EndUserRoleAssignment`     | Which end user has which application role              |

**PostgreSQL guarantees**, whatever the code does:

- A role is given to a member of its own organization only, and once.
- An application role holds permissions of its own application only, and is given to end users of its own organization only, each once.
- Keys are unique within their organization or application, and well formed.
- A member's role cannot be deleted while assigned, nor a permission of either kind while a role has it.

**The application enforces** the rest, because it depends on who is asking or on several rows: who may manage roles, that nobody exceeds their own access, that system roles do not change, that an active owner remains, that a member has at least one role, and the limits (20 roles for each person, 200 permissions for each application).

## Permission naming

A permission key is `resource:action` in lowercase, such as `members:update`. Both parts may contain `-` and `_`.

- The key is what code compares. It never changes. The name and description are for people, and can.
- The API returns `resource` and `action` as well. They are taken from the key and not stored, so the three cannot disagree.
- Member permissions are constants in [permissions.js](../apps/api/src/modules/authorization/permissions.js). A test checks that they equal the catalog in the database, which migrations fill.

| Permission                                                                | Allows                                                                                                |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `organizations:read`, `:update`, `:deactivate`                            | See, change and deactivate the organization                                                           |
| `members:read`, `:read-account`                                           | See members, and how they sign in                                                                     |
| `members:update`, `:remove`                                               | Suspend, reactivate, give and take roles, and remove                                                  |
| `invitations:read`, `:create`, `:revoke`                                  | Manage invitations                                                                                    |
| `roles:read`, `:create`, `:update`, `:delete`                             | Manage the roles of members, and see the catalog                                                      |
| `end-users:read`, `:create`, `:update`, `:suspend`, `:delete`             | Manage end users                                                                                      |
| `end-users:manage-identities`                                             | Add and remove their external accounts                                                                |
| `end-users:reset-mfa`                                                     | Remove a lost [second factor](mfa-architecture.md#when-everything-is-lost)                            |
| `end-users:manage-roles`                                                  | Give and take application roles                                                                       |
| `end-users:manage-consents`                                               | See and revoke what they allowed [applications](oauth2-architecture.md#consent) to do                 |
| `applications:update`                                                     | Rename applications, where a [policy](abac-architecture.md) allows it                                 |
| `applications:read`, `:create`                                            | See and register applications                                                                         |
| `applications:manage-oauth`, `:manage-secrets`, `:disable`                | Configure them as [OAuth clients](oauth2-architecture.md#clients), and disable them                   |
| `application-roles:read`, `:create`, `:update`, `:delete`                 | Manage application roles. `read` includes application permissions                                     |
| `application-permissions:manage`                                          | Create, change and delete application permissions                                                     |
| `sso-connections:read`, `:create`, `:manage`                              | Manage [identity providers](sso-architecture.md#connections)                                          |
| `sso-policy:update`                                                       | Require single sign-on, and choose the default connection                                             |
| `domains:read`, `:manage`                                                 | Manage and verify email domains                                                                       |
| `mfa-policy:read`, `:update`                                              | See and set who needs a [second factor](mfa-architecture.md#policies)                                 |
| `policies:read`, `:create`, `:update`, `:activate`, `:disable`, `:delete` | Manage policies                                                                                       |
| `policies:evaluate`                                                       | Ask what a member or end user may do, and why                                                         |
| `end-users:manage-sessions`                                               | See and end the sessions of end users                                                                 |
| `audit-logs:read`, `:export`                                              | Read the [audit log](audit-logging-architecture.md#api), and download it                              |
| `security-alerts:read`, `:manage`                                         | See [security alerts](observability-architecture.md#security-alerts), and acknowledge or resolve them |

There is no permission for deleting applications, because no endpoint does that. A permission that nothing checks would promise something untrue.

## System roles

Every organization is created with these. They are defined in [system-roles.js](../apps/api/src/modules/roles/system-roles.js).

| Role                                      | Can                                                                                                                                                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner (`owner`)                           | Everything                                                                                                                                                                                                                                  |
| Administrator (`admin`)                   | Everything except deactivating the organization                                                                                                                                                                                             |
| Developer (`developer`)                   | Register applications and configure them for OAuth, including secrets and scopes, define application roles and permissions, and rename applications. See the organization, members, roles and policies. **No access to end users**          |
| Security administrator (`security-admin`) | Manage members, roles and policies, revoke invitations, see and disable applications, and see, suspend and give roles to end users and revoke their consents. See application roles, SSO connections, domains and who needs a second factor |
| Viewer (`viewer`)                         | See the organization, members and roles                                                                                                                                                                                                     |

- They can be given to members, but **not renamed, changed or deleted**, not even by an owner. The answer is `409 SYSTEM_ROLE_PROTECTED`.
- **Nobody gets one automatically**, except that whoever creates an organization becomes its owner.
- Developers cannot see end users because those are the personal data of the organization's customers.
- Security administrators can only act on people and roles with no more access than their own. In practice these are viewers, other security administrators and people with smaller custom roles, not developers, administrators or owners.
- Owner is the only role that code refers to by name, for the rule that [one must remain](organization-management.md#ownership-rules).

**Changing them** takes an edit to `SYSTEM_ROLES`, for new organizations, and a migration for existing ones. The migration must touch only roles with `is_system`, and only add what is missing. `add_role_permissions` is the example. A customer's role that already uses the key of a new system role is left alone, and that organization does not get the new role.

## Custom roles

An organization can create roles of its own from the catalog, through `/organizations/:organizationId/roles`.

- **The key cannot be changed** after creation. The name, description and permissions can.
- **Permissions are replaced as a whole**, so the result never depends on what was there before.
- **A role in use cannot be deleted**, whether a member has it or a pending invitation offers it (`409 ROLE_IN_USE`). Otherwise a member could be left without a role, unnoticed.

### Nobody can exceed their own access

Being allowed to manage roles must not amount to being allowed everything. So creating, changing, deleting or assigning a role requires holding **every permission in it**, before and after the change. Managing a member requires every permission that the member has.

This stops people from adding permissions to their own role, from giving themselves a stronger one, and from weakening the roles of people above them. The same rule covers invitations.

## Membership role assignments

| Endpoint                                      | Effect                                              |
| --------------------------------------------- | --------------------------------------------------- |
| `GET /members/:membershipId/roles`            | List them                                           |
| `POST /members/:membershipId/roles`           | Add one                                             |
| `DELETE /members/:membershipId/roles/:roleId` | Take one away                                       |
| `PATCH /members/:membershipId`                | Replace them all with `roleIds`, or suspend someone |

A member always keeps at least one role, and an organization at least one active owner. To take away someone's last role, assign another first or remove the member. A suspended member keeps their roles, and none of them has any effect until reactivation.

## Application role assignments

Managed by members below `/organizations/:organizationId/applications/:applicationId`: `/roles`, `/permissions` and `/end-users/:endUserId/roles`. The [API reference](../README.md#documentation) lists every operation.

- **End users cannot reach these endpoints.** They accept only tokens of administrative users, so nobody can give themselves a role.
- **Deleting an application role also takes it from everyone who has it.** Unlike a member, an end user needs no role, and an application can have too many of them to do it by hand. The audit event says how many lost it.
- **Deleting a permission is refused while a role has it**, so no role changes unnoticed.
- **Deleting an end user deletes their assignments.** Suspending keeps them, without effect.
- **A disabled application can still be managed**, so it can be prepared before use. Its end users have no access meanwhile.
- **A permission can also be named by a [scope](oauth2-architecture.md#scopes).** Then a client gets that scope only for end users who have the permission, and the permission cannot be deleted while a scope names it.
- **The rule about exceeding your own access does not apply**, because application permissions mean nothing in IdentityHub.

## Evaluation

[access.js](../apps/api/src/modules/authorization/access.js) compares permissions, and it is the only place that does:

```
decide(access, permission) -> { isAllowed, reason }

no access                     -> NO_ACCESS
permission not in the access  -> MISSING_PERMISSION
otherwise                     -> allowed
```

For an operation with policies, `decideOnResource` calls `decide` first and [continues with the resource and the policies](abac-architecture.md#how-abac-extends-rbac) only if it allows.

`access` is loaded by one of two evaluators, each with its own principal and conditions. Everything defaults to refusal: a missing principal, an unknown permission, an inactive record or a wrong combination of IDs gives no access.

### Members

```mermaid
flowchart TD
    A[Request with a bearer token] --> B{Valid token and session,<br/>active administrative user?}
    B -- No --> R401[401]
    B -- Yes --> C{Path and body valid?}
    C -- No --> R400[400]
    C -- Yes --> D[Guard: load the membership for this user<br/>and the organization in the path]
    D --> E{Membership, user and<br/>organization active?}
    E -- No --> R404[404, as if it did not exist]
    E -- Yes --> F{Permission in<br/>one of their roles?}
    F -- No --> R403[403, and recorded if it was a change]
    F -- Yes --> G{A change?}
    G -- No --> H[Read, filtered by organization]
    G -- Yes --> I[Begin transaction, lock the organization,<br/>load access again and decide again]
    I -- Refused --> R403
    I -- Allowed --> J{Exceeds their<br/>own access?}
    J -- Yes --> R403
    J -- No --> L{Refused by<br/>policies?}
    L -- Yes --> R403
    L -- No --> K[Change, audit event, commit]
```

### End users

```mermaid
flowchart TD
    A[Request with a bearer token] --> B{Valid end-user token for<br/>this organization and application?}
    B -- No --> R401[401]
    B -- Yes --> C{Session usable, and end user,<br/>application and organization active?}
    C -- No --> R401
    C -- Yes --> D[Load the end user's roles<br/>in this application only]
    D --> E{Still active, and do<br/>the three belong together?}
    E -- No --> R401
    E -- Yes --> F{Which endpoint?}
    F -- auth/permissions --> G[200 with roles and permissions]
    F -- Guarded by a permission --> H{Permission in<br/>one of the roles?}
    H -- No --> R403[403]
    H -- Yes --> J{Allowed for this resource,<br/>by ownership or a policy?}
    J -- No --> R404[404]
    J -- Yes --> I[Continue]
```

### Tokens carry no roles

A token says who someone is, and nothing about what they may do. Roles are read from the database for every request. **A change to a role or an assignment applies to the next request**, with the same token, and no session needs to end. The only thing cached between requests is that a [session is usable](session-and-token-management.md#redis).

## Protecting routes

Every route on an organization names its permission:

```js
router.patch(
  '/roles/:roleId',
  validate({ params: roleParams, body: updateNamedBody }),
  requirePermission(PERMISSIONS.ROLES_UPDATE),
  controller.update,
);
```

Guards for a few sensitive permissions also ask for a [recent proof](mfa-architecture.md#step-up) of who is calling, after the permission.

The order is authentication, validation, guard, controller. A guard for a permission that is not in the registry stops the API from starting.

**Services check again**, and this is not redundant. A guard runs before the transaction, so by itself it could let a change through from someone who lost access a moment earlier. A service is also safe when something other than a route calls it.

| Function                                       | Use                                                                               |
| ---------------------------------------------- | --------------------------------------------------------------------------------- |
| `requirePermission`                            | Guard on a route for members                                                      |
| `authorization.authorize`                      | Reads in a service                                                                |
| `.authorizeChange`                             | Changes that affect who has access. One at a time in an organization              |
| `.authorizeDataChange`                         | Other changes. Can run together, but not beside `authorizeChange`                 |
| `.requireCoverage`                             | Refuses to go beyond the caller's own access                                      |
| `.requirePolicies`                             | Requires that policies allow a change to one resource. After one of the two above |
| `.evaluate`                                    | The decision without an exception                                                 |
| `requireApplicationPermission`                 | Guard on a route for end users, after `requireEndUser`                            |
| `applicationAuthorization.authorizeOnResource` | The same for one resource, with its policies, in a service                        |

`GET .../auth/profiles/:endUserId` is the only route with `requireApplicationPermission`. The other end-user endpoints concern only the end user's own account, which needs no permission.

The routes without a permission are signing in, a person's own account and sessions, listing one's own organizations, creating an organization, and accepting an invitation. So are the OAuth endpoints, which identify a [client](oauth2-architecture.md#client-authentication) or an end user instead. Each states its rule in the API reference, and tests list them, so that a new one cannot be added by accident.

### Status codes

| Status | Meaning                                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------------ |
| 401    | Not signed in, or with the wrong kind of token                                                                     |
| 403    | Signed in, but without the permission, or a member refused by a policy. `STEP_UP_REQUIRED` asks for a recent proof |
| 404    | Not an active member, or no such record in this organization or application. Also an end user refused by a policy  |
| 400    | A role or permission ID in a body that does not exist here, wherever else it may exist                             |

## Isolation

- The organization and application in a path are claims. The evaluator confirms the first, and the service looks up the application by both IDs.
- Every query for a role, permission or assignment includes the organization, and the application where there is one. A role ID alone is never enough.
- An ID from another organization, or from another application of the same organization, gives the same answer as one that does not exist.
- The composite foreign keys would refuse a mixed link even if this were wrong.

## Audit events

Written in the transaction of the change, with the actor, organization, IP address, user agent and request ID. There is no event when nothing changed.

| Event                                                          | Recorded details                                                                                                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `role.created`, `role.deleted`                                 | Key, name, permissions                                                                                                          |
| `role.updated`                                                 | Key, old and new values                                                                                                         |
| `role.permissions_changed`                                     | Key, permissions added and removed                                                                                              |
| `membership.role_assigned`, `membership.role_removed`          | User and role                                                                                                                   |
| `membership.roles_changed`                                     | User, roles before and after (from `PATCH`)                                                                                     |
| `application_role.created`, `.updated`, `.permissions_changed` | As for `role`, and the application                                                                                              |
| `application_role.deleted`                                     | The same, and how many end users lost it                                                                                        |
| `application_permission.created`, `.updated`, `.deleted`       | Application, key, and the name or what changed                                                                                  |
| `end_user.role_assigned`, `end_user.role_removed`              | Application and role                                                                                                            |
| `application.…`, `oauth.…`                                     | See [OAuth 2.0 architecture](oauth2-architecture.md#audit-events)                                                               |
| `authorization.denied`                                         | The permission, and why. For policies also the resource and [their versions](abac-architecture.md#audit-and-evaluation-logging) |

`authorization.denied` has the reason `MISSING_PERMISSION`, `EXCEEDS_CALLER` when someone tried to go beyond their own access, or [one from the policies](abac-architecture.md#decision-semantics). It covers **changes refused to members**. Two things are left out on purpose: refused reads, which an interface causes by showing a link too many, and requests from outsiders, who could otherwise write into the log of any organization. The refused transaction is rolled back, so the event is written after it. If that fails, the failure is logged and the request is still refused.

[Audit logging](audit-logging-architecture.md) describes how the events are stored and read.

## Performance

- Loading access is one repository call by a unique key, with the roles and permissions included.
- **It is loaded once for each request.** The guard and the service share the result, which is tied to the request's own principal and disappears with it. A change loads it again, under the lock.
- **There is no cache between requests**, on purpose. It would delay the loss of access, and nothing shows a need for one. If measurements do, cache by membership and delete the entry in the transaction hook that already publishes ended sessions.
- Changes to roles lock the organization, so they run one at a time in it. They are rare. Giving roles to end users takes the shared lock, so it can happen for many at once.

## Security

| Attack                                             | Defense                                                |
| -------------------------------------------------- | ------------------------------------------------------ |
| Changing an ID in the path to reach another tenant | Membership check, scoped queries, composite keys       |
| Sending role names or permissions in a request     | Schemas accept only IDs and reject unknown fields      |
| Adding a role claim to a token                     | Tokens are signed, and role claims would not be read   |
| An administrator making themselves owner           | Nobody can grant more than they have                   |
| Editing a role that one has oneself                | The same rule                                          |
| Using an end-user token to manage, or the reverse  | Different audiences, middleware, principals and tables |
| Two owners stepping down at once                   | The organization is locked before counting             |
| Assigning a role while it is being deleted         | Both take the organization lock                        |
| Continuing with access that was just taken away    | Access is loaded again inside the transaction          |

## Limitations

- **The customer's application must enforce its own permissions.** It has to ask IdentityHub, which costs a request, and must not keep the answer for long.
- **Conditions exist only for the [operations with policies](abac-architecture.md#overview).** "Only their own invoices" is still up to the application.
- **No groups, role hierarchy or default role** for new end users.
- **An application's roles cannot be copied** to another application.
- **Services have no permissions**, and no account that could hold them. [OAuth 2.0 architecture](oauth2-architecture.md#limitations) lists what they would need.
- **Forgetting the guard on a new route** is caught by tests and review, not by the framework. Its service would still refuse.
