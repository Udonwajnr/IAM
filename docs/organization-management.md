# Organization management

How organizations, members and invitations behave, and why. Members are the people who manage an organization. The people who sign in to its applications are [end users](identity-architecture.md), which are separate. The endpoints are described in full by the API itself: start it and open <http://localhost:4000/api/docs>, or fetch `/api/openapi.json`.

Every endpoint needs an access token, from `POST /api/v1/auth/login`. See [authentication architecture](authentication-architecture.md).

## Endpoints

All paths start with `/api/v1`.

| Method and path                                                                                | Permission                                                                 | Owner | Admin | Developer | Security admin | Viewer |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----- | ----- | --------- | -------------- | ------ |
| `POST /organizations`                                                                          | Any signed-in user                                                         |       |       |           |                |        |
| `GET /organizations`                                                                           | Any signed-in user                                                         |       |       |           |                |        |
| `GET /organizations/:organizationId`                                                           | `organizations:read`                                                       | Yes   | Yes   | Yes       | Yes            | Yes    |
| `PATCH /organizations/:organizationId`                                                         | `organizations:update`                                                     | Yes   | Yes   |           |                |        |
| `DELETE /organizations/:organizationId`                                                        | `organizations:deactivate`                                                 | Yes   |       |           |                |        |
| `GET /organizations/:organizationId/permissions`                                               | `roles:read`                                                               | Yes   | Yes   | Yes       | Yes            | Yes    |
| `GET /organizations/:organizationId/roles`                                                     | `roles:read`                                                               | Yes   | Yes   | Yes       | Yes            | Yes    |
| `GET .../roles/:roleId`, `GET .../roles/:roleId/permissions`                                   | `roles:read`                                                               | Yes   | Yes   | Yes       | Yes            | Yes    |
| `POST /organizations/:organizationId/roles`                                                    | `roles:create`                                                             | Yes   | Yes   |           | Yes            |        |
| `PATCH .../roles/:roleId`, `PUT .../roles/:roleId/permissions`                                 | `roles:update`                                                             | Yes   | Yes   |           | Yes            |        |
| `DELETE .../roles/:roleId`                                                                     | `roles:delete`                                                             | Yes   | Yes   |           | Yes            |        |
| `GET /organizations/:organizationId/members`                                                   | `members:read`                                                             | Yes   | Yes   | Yes       | Yes            | Yes    |
| `GET /organizations/:organizationId/members/:membershipId`                                     | `members:read`                                                             | Yes   | Yes   | Yes       | Yes            | Yes    |
| `GET .../members/:membershipId/account`                                                        | `members:read-account`                                                     | Yes   | Yes   |           | Yes            |        |
| `PATCH /organizations/:organizationId/members/:membershipId`                                   | `members:update`                                                           | Yes   | Yes   |           | Yes            |        |
| `DELETE /organizations/:organizationId/members/:membershipId`                                  | `members:remove`                                                           | Yes   | Yes   |           | Yes            |        |
| `GET .../members/:membershipId/roles`                                                          | `members:read`                                                             | Yes   | Yes   | Yes       | Yes            | Yes    |
| `POST .../members/:membershipId/roles`, `DELETE .../:roleId`                                   | `members:update`                                                           | Yes   | Yes   |           | Yes            |        |
| `POST /organizations/:organizationId/invitations`                                              | `invitations:create`                                                       | Yes   | Yes   |           |                |        |
| `GET /organizations/:organizationId/invitations`                                               | `invitations:read`                                                         | Yes   | Yes   |           | Yes            |        |
| `POST .../invitations/:invitationId/revoke`                                                    | `invitations:revoke`                                                       | Yes   | Yes   |           | Yes            |        |
| `POST .../invitations/:invitationId/resend`                                                    | `invitations:create`                                                       | Yes   | Yes   |           |                |        |
| `GET .../applications`, `GET .../applications/:applicationId`, `GET .../:applicationId/scopes` | `applications:read`                                                        | Yes   | Yes   | Yes       | Yes            |        |
| `POST .../applications`                                                                        | `applications:create`                                                      | Yes   | Yes   | Yes       |                |        |
| `PATCH .../applications/:applicationId`                                                        | `applications:update`, and a policy                                        | Yes   | Yes   | Yes       |                |        |
| `PATCH .../:applicationId/oauth`, and `POST`, `PATCH`, `DELETE` below `.../scopes`             | `applications:manage-oauth`                                                | Yes   | Yes   | Yes       |                |        |
| `POST`, `DELETE .../:applicationId/client-secret`                                              | `applications:manage-secrets`                                              | Yes   | Yes   | Yes       |                |        |
| `POST .../:applicationId/disable`, `POST .../:applicationId/enable`                            | `applications:disable`                                                     | Yes   | Yes   |           | Yes            |        |
| `GET .../policies`, `GET .../policies/:policyId`, `GET .../:policyId/versions`                 | `policies:read`                                                            | Yes   | Yes   | Yes       | Yes            |        |
| `POST`, `PATCH`, `DELETE` below `.../policies`                                                 | [One for each action](abac-architecture.md#policy-administration-security) | Yes   | Yes   |           | Yes            |        |
| `POST /invitations/:token/accept`                                                              | The invited person                                                         |       |       |           |                |        |
| `GET /me`, `PATCH /me`                                                                         | The person themselves                                                      |       |       |           |                |        |

The account endpoint shows how a member signs in: the account's status, whether the email is verified, and the provider names. It says nothing about other organizations. Sessions are not shown, because they belong to the person and not to an organization.

Members change their own name through `/me`. Nobody can do it for them, because the account is shared by all their organizations.

Applications are described in [OAuth 2.0 architecture](oauth2-architecture.md#clients). Their roles have endpoints of their own. See [authorization architecture](authorization-architecture.md#application-role-assignments).

## Organization lifecycle

**Creation** makes the organization, its [system roles](authorization-architecture.md#system-roles), the creator's active membership with the Owner role, and an audit event. It is one transaction, so an organization without an owner cannot exist.

If no slug is given, one is made from the name. When that slug is taken, a random suffix is added. A slug the caller chose is never altered: if it is taken, the answer is 409.

**Updates** cover the name, slug and metadata, and nothing else. Metadata is replaced as a whole. The audit event records the old and new name and slug. For metadata it records only that it changed, because the content belongs to the customer and audit events cannot be edited later.

**Deactivation** is what `DELETE` does. No data is deleted:

- `deletedAt` is set, and from then on every endpoint treats the organization as nonexistent.
- The sessions and refresh tokens of its end users are revoked, and unused authorization codes are deleted. Members stay signed in, without access to this organization.
- Its pending invitations are revoked.
- Members, roles, end users and audit events remain. The slug stays reserved, so nobody can impersonate a former customer.

It is refused while the organization has active applications, because people may be signing in to them. Disabling them first makes it a deliberate step.

**Restoration** is done by an operator, not through the API, so that a stolen session cannot undo or abuse it. After confirming the request with an owner:

```sql
UPDATE organizations SET deleted_at = NULL, updated_at = now() WHERE id = '<organization id>';
```

Members can then use the organization again with the roles they had. End users must sign in again, and invitations must be sent again. Restoration leaves no audit event on its own, so record who approved it.

## Membership lifecycle

```
invitation accepted --> ACTIVE <--> SUSPENDED
                          |             |
                          +--> removed <+
```

- **Suspending** blocks the member from their next request in this organization. They stay signed in, because their session is also for their other organizations. Their roles are kept for reactivation.
- **Removing** deletes the membership with its roles, with the same effect. The user account and its other memberships are not touched. The audit log keeps who was removed, by whom, and the roles they had.
- **Roles** can be added and removed one at a time, or replaced together with `PATCH`. A member always has at least one.

The `INVITED` status exists in the database but this API does not produce it. Someone who has been invited has an invitation, and becomes a member on acceptance.

## Ownership rules

**An organization always has at least one active owner.** An owner counts only if the membership and the user's own account are both active. A request that would leave none gets `409 LAST_OWNER`, including when an owner tries to leave or step down.

Checking this is not enough by itself: two owners leaving at the same moment could each see the other and both succeed. So every change to an organization first locks its row, and then checks. The second request waits, and sees the result of the first.

## Authorization

[Authorization architecture](authorization-architecture.md) describes roles, permissions and how access is decided. In short:

1. **The caller needs an active membership** in an active organization. Otherwise the answer is 404.
2. **One of their roles needs the permission.** Otherwise the answer is 403.
3. **Nobody can give, or act on, more access than they have.** Granting or changing a role, and managing a member, all require every permission involved. This one rule stops administrators from making themselves owners, inviting an owner, and suspending or removing one.

For changes, all of this is checked inside the transaction, after the lock. Someone who loses access while their request waits is refused.

The only role the code refers to by name is Owner, for the final-owner rule.

### Who is calling

`createRequireAuthentication` verifies the access token and then loads the user on every request, so a suspended or deleted account loses access immediately. Handlers read the caller only from `req.auth`. Schemas reject unknown fields, so a user ID in a body is an error instead of being ignored.

## Invitation lifecycle

| Status     | Meaning                                                          |
| ---------- | ---------------------------------------------------------------- |
| `PENDING`  | Can be accepted until `expiresAt`, 7 days after it was last sent |
| `ACCEPTED` | Used                                                             |
| `REVOKED`  | Withdrawn, or its organization was deactivated                   |
| `EXPIRED`  | Ran out. It can still be resent, unless a newer one replaced it  |

**Tokens** are 32 random bytes. Only a SHA-256 digest is stored, and the token is never in an API response in production, an audit event or a log.

**Accepting** requires the token and an account whose _verified_ email is the one invited. The email is compared before anything else, so other people learn nothing about the invitation. Verification matters because otherwise someone given a forwarded link could register with the invited address and get in without owning it. An existing account is used as it is, and no account is ever created.

A suspended member cannot return by accepting an invitation.

**Resending** creates a new token, and the previous link stops working. An invitation can be sent once a minute, and 5 times in total.

**An invitation outlives the inviter's access.** If the inviter leaves or is demoted, their pending invitations stay valid. Revoke them if that is not wanted.

### Delivery

`modules/invitations/invitation-delivery.js` defines what an email provider must implement. Until there is one:

- **By default invitations are refused** with `503 INVITATION_DELIVERY_UNAVAILABLE`, rather than created and never delivered.
- **In development**, `EXPOSE_INVITATION_URLS=true` returns the link as `developmentUrl` to whoever sent the invitation. The API refuses to start with this setting when `NODE_ENV` is `production`.

A message is sent after the transaction commits, so nobody receives a link that does not work. If sending fails, the response has `delivered: false` and the invitation can be resent.

The link has the form `<WEB_APP_URL>/invitations/accept#token=...`. Browsers do not send the part after `#` to servers, which keeps the token out of web server logs and `Referer` headers. **The web page it points to is not built yet.** It must take the token from the fragment and call the accept endpoint.

The accept endpoint does have the token in its path. The API's request log redacts it. **A proxy or load balancer in front of the API must do the same.**

## Tenant isolation

- The organization in the path is a claim. It is used only after the caller's membership in it is confirmed.
- Every query for a member, role or invitation filters by organization ID as well as by its own ID. A valid ID from another organization gives 404.
- An organization the caller cannot see gives exactly the same answer as one that does not exist.
- A role from another organization gives the same answer as an unknown role.
- Composite foreign keys reject cross-tenant links, even if the code above were wrong.

Two things are visible across tenants by nature. A 409 reveals that a slug is in use, because slugs are globally unique. Someone who can invite learns that an address is already a member, which they could also see in the member list. The API never says whether an address has an account.

## Audit events

Written in the same transaction as the change, so neither exists without the other. Each has the actor, organization, resource, IP address, user agent and request ID.

| Event                                                 | Recorded details                                    |
| ----------------------------------------------------- | --------------------------------------------------- |
| `organization.created`                                | Name and slug                                       |
| `organization.updated`                                | Fields changed, old and new values                  |
| `organization.deactivated`                            | Number of invitations and end-user sessions revoked |
| `membership.suspended`, `membership.reactivated`      | User                                                |
| `membership.roles_changed`                            | User, roles before and after                        |
| `membership.role_assigned`, `membership.role_removed` | User and role                                       |
| `membership.removed`                                  | User and roles                                      |
| `invitation.created`, `invitation.accepted`           | Roles                                               |
| `invitation.resent`                                   | Number of times sent                                |
| `invitation.revoked`                                  |                                                     |
| `user.profile_updated`                                | Fields changed. Belongs to no organization          |

Events about roles and refused changes are in [authorization architecture](authorization-architecture.md#audit-events), and those about policies in [ABAC architecture](abac-architecture.md#audit-and-evaluation-logging).

Invited email addresses are left out, because they are personal data and events cannot be edited. The invitation ID leads to the address.

## Rate limits

Counted in Redis for each user.

| Scope                             | Limit          |
| --------------------------------- | -------------- |
| All endpoints together            | 300 per minute |
| Creating organizations            | 10 per hour    |
| Sending and resending invitations | 50 per hour    |
| Accepting invitations             | 10 per minute  |

If Redis is down, requests are allowed and the failure is logged. These limits curb abuse by known users, so staying available matters more. [Limits on sign-in](authentication-architecture.md#rate-limits) make the opposite choice.

Requests without a valid token are rejected before any limit applies.

## Examples

These use an access token, shown as `$TOKEN`. Sign in to get one:

```
curl -X POST http://localhost:4000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{ "email": "ada@example.com", "password": "..." }'
```

Create an organization:

```
curl -X POST http://localhost:4000/api/v1/organizations \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "name": "Acme", "metadata": { "region": "eu" } }'
```

```json
{
  "id": "0197c2a4-...",
  "name": "Acme",
  "slug": "acme",
  "status": "ACTIVE",
  "metadata": { "region": "eu" },
  "createdAt": "2026-12-30T09:00:00.000Z",
  "updatedAt": "2026-12-30T09:00:00.000Z",
  "membership": {
    "id": "0197c2a4-...",
    "status": "ACTIVE",
    "joinedAt": "2026-12-30T09:00:00.000Z",
    "roles": [{ "id": "0197c2a4-...", "key": "owner", "name": "Owner" }]
  }
}
```

Invite someone, with a role ID from `GET /organizations/:organizationId/roles`:

```
curl -X POST http://localhost:4000/api/v1/organizations/$ORG/invitations \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "email": "ada@example.com", "roleIds": ["'$ROLE'"] }'
```

Suspend a member:

```
curl -X PATCH http://localhost:4000/api/v1/organizations/$ORG/members/$MEMBER \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{ "status": "SUSPENDED" }'
```

Find members by name or email, then read the next page:

```
GET /api/v1/organizations/$ORG/members?search=ada&status=ACTIVE&limit=50
GET /api/v1/organizations/$ORG/members?search=ada&status=ACTIVE&limit=50&cursor=<nextCursor>
```

A failed request always has this shape. Branch on `code`:

```json
{
  "error": {
    "code": "LAST_OWNER",
    "message": "An organization needs at least one active owner. Make someone else an owner first.",
    "requestId": "5f0c..."
  }
}
```
