# Audit logging

How IdentityHub records who did what, how administrators read it, and what the record can and cannot prove.

Related: [observability](observability-architecture.md) for logs, metrics and security alerts, [dashboard](dashboard-architecture.md) for the pages.

## Overview

```mermaid
flowchart LR
    S[A service changes something] --> R[audit-record.js: complete, classify, redact]
    R --> T[(audit_events, in the same transaction)]
    T -- after commit --> M[Metrics]
    T -- every 30 seconds --> A[Security alerts]
    T --> P[API: list, details, export]
```

| File in `apps/api/src/modules/audit`  | Holds                                                                  |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `audit-events.js`                     | The names of all events                                                |
| `audit-catalog.js`                    | What each one means: category, outcome, severity and usual actor       |
| `audit-record.js`                     | Turns what a service knows into a complete record, and removes secrets |
| `audit.repository.js`                 | Writes and reads. It has no way to change or delete                    |
| `audit.service.js`, `audit.routes.js` | Permission, tenant and export                                          |

**An event that is not in the catalog throws**, and the operation is rolled back. Nobody can add an event and forget to say what it means.

## What an event says

| Question        | Fields                                                                                |
| --------------- | ------------------------------------------------------------------------------------- |
| Who             | `actorType` and `actorId`. For administrative users also `actorUserId`, a foreign key |
| Where           | `organizationId`, and `applicationId` when it concerns one                            |
| What            | `eventType`, such as `application.secret_rotated`, and its `category`                 |
| To what         | `resourceType` and `resourceId`                                                       |
| How it ended    | `outcome` (`SUCCESS`, `FAILURE`, `DENIED`) and `severity`                             |
| In what context | `ipAddress`, `userAgent`, `sessionId`, `requestId`, `metadata` and `createdAt`        |

`FAILURE` means that it was tried and did not work, such as a wrong password. `DENIED` means that a rule refused it.

`requestId` is the ID in the `X-Request-Id` response header and in the server log, so an entry can be followed into both.

### Actors

| Type         | Who                                                            |
| ------------ | -------------------------------------------------------------- |
| `USER`       | A person who manages IdentityHub                               |
| `END_USER`   | A person who signs in to an application                        |
| `API_CLIENT` | An application, at the token endpoint                          |
| `SYSTEM`     | IdentityHub itself, or an operator on the command line         |
| `ANONYMOUS`  | Someone who did not prove who they are, as in a failed sign-in |

The two kinds of people are never mixed. A `CHECK` constraint makes sure that only a `USER` has `actorUserId`, and that end users and applications belong to an organization.

**Nobody is named without proof.** A failed sign-in has an anonymous actor, and the account that was tried is its _resource_.

`actorId`, `applicationId` and `sessionId` are deliberately not foreign keys. An event has to outlive what it is about.

### Categories

| Category         | Examples                                                                       |
| ---------------- | ------------------------------------------------------------------------------ |
| `AUTHENTICATION` | Sign-in succeeded or failed, password set or changed                           |
| `MFA`            | Second factor set up, failed, reset; step-up; policy changed                   |
| `SESSION`        | Session created, revoked or expired                                            |
| `TOKEN`          | Refresh token rotated, reused or refused                                       |
| `AUTHORIZATION`  | Roles, permissions and policies changed; a change refused to a member          |
| `ORGANIZATION`   | Created, updated, deactivated                                                  |
| `MEMBERSHIP`     | Invitations, and members suspended, reactivated or removed                     |
| `APPLICATION`    | Registered, OAuth settings, client secrets, disabled, enabled                  |
| `OAUTH`, `OIDC`  | Requests accepted and refused, consents, codes, tokens, UserInfo               |
| `SSO`            | Connections, domains, policy, sign-ins through an identity provider            |
| `IDENTITY`       | Accounts created, changed, suspended or deactivated, and their ways to sign in |
| `SECURITY`       | Signing keys, alerts, and exports of this log                                  |

There is no category for configuration in general. Such changes belong to what was configured.

The documents of each area list their events: [authentication](authentication-architecture.md#audit-events), [sessions](session-and-token-management.md#audit-events), [authorization](authorization-architecture.md#audit-events), [policies](abac-architecture.md#audit-and-evaluation-logging), [OAuth](oauth2-architecture.md#audit-events), [single sign-on](sso-architecture.md#audit-events), [second factor](mfa-architecture.md#audit-events).

### What is left out on purpose

- **Successful reads.** They would bury everything else. Exporting this log is the exception.
- **Refused reads.** An interface causes them by showing one link too many.
- **Requests by outsiders to an organization**, who could otherwise write into its log.

### Events without an organization

Administrators can belong to several organizations, so their sign-ins, sessions and second factors belong to none. These events have a null `organizationId` and appear in no organization's log. An operator can query them in the database, and they count in the metrics. Signing keys and suspended administrator accounts are recorded the same way.

## When recording fails

| Situation                               | What happens                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A change                                | The event is written in the same transaction. If that fails, the change is undone and the request fails       |
| A refused sign-in, code or token        | The request fails with an error, rather than answering without a record                                       |
| A change refused for lack of permission | The refusal stands. The failure is logged as an error and counted in `identityhub_audit_event_failures_total` |

So no successful security-relevant change goes unrecorded. The price is that the audit table must be writable for the product to work.

Metrics are fed only after the commit. An operation that was rolled back is counted nowhere.

## Integrity

What holds:

- A trigger refuses `UPDATE`, `DELETE` and `TRUNCATE` on `audit_events`, whoever asks.
- The API has no endpoint that changes or deletes events, and the repository no function for it.
- Foreign keys restrict deletion, so removing an organization or a user cannot take events along.

What does **not** hold: the log is not tamper-proof. **Whoever owns the table can switch the trigger off**, and by default the API connects as the owner. There is no chain of hashes or signature that would show it afterwards.

Close the larger part of this gap in production. Let the owner run migrations only, and give the API a role that can add events but nothing more:

```sql
CREATE ROLE identityhub_app LOGIN PASSWORD '…';
GRANT USAGE ON SCHEMA public TO identityhub_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO identityhub_app;
REVOKE UPDATE, DELETE ON audit_events FROM identityhub_app;
REVOKE ALL ON _prisma_migrations FROM identityhub_app;
```

Tables from later migrations need the third line again. With this role, deleting, truncating and disabling the trigger are refused by PostgreSQL, while adding and reading work.

For evidence that must stand up against a database administrator, also send the events to storage that they cannot change.

A chain of hashes was left out. It would make every write wait for the one before, and whoever can rewrite a row could also rewrite the chain.

## Redaction

Services pass only what an event needs, and never a secret. As a second line of defense, `audit-record.js` replaces the following with `[redacted]`, at any depth:

- text in fields with a telling name, such as `newPassword`, `clientSecret`, `refreshToken`, `totpCode` or `assertion`
- anything that looks like an IdentityHub token or secret, a JSON Web Token or a private key, in any field

Text longer than 2,000 characters is shortened. The redaction cannot recognize a secret without a telling name or shape, which is why it is not the first line.

Events do contain personal data: IP addresses, user agents, and email addresses in some changes.

## API

All are below `/api/v1/organizations/{organizationId}`. The [API reference](../README.md#documentation) has every field.

| Endpoint                    | Permission          | Purpose                          |
| --------------------------- | ------------------- | -------------------------------- |
| `GET /audit-logs`           | `audit-logs:read`   | One page of events, newest first |
| `GET /audit-logs/{eventId}` | `audit-logs:read`   | One event                        |
| `GET /audit-logs/export`    | `audit-logs:export` | A file                           |

The system roles owner, admin and security admin have both permissions. Developers and viewers have neither.

**Filters:** `from`, `to`, `actorType`, `actorId`, `action`, `category`, `outcome`, `severity`, `resourceType`, `resourceId`, `applicationId`, and `search`. Search finds part of an action's name, or a whole request ID, resource ID, actor ID, application ID or IP address.

**Pages** use a cursor over time and ID, so they stay correct while events are added, and page 1,000 is as fast as page 1.

**Tenant isolation:** the organization in the path is part of every query. An event of another organization is answered with 404, like one that does not exist.

**Names** are looked up when reading, and only within what the organization may see: its own members and applications. An end user's email address is shown only to members with `end-users:read`.

### Export

- CSV for spreadsheets, or NDJSON for programs, with the same filters as the list.
- Read in batches and sent at the speed of the client, so the size does not matter to memory.
- At most 100,000 events. Beyond that the answer is 409 `EXPORT_TOO_LARGE`, never a file that silently misses some.
- 10 exports in 10 minutes for each member.
- Recorded as `audit_log.exported`, with the filters, before the first byte is sent.
- Cells that a spreadsheet would run as a formula get an apostrophe in front, since anyone can choose their user agent.
- If something breaks halfway, the connection is cut off, so that nobody takes half a file for a whole one.

## Upgrading

The migration `20261230140000_extend_audit_events` gives older events the new columns, derived from what they already say. It disables the append-only trigger for that one statement, inside its transaction. No recorded value changes.

**Stop the API before running it.** Earlier versions cannot write the new columns. Events of an end user or application without an organization, and those without a request ID, get `ANONYMOUS` or `SYSTEM` as their actor, because nothing proves more.

## Limitations

- **There is no retention or archiving.** The table only grows. Before deleting anything, decide how long events must be kept. Partitioning by month would make that cheap.
- **Changes made directly in the database** are not recorded.
- **Events arrive in the dashboard by asking again**, not by push.
