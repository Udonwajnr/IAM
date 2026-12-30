---
name: api-design
description: Conventions for IdentityHub's HTTP API. Use when adding or changing endpoints, request or response shapes, status codes, error codes, pagination, filtering, versioning, idempotency or validation schemas.
---

# API design

Customers build on this API, so a published shape is a commitment. Decide the contract before the implementation: method, path, input, success, each error, and who may call it.

## Scope

These rules cover the management API. OAuth, OIDC and SCIM endpoints follow their own specifications, including paths, field names and error formats.

## Paths

- Product endpoints start with `/api/v1`. The examples here leave out `/api`. Health checks are unversioned.
- Plural, kebab-case nouns: `/v1/api-keys/:apiKeyId`. Nest one level at most.
- An action that is not a plain update is a `POST` to a sub-resource: `POST /v1/sessions/:sessionId/revoke`.
- Never put secrets, tokens or email addresses in a path or query string. They end up in logs and browser history. The one exception is accepting an invitation, whose token the request logger redacts.

## Methods and status codes

| Case                                  | Status                      |
| ------------------------------------- | --------------------------- |
| Read or update succeeded              | 200                         |
| Created                               | 201 with `Location`         |
| Accepted for later processing         | 202                         |
| Succeeded with nothing to return      | 204                         |
| Malformed or invalid input            | 400                         |
| Not authenticated                     | 401 with `WWW-Authenticate` |
| Authenticated but not permitted       | 403                         |
| Missing, or belongs to another tenant | 404                         |
| Conflicts with current state          | 409                         |
| Body too large                        | 413                         |
| Rate limited                          | 429 with `Retry-After`      |
| Unexpected failure                    | 500                         |
| Dependency unavailable                | 503                         |

Use `PATCH` for partial updates: an omitted field is unchanged, `null` clears it. `GET` never changes state.

## Responses

- JSON with camelCase fields. Return a single resource as an object. Return a collection as `{ "data": [...], "nextCursor": "..." }`, with `nextCursor` null on the last page.
- Timestamps are ISO 8601 in UTC and end in `At`: `createdAt`. IDs are opaque strings.
- Booleans read as statements: `isActive`, `emailVerified`.
- Build responses with an explicit mapper that lists fields. Never return a database record. A column added later must not leak by default.
- A secret appears only in the response that creates it.
- Send `Cache-Control: no-store` for anything sensitive or user-specific.

## Errors

Every error has one shape:

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "The requested resource was not found.",
    "requestId": "5f0c..."
  }
}
```

- `code` is stable, UPPER_SNAKE_CASE and defined in `packages/shared/src/error-codes.js`. Clients branch on it. Renaming one is a breaking change.
- `message` is for people and may change. It never includes stack traces, SQL, internal names or the submitted value.
- Validation failures add `details`: a list of `{ "path": "email", "message": "..." }`, reporting every problem at once. The `validate` middleware does this, and puts parsed input in `req.valid`.

## Validation

- Validate `params`, `query` and `body` with Zod at the route boundary, before the service runs. Use the parsed result, not the raw input.
- Use `z.strictObject` for bodies so unknown fields are rejected instead of ignored.
- Give every string a maximum length and every array a maximum size.
- Normalize deliberately (trim, lowercase the email for lookup), and keep the original where it matters for display.
- Zod 4 has top-level formats: `z.email()`, `z.url()`, `z.uuid()`.

## Collections

- Use cursor pagination with `limit` (default 25, maximum 100) and an opaque `cursor`. Offset pagination skips and repeats rows while data changes.
- Sort by a stable key with the ID as tiebreaker, and index it.
- Allow filtering and sorting on listed fields only.

## Idempotency and concurrency

- `POST` endpoints that create something costly or send messages accept an `Idempotency-Key`, scoped to the caller. Reusing a key with a different body is a 409.
- Where two administrators may edit the same object, use a version or `ETag` with `If-Match` instead of letting the last write win silently.

## Compatibility

Adding an optional input or a response field is safe. Removing or renaming a field, tightening validation, changing a type, a default or an error code is breaking and needs a new version or a deprecation period.

## Checklist for a new endpoint

1. The contract is written down, including errors and the required permission.
2. Input is validated with strict, bounded schemas.
3. Authorization and tenant scoping are enforced on the server.
4. The response uses an explicit mapper.
5. Tests cover success, invalid input, unauthenticated, forbidden and other-tenant access.
6. The endpoint is in `src/openapi/document.js`, and `access-control.test.js` passes. It checks every documented operation for signed-out, cross-tenant and viewer access, and lists the few that are public.

## Common mistakes

- Returning 200 with an error in the body.
- Returning 403 for another tenant's object, which confirms that it exists.
- Unbounded lists.
- Accepting an owner or tenant ID in the body when it is already known from the caller's identity.
