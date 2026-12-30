---
name: testing-engineering
description: How IdentityHub is tested with Jest, Supertest and React Testing Library. Use when writing, changing or debugging tests, choosing a test level, or verifying that a phase is complete.
---

# Testing engineering

A test earns its place by failing when behavior breaks. In an identity system, the important behavior is usually a refusal.

## Levels

| Level         | Location                    | Runs with                  | Covers                                                           |
| ------------- | --------------------------- | -------------------------- | ---------------------------------------------------------------- |
| Unit and HTTP | `apps/api/test/unit`        | `npm test`                 | Services, and routes through Supertest with injected substitutes |
| Integration   | `apps/api/test/integration` | `npm run test:integration` | Real PostgreSQL and Redis: queries, constraints, atomicity       |
| Component     | `apps/web/test`             | `npm test`                 | What a person sees and does                                      |
| Shared        | `packages/shared/test`      | `npm test`                 | Shared utilities and constants                                   |

`npm test` must pass on a machine with no Docker and no `.env`. Anything that needs a service belongs in integration.

## API tests

- Build the app with `createApp({ ... })` and pass substitutes. Do not start a listener or read `process.env`.
- The API uses native ES Modules. `jest.mock` does not hoist there, so inject dependencies. Import `jest` from `@jest/globals` when you need `jest.fn()`.
- Assert status, `error.code` and the fields that matter. Do not assert the wording of messages.
- Do not mock Prisma's query API to test a repository. That only proves the mock works. Use the real database.
- Errors created by Node internals belong to another realm in Jest, so `toBeInstanceOf(Error)` can fail for them. Assert the name or outcome.

## Integration tests

- Tests run in a temporary `<name>_test` database that global setup builds from the migrations. Connect with `getTestDatabaseUrl()`, never `DATABASE_URL`.
- Create rows with `createFixtures`, and assert rejected writes with the helpers in `support/violations.js`, which check the constraint's name.
- Each test creates what it needs with unique values, and does not depend on order.
- `createTestApi` signs requests with real access tokens: `as(user)`, `withToken(token)` and `asStranger()`. Rate limits are real too, so send sign-in attempts through `asStranger`, which has an address of its own.
- Close every client in `afterAll`. If Jest does not exit, find the open handle instead of adding `--forceExit`.

## Frontend tests

- Query by role and accessible name first, then label, then text. Use a test ID only as a last resort.
- Substitute the network at `fetch` and restore it afterwards. Await results with `findBy`.
- Cover loading, empty and error states. Do not use whole-page snapshots.
- jsdom does not lay out or paint. Check visual work in a browser.

## Required for security behavior

For each protected operation, prove that these fail:

- No credentials, and expired or revoked credentials.
- A valid user without the permission.
- **A valid user from another tenant**, who must receive 404, with the data unchanged.
- Tampered, reused or wrong-purpose tokens.
- Two concurrent uses of a single-use value, where exactly one succeeds. This must be an integration test.

Also assert that secrets are absent from responses and captured logs.

## Practice

- Name tests as behavior: "returns 404 for a client in another tenant".
- When fixing a bug, first write the test that fails because of it.
- Control time by injecting a clock or using fake timers. Do not wait with `sleep`.
- Use a real value for expected results. Do not recompute them with the code under test.
- Obviously fake credentials only. Never a real key, even an expired one.
- Never skip, weaken or delete a failing test to make the suite pass. Find out why it fails.
- Coverage shows what is untested. It is not a goal by itself.

## Before saying a phase is done

Run these from the root, and report the actual results, including anything not run:

```
npm run lint
npm run format:check
npm test
npm run test:integration   # needs npm run infra:up
npm run build
```

Then start the applications and exercise the changed behavior for real. Passing tests do not prove that the server starts.
