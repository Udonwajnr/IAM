# Identity architecture

IdentityHub holds two kinds of people, and keeps them apart:

- **Administrative users** manage an organization in IdentityHub: its settings, applications, members and end users. They are IdentityHub's own users.
- **End users** sign in to an organization's applications. They are the organization's users, and IdentityHub looks after them on its behalf.

If Acme uses IdentityHub for its shop, Acme's developer is an administrative user and Acme's shoppers are end users.

This document covers what separates the two and why. The tables are in [database architecture](database-architecture.md), and members and invitations are in [organization management](organization-management.md).

How each kind signs in is in [authentication architecture](authentication-architecture.md). How they stay signed in is in [session and token management](session-and-token-management.md). What each kind may do is in [authorization architecture](authorization-architecture.md) and [ABAC architecture](abac-architecture.md). How applications let IdentityHub sign end users in is in [OAuth 2.0 architecture](oauth2-architecture.md). How an organization's identity provider signs them in is in [enterprise single sign-on](sso-architecture.md).

## Control plane and data plane

|                         | Control plane                       | Data plane                                              |
| ----------------------- | ----------------------------------- | ------------------------------------------------------- |
| Who                     | People managing organizations       | People signing in to applications                       |
| Account                 | `User`, global                      | `EndUser`, belongs to one organization                  |
| External accounts       | `Identity`                          | `EndUserIdentity`                                       |
| Link to an organization | `Membership`, any number            | A column on the record, exactly one                     |
| Access                  | Roles in an organization            | Roles in one application, with no effect in IdentityHub |
| Sessions                | `Session`, `RefreshToken`           | `EndUserSession`, `EndUserRefreshToken`                 |
| OAuth codes and consent | Never                               | `OAuthAuthorizationCode`, `OAuthConsent`                |
| Roles given through     | `MembershipRole`                    | `EndUserRoleAssignment`                                 |
| Managed through         | `/me`, `/organizations/:id/members` | `/organizations/:id/end-users`                          |

**The two never refer to each other.** No foreign key leads from one to the other. The only trace is in the audit log, which records which administrative user changed which end user.

### Why not one `User` table with a type?

An earlier version of the schema required everyone who signed in to an application to be a member of its organization. That was wrong in three ways:

- **Privilege.** Every shopper would have had a membership, the record that administrative access hangs on. One wrong role assignment, or one missing check, would have made a customer an administrator.
- **Isolation.** `User` is global with one email across the platform. Acme and Globex would have shared one account for the same shopper, so each could affect, or learn about, the other's customer.
- **Lifecycle.** Suspending a shopper at Acme must not touch the same person at Globex, or their own IdentityHub account.

With separate tables, confusing the two is a foreign key error, not a security hole.

## `User` and `EndUser`

| Question                               | `User`                                | `EndUser`                                          |
| -------------------------------------- | ------------------------------------- | -------------------------------------------------- |
| Where is the email unique?             | Across the platform                   | Within the organization, among those not deleted   |
| Who may change the profile?            | Only the person, through `/me`        | Administrators with `end-users:update`             |
| Who may suspend it?                    | An organization suspends a membership | An organization suspends the end user              |
| What happens to a deleted one's email? | Stays reserved                        | Can be used again, by a new end user with a new ID |

**The same email never means the same person.** One address can belong to an administrative user, an end user at Acme and an end user at Globex. These are three unrelated accounts. Nothing looks one up from another, and the API does not reveal that the others exist.

**An organization cannot edit an administrative user's profile.** The account is shared with that person's other organizations, so a change made by one would show up in all of them. Administrators can see how a member signs in, but not change it.

**An end user's profile** has its searchable fields as columns, a `profile` object with a few standard OpenID Connect claims, and `metadata` for the organization's own values. Applications receive some of it through [OpenID Connect](oidc-architecture.md#scopes-and-claims), if the end user allows it. `metadata` never leaves. `metadata` is for administrators and should stay out of tokens unless a phase decides otherwise.

**Neither has a password column.** See [credentials](#credentials).

## `Identity` and `EndUserIdentity`

An identity is an account at an external provider that a person signs in with. Someone can have several.

- **Matching uses the provider and its subject**, the provider's permanent identifier. Emails can change hands, so they never identify anyone.
- **`EndUserIdentity` is unique within an organization.** One Google account can belong to an end user at Acme and to another at Globex, but not to two at Acme.
- **Accounts are never linked or merged because emails match.** Otherwise anyone who registers a victim's address at a careless provider could take over the account. Adding an identity requires an administrator to name the end user.
- **An account at the organization's own provider names its connection.** Its provider is `sso:<connection ID>`, and the issuer is stored with it. The first sign-in can also create the end user. See [who it is](sso-architecture.md#who-it-is).
- **An administrator vouches for an identity they add.** IdentityHub does not check it with the provider, and stores its email as unverified. The audit log records who added it.
- **Removing one ends the end user's sessions.** A session does not record which identity started it, only the connection, so this is the safe assumption.
- **`local` is the provider for passwords.** An administrator cannot add it, because only the person may choose the password. Removing it removes the password.

The provider's subject is accepted but never returned.

## Sessions

`Session` is for IdentityHub's own dashboard. `EndUserSession` is for an application's users, and always names the organization, the application and the end user. All three must belong together, which the database checks.

Each has its own refresh token table, so a token of one kind cannot be found by a lookup for the other, even by mistake.

| Action                                                        | Administrative sessions       | End-user sessions            |
| ------------------------------------------------------------- | ----------------------------- | ---------------------------- |
| Suspend or remove a member                                    | Continue, without access here | Unaffected                   |
| Suspend an administrative user                                | All of theirs                 | Unaffected                   |
| Suspend or delete an end user                                 | Unaffected                    | Theirs, in every application |
| Reset the [second factor](mfa-architecture.md) of an end user | Unaffected                    | Theirs, in every application |
| Remove an end user's identity                                 | Unaffected                    | Theirs, in every application |
| Deactivate the organization                                   | Continue, without access here | All                          |

Revoking an end user's sessions also revokes their refresh tokens and deletes their unused authorization codes, which could otherwise become new sessions.

`Session.applicationId` is a leftover from before the separation. Nothing sets it, and it can be removed in a later migration. The same goes for `Session.organizationId`: an administrative session belongs to the person, and access to each organization is checked on every request.

## End users and applications

An end user belongs to the organization, not to one application. The same account works in all of its applications, which is what makes single sign-on possible.

There is **no table of which end users may use which application**. Today the answer is always "all of them", so it would have to be kept complete for no benefit. The applications someone has used can be found from their sessions. What someone may do _inside_ an application is a separate matter, decided by their [application roles](authorization-architecture.md#data-plane). Someone without any role can still sign in, and the application decides what that means. Whether end users see each other's profiles is decided by the [policies of the application](abac-architecture.md#data-plane-abac).

## End-user lifecycle

```
created --> ACTIVE <--> SUSPENDED
              |             |
              +--> deleted <+
```

- **Created** by an administrator, active and with an unverified email. There is no way to sign in with a password yet: it needs a link sent to the person, in a later phase. An end user can also register themselves through an application, with a password, or be [created by their first single sign-on](sso-architecture.md#creating-end-users).
- **Suspended:** cannot sign in, and all sessions end. Profile and identities are kept.
- **Reactivated:** only from suspended. Ended sessions stay ended.
- **Deleted:** ends all sessions, deletes the identities and application roles, and sets `deletedAt`. Identities of [single sign-on](sso-architecture.md#linking) stay, or the next sign-in would create the person again. The API then treats the end user as nonexistent, and nothing in it can restore them.

Changing the email or phone number clears its verification. Changing only the capital letters of an email does not.

### Retention

After deletion the profile row, its revoked sessions and the audit history remain, so that past activity can still be explained. They contain personal data. **There is no purge job yet, and one with an agreed retention period is needed before launch.**

To erase someone completely, delete the row. Their sessions, tokens and codes go with it, and the audit events remain with only the ID:

```sql
DELETE FROM end_users
WHERE organization_id = '<organization id>' AND id = '<end user id>' AND deleted_at IS NOT NULL;
```

## Management API

All paths start with `/api/v1/organizations/:organizationId`, except `/me`.

| Method and path                                                 | Permission                    | Owner | Admin | Viewer |
| --------------------------------------------------------------- | ----------------------------- | ----- | ----- | ------ |
| `GET /end-users`                                                | `end-users:read`              | Yes   | Yes   |        |
| `POST /end-users`                                               | `end-users:create`            | Yes   | Yes   |        |
| `GET /end-users/:endUserId`                                     | `end-users:read`              | Yes   | Yes   |        |
| `PATCH /end-users/:endUserId`                                   | `end-users:update`            | Yes   | Yes   |        |
| `DELETE /end-users/:endUserId`                                  | `end-users:delete`            | Yes   | Yes   |        |
| `POST /end-users/:endUserId/suspend`                            | `end-users:suspend`           | Yes   | Yes   |        |
| `POST /end-users/:endUserId/reactivate`                         | `end-users:suspend`           | Yes   | Yes   |        |
| `POST /end-users/:endUserId/reset-mfa`                          | `end-users:reset-mfa`         | Yes   | Yes   |        |
| `GET /end-users/:endUserId/identities`                          | `end-users:read`              | Yes   | Yes   |        |
| `POST /end-users/:endUserId/identities`                         | `end-users:manage-identities` | Yes   | Yes   |        |
| `DELETE /end-users/:endUserId/identities/:id`                   | `end-users:manage-identities` | Yes   | Yes   |        |
| `GET /applications/:applicationId/end-users/:endUserId/roles`   | `end-users:read`              | Yes   | Yes   |        |
| `POST`, `DELETE` on the same path                               | `end-users:manage-roles`      | Yes   | Yes   |        |
| `GET /end-users/:endUserId/consents`, `DELETE` on `/:consentId` | `end-users:manage-consents`   | Yes   | Yes   |        |
| `GET /members/:membershipId/account`                            | `members:read-account`        | Yes   | Yes   |        |
| `GET /me`, `PATCH /me` (under `/api/v1`)                        | The person themselves         |       |       |        |

Policies can deny updating, suspending, reactivating, deleting and resetting the second factor for certain end users. See [ABAC architecture](abac-architecture.md).

Security administrators can read, suspend and reactivate end users, and revoke their consents. Developers and viewers get no access to them, because this is the personal data of an organization's customers.

These endpoints use the same authorization as the rest of the API: an active membership, then a permission, both checked again inside the transaction for changes.

**Locking.** Changes to end users take a shared lock on the organization, then an exclusive one on the end user. Changes to different end users can run at the same time. A change to who has access takes the exclusive organization lock, so an administrator who is being suspended cannot finish one more change afterwards.

## Tenant isolation

**Guaranteed by PostgreSQL**, whatever the code does:

- An end user belongs to exactly one organization, and email, username and external identity are unique within it.
- An identity, session, authorization code or consent belongs to the same organization as its end user.
- A session's, code's or consent's application belongs to that organization too.
- An application role is given only to end users of its organization, and never to a member.
- A refresh token belongs to an end-user session of its organization, and rotates once, within one family.
- A `User` cannot own an end-user session, identity or code, and an `EndUser` cannot have a membership or an administrative session.

**Enforced by the application**, and covered by tests:

- Every query filters by organization ID. An ID from another organization gives 404, the same as one that does not exist.
- `organizationId`, IDs, status and verification dates cannot be set through a request body.
- Only active members with the permission can read or change end users.

**A new or refreshed session is only for an active end user, application and organization.** This is checked while their rows are locked, in the transaction that writes the session.

## Credentials

Each domain has its own table of passwords, with a foreign key to its own kind of identity. One shared table would need an "owner type" column, which a foreign key cannot check. A password is a record of its own, so that an ordinary query for a profile can never load a hash. [Second factors](mfa-architecture.md#two-separate-systems) follow the same rules, and future kinds of credentials should too. See [authentication architecture](authentication-architecture.md#password-credentials).

## OAuth and OpenID Connect

The [authorization server](oauth2-architecture.md) signs in end users only. An administrative user has no way to take part, even for an application they manage. Rules that follow from this design:

1. **The client decides the organization.** The application found by `client_id` has one organization, and the end user is looked up only there.
2. **Creating a session or code must lock the end user row** (`FOR SHARE` or stronger) and check that it is active and not deleted, in the same transaction. Suspension locks the same row, so without this a sign-in in progress could create a session just after suspension revoked the others. The organization row needs the same treatment, because of deactivation. `lockOwner` in `session-domains.js` does both.
3. **`sub` is the `EndUser` ID, or for pairwise clients a value computed from it.** It is stable, never reused, and different at each organization, so organizations cannot match their users with each other's. See [subject identifiers](oidc-architecture.md#subject-identifiers).
4. **`email_verified` comes from `emailVerifiedAt`**, never from an identity's email.
5. **End-user tokens must not work on this management API.** They have a different audience and a separate verifier. This is also true of the tokens that clients receive.
6. **An unknown external account is not linked by email.** It either becomes a new end user or is refused, as the organization chooses with [`createsEndUsers`](sso-architecture.md#creating-end-users).

## Security considerations

- **Audit events contain no personal data about end users.** They name the fields that changed, not the values, because events cannot be edited or erased.
- **Search** treats `%` and `_` as ordinary characters. It scans the organization's end users, which is fine for thousands. An organization with hundreds of thousands needs a trigram index.
- **Conflicts reveal existence.** `EMAIL_TAKEN` tells an administrator that an end user exists, which they could also see in the list. Public registration reveals the same to anyone, which [cannot be avoided until emails are verified](authentication-architecture.md#what-a-failure-reveals).
- **`picture` and `website` must be `https`**, which excludes `javascript:` links. An interface that shows them must still treat them as untrusted.

### Audit events

| Event                                                 | Recorded details                                                                 |
| ----------------------------------------------------- | -------------------------------------------------------------------------------- |
| `end_user.created`                                    |                                                                                  |
| `end_user.provisioned`                                | Created by [single sign-on](sso-architecture.md#audit-events)                    |
| `end_user.registered`, `end_user.login_succeeded`     | Application                                                                      |
| `end_user.login_failed`                               | Application and reason                                                           |
| `end_user.updated`                                    | Names of the changed fields                                                      |
| `end_user.email_changed`                              | Whether the previous email was verified                                          |
| `end_user.suspended`                                  | Number of sessions ended                                                         |
| `end_user.reactivated`                                |                                                                                  |
| `end_user.deactivated`                                | Number of sessions ended, and identities and roles deleted                       |
| `end_user.identity_added`                             | Identity ID and provider                                                         |
| `end_user.identity_removed`                           | Identity ID, provider and number of sessions ended                               |
| `end_user.role_assigned`, `end_user.role_removed`     | Application and role                                                             |
| `end_user.session_…`, `end_user.refresh_…` and others | See [session and token management](session-and-token-management.md#audit-events) |
| `user.profile_updated`                                | Names of the changed fields. Belongs to no organization                          |
