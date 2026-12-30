---
name: backend-architecture
description: Structure and implementation rules for the Express API in apps/api. Use when adding or changing modules, services, repositories, middleware, Prisma models, migrations, Redis usage, configuration, logging or startup and shutdown behavior.
---

# Backend architecture

Stack: Node.js 22, Express 5, ES Modules, Zod 4, Prisma 7 with the `pg` driver adapter, PostgreSQL, Redis. JavaScript only.

## Structure

```
apps/api/src/
  server.js         Composition root: reads env, creates resources, listens, shuts down.
  app.js            Builds the Express app from injected dependencies. No I/O.
  config/           Environment schema.
  infrastructure/   Clients for external systems (database, Redis).
  lib/              Small helpers with no knowledge of features.
  middleware/       Middleware used across features.
  modules/<name>/   One directory per feature.
```

A module contains only the files it needs:

```
<name>.routes.js      URL, method, middleware order. Creates the router.
<name>.controller.js  HTTP to service call and back. Add when route handlers grow.
<name>.service.js     Business rules and transactions. Knows nothing about HTTP.
<name>.repository.js  Prisma queries. The only place that touches the client.
<name>.schemas.js     Zod schemas for input.
```

## Rules

1. **Dependencies point inward:** routes, then service, then repository. A service never receives `req` or `res`. A repository never throws HTTP errors.
2. **Factories, not singletons.** `createXService({ repository, logger })` receives what it needs. Only entry points (`server.js` and `cli/`) read `process.env` and construct clients. This is what lets tests run without mocking modules.
3. **Services use the store.** Repositories come from `infrastructure/store.js`. For several writes use `store.transaction`, and inside it only the store it passes. Do not import another module's repository.
4. **Abstract on the second real use.** No base classes, generic repositories or dependency injection containers.

## Tenant isolation

This is the most important invariant in the system.

- Every tenant-owned table has a non-null tenant ID, and indexes and unique constraints begin with it.
- Every repository method on tenant-owned data takes the tenant ID as a required argument and filters by it. `findById(id)` alone is a defect. `findById({ tenantId, id })` is correct.
- A tenant ID in the path is a claim. Call `authorization.authorize` before using it, or inside the transaction for writes: `authorizeChange` when the change can affect who has access, `authorizeDataChange` for other data. Never take it from the body.
- A new permission needs its constant in `permissions.js`, its place in `SYSTEM_ROLES`, a migration that does both for existing organizations, and a guard on the route.
- An operation that policies control is listed in `modules/authorization/operations.js`, and its service calls `requirePolicies` with the locked record. Adding one is described in `docs/abac-architecture.md`.
- Prisma ignores a filter whose value is `undefined`. Look up single records with `findUnique`, which throws instead of returning someone else's row.
- Use composite foreign keys where a row references another tenant-owned row, so the database rejects cross-tenant references. The parent needs `@@unique([organizationId, id])`. PostgreSQL skips the key if any column is NULL, so optional references also need a `CHECK`.
- Redis keys include the tenant ID when the value is tenant-specific.

## Errors

- Throw `AppError` for expected failures, with a code from `@identityhub/shared`. Its message is sent to the client, so it must be safe to publish.
- Let everything else propagate. Express 5 forwards rejected promises to the error handler, so route handlers need no `try/catch` or async wrapper.
- Catch only to add meaning, such as turning a Prisma unique violation (`P2002`) into a 409, and pass the original as `cause`.
- `middleware/error-handler.js` is the only place that writes an error response. OAuth endpoints are the exception, because their format is set by specification. See `oauth-oidc-engineering`.

## Prisma and PostgreSQL

- Prisma stays on 7.x for `prisma`, `@prisma/client` and `@prisma/adapter-pg`, all pinned to one exact version. Upgrade them together.
- The generator is `prisma-client-js` because the newer `prisma-client` generator emits TypeScript.
- Models are singular PascalCase, mapped to plural snake_case tables with `@@map`, and columns to snake_case with `@map`. Timestamps are `timestamptz`.
- Primary keys are non-sequential (UUIDv7 or similar). IDs are identifiers, not secrets.
- Select explicit fields. A query that returns a password hash or secret must be a separate, clearly named method.
- Change the schema through migrations only. Review the generated SQL, and add `NOT NULL` by hand to new list columns.
- Prisma does not track `CHECK` constraints or triggers. Write them in SQL, and update `docs/database-architecture.md` with the schema. Never edit an applied migration or use `db push` on shared databases.
- Make changes to live tables in backward-compatible steps: add, backfill, switch reads, then remove.
- Put invariants in the database (unique, foreign key, check). A read followed by a write is a race without a constraint, lock or conditional update.
- Keep transactions short, with no network calls or password hashing inside.
- Raw queries use tagged templates (`$queryRaw`). `$queryRawUnsafe` with input is SQL injection.

## Redis

- Use it for data that can be lost or rebuilt: rate-limit counters, caches, short-lived one-time state.
- Every key has a TTL and a documented name such as `ratelimit:login:<hash>`.
- Decide what happens when Redis is unavailable, per use. Caches fall through to the database. Security controls need a deliberate, documented choice.
- Consume one-time values atomically with `GETDEL` or a Lua script, never `GET` then `DEL`.

## Configuration

Add variables to `src/config/env.js` and `.env.example`, and to `passThroughEnv` for `dev` in `turbo.json`. Required secrets have no default. Validation errors name the variable, never its value.

## Logging

- Use `req.log` in request scope so the request ID is attached. `console` is blocked by lint.
- The request logger is an allowlist. Do not add headers, bodies or query strings to it.
- Log objects first, message second: `req.log.info({ userId }, 'Session revoked')`.
- Operational logs and audit events are different things. Audit events are stored records, written with `auditEvents.record` in the transaction they describe.

## Lifecycle

Any new resource with a connection or timer gets a `close()` and is added to `resources` in `server.js`. Any dependency the API cannot work without is added to `readinessChecks`. Liveness never checks dependencies.

## Common mistakes

- Reading `process.env` outside an entry point.
- Registering middleware or routes after `notFound` and `errorHandler`.
- Assigning to `req.query`, which is a read-only getter in Express 5.
- Using Express 4 wildcards. Express 5 needs a name: `/files/*path`.
- Passing `req.body` straight to Prisma, which lets callers set any column.
- Blocking the event loop with synchronous crypto functions.
