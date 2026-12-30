---
name: iam-security
description: Security requirements for identity, credentials, sessions, tokens, secrets, authorization, multi-tenancy, rate limiting and audit logging. Use when designing, writing or reviewing any code that authenticates someone, decides what they may do, or handles sensitive data.
---

# IAM security

IdentityHub is the system other applications trust. A flaw here compromises every one of them. When a requirement is ambiguous, choose the safer reading and say so.

## Authoritative sources

Check the current text for details instead of relying on memory. If this file and a current standard disagree, follow the standard and update this file.

| Topic                          | Source                                                       |
| ------------------------------ | ------------------------------------------------------------ |
| Authentication, authenticators | NIST SP 800-63B-4                                            |
| Application requirements       | OWASP ASVS 5.0 (target Level 2, Level 3 for keys and tokens) |
| Implementation guidance        | OWASP Cheat Sheet Series                                     |
| Password hashing               | RFC 9106 (Argon2)                                            |
| One-time codes                 | RFC 4226 (HOTP), RFC 6238 (TOTP)                             |
| Passkeys                       | W3C Web Authentication                                       |
| JWT                            | RFC 7519, RFC 8725 (best current practices)                  |
| OAuth and OIDC                 | See `oauth-oidc-engineering`                                 |

## Never build

Do not write cryptographic primitives, password hashing, JWT signing, or WebAuthn/SAML verification by hand. Use `node:crypto` or an established, maintained library. Protocol logic around them is ours, and needs tests.

## Passwords

- Hash with Argon2id. OWASP's minimum is 19 MiB memory, 2 iterations, parallelism 1. Tune upward on production-like hardware. Store the full encoded string so parameters can change, and rehash on successful sign-in.
- NIST: at least 15 characters when the password is the only factor, at least 8 when it is part of multi-factor authentication. Accept at least 64. Allow spaces and Unicode.
- No composition rules and no scheduled expiry. Check new passwords against a list of breached and common values. Force a change only on evidence of compromise.
- Set an upper length bound so hashing cannot be used for denial of service. Never truncate silently.

## Account enumeration

- Sign-in, sign-up, recovery and invitation flows give the same response, status and approximate timing whether or not the account exists.
- When the user is not found, verify against a fixed dummy hash so timing matches.

## Tokens and secrets

- Generate with `crypto.randomBytes(32)` or more. Never use `Math.random()`, timestamps or UUIDs as secrets.
- Store only a hash of session tokens, refresh tokens, API keys, reset links and client secrets. SHA-256 is right for high-entropy random values. Slow hashes are for human-chosen ones.
- Give keys a recognizable prefix so leaks can be scanned for, and display only the prefix and last characters after creation.
- Compare secrets with `crypto.timingSafeEqual` on equal-length buffers, for example by comparing digests.
- One-time tokens are single use, short-lived, bound to their purpose and user, and consumed atomically. Issuing a new one invalidates older ones.
- Secrets that must be recovered (TOTP seeds, upstream client secrets, signing keys) use authenticated encryption such as AES-256-GCM, a unique nonce per encryption, a stored key version, and a key kept outside the database.

## Sessions

Read `docs/session-and-token-management.md` before changing them.

- The dashboard's refresh token is in a `__Host-` cookie with `HttpOnly`, `Secure`, `Path=/` and `SameSite=Strict`. The access token stays in memory.
- Start, refresh and end sessions only through `sessionService`, or the repositories' `revoke…` methods with a reason. Never update session tables directly: the cache would not be told.
- A refresh token works once. Reuse ends the session. Do not add a grace period.
- Redis may say that a session is valid for at most 30 seconds. Without an answer, ask PostgreSQL.
- End-user sessions have a type: direct, browser or OAuth. Each has its own service instance. Never look one up without its type, or a client could turn limited access into full access.
- Create a new session ID on sign-in and on any privilege increase, to prevent fixation.
- Enforce idle and absolute lifetimes on the server. Signing out revokes the session, which stays on record.
- A password change, MFA reset or account disablement revokes other sessions and refresh tokens.
- Sensitive actions (changing email, password or MFA, creating keys) require recent authentication.
- Cookie-authenticated state changes need CSRF defense: `SameSite` plus an `Origin` check or token. CORS is not CSRF protection.

## Multi-factor authentication

- Prefer WebAuthn. Verify challenge, origin, RP ID, user presence or verification, and signature. Challenges are single use.
- For TOTP, allow at most one step of drift, reject a code already used, and rate limit attempts.
- Recovery codes are random, hashed and single use. MFA reset is an account takeover path: treat it as strictly as sign-in.
- A half-authenticated state (password accepted, MFA pending) is not a session and grants nothing else.

## Two kinds of people

Read `docs/identity-architecture.md` before touching accounts or sessions.

- `User` manages organizations through a `Membership`. `EndUser` signs in to one organization's applications. Never link, look up or merge one from the other, and never by email.
- Administrators are `req.auth`, end users are `req.endUser`, each set by its own middleware. JWTs are handled only in `modules/authentication/access-tokens.js`.
- Their passwords, sessions and refresh tokens are in separate tables. A token of one kind must never be accepted for the other.
- Code that creates an end-user session or authorization code must lock the end user and check that they are active, in the same transaction.

## Authorization

- Deny by default. A route with no declared rule is a defect: use `requirePermission` for members and `requireApplicationPermission` for end users. Read `docs/authorization-architecture.md` before changing either.
- Ask for a permission, never for a role name. Only `decide` in `modules/authorization/access.js` compares them.
- Policies come after the permission and can only narrow it. Read `docs/abac-architecture.md` first. An error, an unknown value or an invalid policy refuses. Attributes come from the database, never from the request, and conditions are never run as code.
- Members have a `Role`, end users an `ApplicationRole`. Never mix them, and never look one up by its ID alone.
- Check on every request, on the server, against the specific object: may _this_ subject do _this_ action on _this_ resource in _this_ tenant?
- Return 404 for objects in another tenant, so existence is not disclosed.
- Nobody may grant a permission they do not hold, or change a role or member that holds one: `requireCoverage`. Protect the last owner of an organization from removal.
- Never put roles or permissions in a token, or read them from one. Load them from the database for each request.

## OAuth clients

Read `docs/oauth2-architecture.md` before changing `modules/oauth`.

- A client acts for an end user. It is not a principal, and its tokens never work on IdentityHub's own API.
- Scopes limit a client and never give an end user access. Recompute them with `findGrantableScopes` whenever a token is issued.
- Codes are issued only by `issueCode`, inside a transaction that holds `lockOwner`.

## Abuse resistance

- Limits on anything that takes a credential set `refuseOnFailure`, so that losing Redis does not allow unlimited guessing. See `credential-limits.js`.
- Rate limit sign-in, recovery, MFA, token and invitation endpoints by account and by source address. One dimension alone is easy to evade.
- Prefer increasing delays to hard lockout, which lets an attacker lock people out.
- `req.ip` is right only when `TRUST_PROXY_HOPS` matches the deployment. Otherwise `X-Forwarded-For` can be forged.
- Server-side fetches of customer-supplied URLs (webhooks, metadata, logos) need SSRF protection: `https` only, private and link-local addresses blocked after DNS resolution and on every redirect, with timeouts and size limits. Use `infrastructure/outbound-fetch.js`, which does this.

## Logging and audit

- Never log passwords, tokens, cookies, authorization codes, secrets, OTPs or full request bodies, including inside error objects.
- Record audit events for authentication, credential, permission, membership, key and configuration changes: actor, action, target, tenant, time, source and result. Include failures.
- Audit records are append-only through the application, and access to them is tenant-scoped.

## Testing expectations

Each control has a test proving the attack fails: expired, reused, tampered, wrong tenant, wrong user, missing permission, concurrent use. A test of the successful path alone does not cover a security control.

## Common mistakes

- `regex.test(value)` on an absent header. `undefined` becomes the string `"undefined"` and may match. Check the type first.
- Checking that a user is signed in, but not that the object belongs to them.
- Check-then-act on one-time tokens, which allows two concurrent uses.
- Accepting `role`, `tenantId` or `emailVerified` from a request body.
- Trusting an unverified email from an upstream provider to link accounts.
- Returning different errors for "no such user" and "wrong password".
- Leaving old sessions active after a password reset.
