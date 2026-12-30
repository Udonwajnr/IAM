# Architecture

## Overview

```
Browser ──> apps/web (Next.js, :3000)
   │
   └──────> apps/api (Express, :4000) ──> PostgreSQL (:5434)
                                     └──> Redis (:6380)

packages/shared: constants used by both applications
```

The two applications run and deploy independently. The web app has no database access, so the API is the only place where access rules are enforced.

See also [identity architecture](identity-architecture.md), [authentication architecture](authentication-architecture.md), [authorization architecture](authorization-architecture.md), [ABAC architecture](abac-architecture.md), [session and token management](session-and-token-management.md), [OAuth 2.0 architecture](oauth2-architecture.md), [OpenID Connect architecture](oidc-architecture.md), [enterprise single sign-on](sso-architecture.md), [multi-factor authentication](mfa-architecture.md), [audit logging](audit-logging-architecture.md), [observability](observability-architecture.md), [dashboard](dashboard-architecture.md), [database architecture](database-architecture.md) and [organization management](organization-management.md).

## Decisions

**Administrators and end users are separate.** People who manage organizations and people who sign in to their applications have different tables, sessions and endpoints. [Identity architecture](identity-architecture.md) explains why.

**One transaction can span several modules.** `infrastructure/store.js` groups the repositories. Its `transaction` passes a service a set bound to one database transaction, so creating an organization can also create roles, a membership and an audit event, or none of them.

**The API description comes from the validation schemas.** `openapi/document.js` turns the Zod schemas into OpenAPI, so the two cannot disagree. A test fails if a route is missing from it.

**Access tokens are signed, but sessions and accounts are still checked on every request.** A token proves who is calling, and the database says whether they still may. Ending a session therefore works at once. [Authentication architecture](authentication-architecture.md) has the details.

**Permissions are read from the database on every request, and never from the token.** A change to someone's roles therefore applies at once. Members and end users have separate roles, tables and evaluators, and one function makes the final decision for both. [Authorization architecture](authorization-architecture.md) explains it.

**Policies narrow what roles allow, and never add to it.** They are data that administrators write, checked against fixed lists of attributes and operators and never run as code. A mistake in one can refuse too much, but cannot grant a permission. [ABAC architecture](abac-architecture.md) explains it.

**Redis is an aid, never the authority.** It holds rate limits, and for 30 seconds at most that a session is valid. When it is down, sessions are checked in PostgreSQL, and only signing in, registering, second factors, and OAuth requests that need a page stop. Sign-ins at an identity provider wait there too, encrypted. [Session and token management](session-and-token-management.md#redis) explains the trade-off.

**One session service, two sets of tables.** The rules for administrators and end users are the same, and a mistake in one of two copies would be a security hole. The service is built once for administrators and once for each type of end-user session, and each instance can reach only its own.

**What an OAuth client receives is a session of the end user.** Refreshing, reuse detection, suspending and revoking therefore work for clients without a second implementation. [OAuth 2.0 architecture](oauth2-architecture.md) explains it.

**OpenID Connect is part of the OAuth server, with a key of its own.** An ID token is issued in the same transaction as the access token. Two keys and algorithms mean that neither can pass for the other. [OpenID Connect architecture](oidc-architecture.md) explains it.

**An identity provider replaces the password, and nothing else.** IdentityHub is a client of the provider and a provider for the applications. Whoever comes back is matched by the provider's identifier, never by email, and gets the same kind of session. [Enterprise single sign-on](sso-architecture.md) explains it.

**Secrets that must be read again are encrypted.** Everything else that is secret is stored as a hash. Client secrets of identity providers cannot be, because they are sent to the provider, and those of authenticator apps are needed to compute codes. Their key is in the environment, not in the database.

**A sign-in without its second factor is not a session.** It is a record of its own, in PostgreSQL, that opens nothing but the next step. Using it up and creating the session are one transaction. [Multi-factor authentication](mfa-architecture.md) explains it.

**A change and its audit event succeed or fail together.** What cannot be recorded does not happen. The database refuses to change or delete events, but its owner can switch that off. [Audit logging](audit-logging-architecture.md#integrity) says how to close that gap.

**Metrics are on a port of their own, without tenants or people in them.** Security alerts come from the audit log through fixed rules. [Observability](observability-architecture.md) explains both.

**The dashboard has no rights of its own.** It uses the public API with the access of the person who is signed in, and keeps their token in memory only. [Dashboard](dashboard-architecture.md) explains it.

**Addresses that customers enter are called with a guarded client.** `infrastructure/outbound-fetch.js` reaches only public addresses over `https`, so nobody can use the API to look into the internal network.

**The OAuth endpoints are mounted before the shared middleware.** Their errors, body format and rules for other websites are set by the specifications, and differ from the rest of the API.

**The Express app is separate from the server.** `app.js` builds the application from injected dependencies and performs no I/O. `server.js` reads the environment, creates connections and handles shutdown. Tests run the full middleware stack with no ports or services.

**There are two health endpoints.** `/health` answers whether the process works. `/health/ready` also checks PostgreSQL and Redis. If liveness depended on the database, an outage would make an orchestrator restart healthy processes.

**The API starts when a dependency is down.** It reports not-ready and reconnects in the background, so start order does not matter.

**Each application has its own `.env`.** The web process never receives database credentials. The root `.env` configures Docker Compose only.

**Request logs use an allowlist.** Only method, path, status, duration and request ID are recorded. An identity provider sees credentials in headers, bodies and query strings, and a list of things to hide always misses one. Logged errors keep only their type, message, code and stack, because database errors can carry the rejected row.

**Prisma is pinned to 7.10.1.** The `prisma` package's 8.x release has no matching `@prisma/client` release. The schema uses the `prisma-client-js` generator, because its successor generates TypeScript.

**`effect` and `mysql2` are overridden in the root `package.json`.** The Prisma CLI pins versions with published advisories. Remove the overrides once Prisma ships patched versions.

**ESLint uses the Next.js and React Hooks plugins directly.** `eslint-config-next` installs TypeScript tooling and plugins whose declared support stops at ESLint 9.

**Local services use ports 5434 and 6380.** This avoids clashes with PostgreSQL and Redis installations on the default ports. Both listen on the loopback interface only.
