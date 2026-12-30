# Authentication architecture

How people prove who they are to IdentityHub, and how the API recognizes them on each request. How they stay signed in and sign out is in [session and token management](session-and-token-management.md). Who the two kinds of people are, and why they are separate, is in [identity architecture](identity-architecture.md). What someone may do once signed in is authorization, described in [organization management](organization-management.md#authorization).

The endpoints are described in full by the API itself, at <http://localhost:4000/api/docs>.

## Two separate systems

|                      | Control plane                                  | Data plane                                                               |
| -------------------- | ---------------------------------------------- | ------------------------------------------------------------------------ |
| Who                  | Administrative users, who manage organizations | End users, who sign in to an organization's applications                 |
| Endpoints            | `/api/v1/auth`                                 | `/api/v1/organizations/:organizationId/applications/:applicationId/auth` |
| Account and identity | `User`, `Identity`                             | `EndUser`, `EndUserIdentity`                                             |
| Password             | `UserPasswordCredential`                       | `EndUserPasswordCredential`                                              |
| Sessions             | `Session`, `RefreshToken`                      | `EndUserSession`, `EndUserRefreshToken`                                  |
| Token audience       | `identityhub:control-plane`                    | `identityhub:end-user`                                                   |
| Middleware           | `createRequireAuthentication`, sets `req.auth` | `createRequireEndUser`, sets `req.endUser`                               |

End users can also sign in through the identity provider of their organization, which [enterprise single sign-on](sso-architecture.md) describes. This document is about passwords and tokens.

They share code that has no opinion about who is signing in: password hashing, the password policy, token signing, the rules of sessions and rate limiting. They share no tables, tokens or middleware.

The endpoints for refreshing, signing out and managing sessions are in [session and token management](session-and-token-management.md).

### Control plane

| Endpoint                  | Purpose                                          |
| ------------------------- | ------------------------------------------------ |
| `POST /api/v1/auth/login` | Exchange email and password for a session        |
| `GET /api/v1/auth/me`     | The signed-in user. The same as `GET /api/v1/me` |

**Login does not involve an organization.** A user can belong to several, or to none before creating their first. The token therefore names only the user, and access to an organization is decided from the membership on every request. Losing a membership takes effect at once, not when the token expires.

**There is no public registration.** An operator creates accounts from the command line:

```
npm run user:create -- --email ada@example.com --name "Ada Lovelace" --email-verified
npm run user:set-password -- --email ada@example.com
npm run user:suspend -- --email ada@example.com
npm run user:reactivate -- --email ada@example.com
```

The password is asked for without being shown, or read from standard input. It is never an argument, because those are visible to other processes and kept in the shell's history. All but the first and last end every session of the account. Use `--email-verified` only when you know that the address belongs to the person: it lets them accept invitations sent there.

### Data plane

| Endpoint, below the application | Purpose                                   |
| ------------------------------- | ----------------------------------------- |
| `POST /auth/register`           | Create an end user with a password        |
| `POST /auth/login`              | Exchange email and password for a session |
| `GET /auth/me`                  | The signed-in end user                    |

**The path establishes the context.** The organization and application must both exist, belong together and be active, and the application must be one that people use: machine-to-machine applications are refused. Any other combination gives 404, without saying which part was wrong. The IDs are public, so they are a claim about where someone is signing in, not a credential.

**The account belongs to the organization, the token to one application.** The same email and password work in every application of the organization, but each needs its own login. A token for one is rejected by the others.

## Password credentials

```
User ──< Identity (provider "local") ──1 UserPasswordCredential
EndUser ──< EndUserIdentity (provider "local") ──1 EndUserPasswordCredential
```

Signing in with a password is an identity like any other, with the provider `local` and the account's own ID as its subject. The password hangs off that identity:

- **Two tables with ordinary foreign keys**, not one table with an "owner type" column. PostgreSQL can then guarantee that a password belongs to an account of the right kind and, for end users, of the right organization.
- **Not a column on the account or identity.** A query for a profile cannot load a hash by accident. Only the two `*-credential.repository.js` files select one.
- **Removing the identity removes the password.** The existing endpoint for removing an end user's identity therefore works for passwords too, and so does deleting an end user.
- **At most one for each account**, because the subject is fixed by a `CHECK` and unique.
- **Only an Argon2id string is accepted**, also by a `CHECK`.

### Hashing

Argon2id through the [`argon2`](https://www.npmjs.com/package/argon2) package, which wraps the reference implementation. It uses 64 MiB of memory, 3 iterations and 1 lane, which is above OWASP's minimum of 19 MiB and 2. One hash takes roughly 100 ms on a laptop.

- **The settings are stored in each hash.** When they change in `password-hasher.js`, existing hashes keep working, and each is replaced the next time its owner signs in.
- **Hashing runs on Node's thread pool**, 4 threads by default, so it does not block other requests, and uses at most 256 MiB at a time. Allow for that when sizing a server. Rate limits bound the queue for each client, not in total.
- **No password is hashed inside a database transaction.**

### Policy

| Rule                                                    | Reason                                                |
| ------------------------------------------------------- | ----------------------------------------------------- |
| At least 15 characters (`PASSWORD_MIN_LENGTH`, 8 to 64) | NIST SP 800-63B, when the password is the only factor |
| At most 256 characters                                  | Bounds the work. Longer ones are refused, never cut   |
| At least 5 different characters                         | Refuses `aaaaaaaaaaaaaaa`                             |
| Does not contain the email address                      | The first thing an attacker would try                 |
| No control characters or broken Unicode                 | They cannot be typed reliably                         |

There are no rules about capitals, digits or symbols, and passwords do not expire. Spaces and all scripts are allowed. Passwords are not trimmed. They are converted to Unicode NFC before hashing, so that the same text typed on different keyboards matches.

The policy applies when a password is chosen, not at login, so making it stricter locks nobody out.

## Registration of end users

```mermaid
sequenceDiagram
    actor Person as End user
    participant API
    participant Redis
    participant DB as PostgreSQL

    Person->>API: POST .../auth/register (email, password, names)
    API->>API: Validate the input
    API->>Redis: Count the attempt for this address
    alt Over the limit
        API-->>Person: 429
    end
    API->>API: Check the password policy
    API->>DB: Find the active application in this organization
    alt Unknown, inactive or mismatched
        API-->>Person: 404
    end
    API->>API: Hash the password (Argon2id)
    API->>DB: Begin, lock the organization, check the application again
    API->>DB: Create EndUser, local identity, password, audit event
    alt Email already used in this organization
        DB-->>API: Unique index violation, everything is rolled back
        API-->>Person: 409 EMAIL_TAKEN
    else
        API->>DB: Commit
        API-->>Person: 201 with the profile, without a token
    end
```

- **Uniqueness is decided by the database.** Two simultaneous registrations cannot both succeed.
- **An existing email is always refused**, also when an administrator created that end user and there is no password yet. The address is not verified, so accepting would let anyone claim the account by typing its email. Such an end user cannot sign in until a later phase lets them set a password through a link sent to them.
- **No `User` or `Membership` is ever created**, and an administrative user with the same email is not involved.
- **Every active application accepts registrations.** There is no setting to close one yet.

## Login

```mermaid
sequenceDiagram
    actor Admin as Administrative user
    participant API
    participant Redis
    participant DB as PostgreSQL

    Admin->>API: POST /auth/login (email, password)
    API->>API: Validate the input
    API->>Redis: Count the attempt (address, address and email, email)
    alt Over a limit
        API-->>Admin: 429 with Retry-After
    else Redis is down
        API-->>Admin: 503
    end
    API->>DB: Find the user, status and password hash
    API->>API: Verify the password, or a decoy hash without an account
    alt Unknown, wrong password, no password, suspended or deleted
        API->>DB: Audit user.login_failed with the reason
        API-->>Admin: 401 INVALID_CREDENTIALS
    else
        API->>DB: Lock the account, create a session, audit user.login_succeeded
        API->>API: Sign an access token
        API-->>Admin: 200 with the tokens and account
    end
```

An end user's login is the same, with the application checked first and the lookup limited to its organization:

```mermaid
sequenceDiagram
    actor Person as End user
    participant API
    participant Redis
    participant DB as PostgreSQL

    Person->>API: POST .../applications/:applicationId/auth/login
    API->>API: Validate the input
    API->>Redis: Count the attempt (address, address and account, account)
    alt Over a limit, or Redis is down
        API-->>Person: 429 or 503
    end
    API->>DB: Find the active application in this organization
    alt Unknown, inactive or mismatched
        API-->>Person: 404
    end
    API->>DB: Find the end user by email in this organization only
    API->>API: Verify the password, or a decoy hash without an account
    alt Unknown, wrong password, no password or suspended
        API->>DB: Audit end_user.login_failed with the reason
        API-->>Person: 401 INVALID_CREDENTIALS
    else
        API->>DB: Lock the account, create a session, audit end_user.login_succeeded
        API->>API: Sign a token for this organization and application
        API-->>Person: 200 with the tokens and profile
    end
```

**With a second factor**, nothing is created after the password but a challenge, and the answer has `mfa` instead of tokens. This happens when the person has one, or a policy requires one. See [multi-factor authentication](mfa-architecture.md#signing-in).

The last step is shown in detail in [session and token management](session-and-token-management.md#two-separate-kinds-of-sessions).

If the organization [requires single sign-on](sso-architecture.md#requiring-single-sign-on), login and registration answer `403 SSO_REQUIRED`, whatever was typed. This is checked before the password, and again in the transaction that creates the session.

### What a failure reveals

**Login reveals nothing.** The response is identical for every reason, including a suspended account with the right password. The password is always verified, against a decoy when there is no account, so the time does not differ either. Limits count the email that was typed, whether or not it exists. Only the audit log has the reason.

**Registration does reveal that an email is taken.** This cannot be avoided while registering takes effect immediately: the outcome is visible either way. The limit of 30 an hour for each address slows down testing a list. The full solution needs email verification: always answer "check your inbox", and tell the owner by email if the account already exists.

## Access tokens

JSON Web Tokens signed with ES256 through [`jose`](https://www.npmjs.com/package/jose), with the header type `at+jwt` from RFC 9068. They are valid for 15 minutes, or until their session ends.

| Claim             | Control plane               | Data plane             |
| ----------------- | --------------------------- | ---------------------- |
| `iss`             | `ACCESS_TOKEN_ISSUER`       | The same               |
| `aud`             | `identityhub:control-plane` | `identityhub:end-user` |
| `sub`             | `User` ID                   | `EndUser` ID           |
| `principal_type`  | `user`                      | `end_user`             |
| `organization_id` |                             | Organization           |
| `application_id`  |                             | Application            |
| `sid`             | `Session` ID                | `EndUserSession` ID    |
| `iat`, `exp`      | Issued, expires             | The same               |
| `jti`             | Unique ID of the token      | The same               |

They hold no email, name or role. A signed token can be read by anyone who has it, and roles would be out of date.

**These tokens are for IdentityHub's own API.** The audience says so. Customers' servers must not accept them as proof of sign-in. For their own APIs, applications get a third kind through [OAuth 2.0](oauth2-architecture.md#access-tokens), with the audience `identityhub:application:<applicationId>`. It is signed with the same key, has its own verifier, and is refused by every endpoint described here.

### Verification

```mermaid
sequenceDiagram
    actor Client
    participant MW as Middleware
    participant Tokens as access-tokens.js
    participant Redis
    participant DB as PostgreSQL

    Client->>MW: Request with Authorization: Bearer token
    MW->>Tokens: Verify for this kind of principal
    Tokens->>Tokens: Algorithm is ES256, type is at+jwt, key ID is known
    Tokens->>Tokens: Signature, issuer, audience, expiry
    Tokens->>Tokens: principal_type and the format of all IDs
    alt Any check fails
        MW-->>Client: 401, without the reason
    end
    opt End user
        MW->>MW: Organization and application equal those in the path
    end
    MW->>Redis: Session is known to be valid or revoked
    opt Not known, or Redis is unavailable
        MW->>DB: Session belongs to the account and has not ended
    end
    opt End user
        MW->>DB: Application and organization are active
    end
    MW->>DB: Account is active and not deleted
    alt Any check fails
        MW-->>Client: 401, without the reason
    end
    MW->>MW: Set req.auth or req.endUser
    MW-->>Client: Response of the route
```

Only `access-tokens.js` accepts JWTs, and routes never verify one themselves. [ID tokens](oidc-architecture.md#id-tokens) are issued by `id-tokens.js` with another key and accepted nowhere. The algorithm is fixed in the code and not taken from the token, which rules out `none` and passing the public key off as a shared secret.

## Keeping principals and tenants apart

**An administrative token at an end-user endpoint**, or the reverse, fails on the audience, on `principal_type`, on the shape of the claims, and finally because the ID does not exist in the other table. Each is enough alone.

**An end user of one organization at another** fails because:

- The application must belong to the organization in the path.
- The email is looked up in that organization only.
- The token's organization and application must equal those in the path.
- Composite foreign keys tie the password, identity and account to one organization.

`access-control.test.js` tries an end user's token on every administrative operation in the API description, and fails if an operation becomes public without being listed there.

## Middleware

| Middleware                    | Checks                                                                                               | Sets          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- | ------------- |
| `createRequireAuthentication` | Token of an administrative user, session, active account                                             | `req.auth`    |
| `createRequireEndUser`        | Token of an end user, context equals the path, session, active account, application and organization | `req.endUser` |

Both only establish who is calling. In `api.js`, everything mounted after `createRequireAuthentication` needs an administrative user, so a new route is protected unless it is deliberately placed before it.

## Rate limits

Counted in Redis, before the password or token is checked. Successful attempts count too.

| Endpoint                                            | By address         | By address and account | By account  |
| --------------------------------------------------- | ------------------ | ---------------------- | ----------- |
| Administrative login                                | 60 in 15 minutes   | 10 in 15 minutes       | 100 an hour |
| End-user login                                      | 300 in 15 minutes  | 10 in 15 minutes       | 100 an hour |
| Second factor, administrative                       | 120 in 15 minutes  | 10 in 15 minutes       | 100 an hour |
| Second factor, end user                             | 600 in 15 minutes  | 10 in 15 minutes       | 100 an hour |
| End-user registration                               | 30 an hour         |                        |             |
| Administrative refresh                              | 1000 in 15 minutes |                        |             |
| End-user refresh                                    | 3000 in 15 minutes |                        |             |
| OAuth authorization                                 | 3000 in 15 minutes |                        |             |
| OAuth token, revocation and introspection, together | 3000 in 15 minutes |                        |             |
| Starting single sign-on                             | 1000 in 15 minutes |                        |             |
| Coming back from an identity provider               | 1000 in 15 minutes |                        |             |

- **For a second factor the challenge is counted**, not the account. The account has [limits of its own](mfa-architecture.md#limits-and-security) in PostgreSQL.
- **There is no lockout.** Limits end by themselves. The strictest one applies to an account from one address, so an attacker elsewhere does not affect the owner.
- **The limit by account can be abused** by someone who sends 100 attempts an hour for a known email, which would block its owner too. It is the price of stopping an attack from many addresses, and the reason it is set so high.
- **An IPv6 address counts as its /64 network**, because one customer controls all of it.
- **An end user's account is counted across applications**, so switching between them gives no extra attempts.
- **The sign-in page for OAuth shares the limits of end-user login**, with one count for both.
- **If Redis is down, login, registration and everything about a second factor answer 503.** The other limits, including refresh, let requests through, but here an outage would allow unlimited guessing. People who are signed in can continue.
- **Emails and addresses are stored as digests.**

**Behind a proxy, set `TRUST_PROXY_HOPS`.** At the default of 0 behind a proxy, all clients share the proxy's address and its limits. Set too high, clients can invent an address for every request.

**A customer whose server calls these endpoints** for its users shares one address among them, and so the limits by address. The addresses in the audit log are then the server's as well.

## Audit events

| Event                                             | Actor    | Details                                                           |
| ------------------------------------------------- | -------- | ----------------------------------------------------------------- |
| `user.login_succeeded`                            | The user | The second factor, if one was used                                |
| `user.login_failed`                               | None     | Reason                                                            |
| `user.created`                                    | None     | Made from the command line                                        |
| `user.password_set`, `user.suspended`             | None     | The same, and sessions ended                                      |
| `user.reactivated`                                | None     | Made from the command line                                        |
| `end_user.registered`, `end_user.login_succeeded` | None     | Application                                                       |
| `end_user.login_failed`                           | None     | Application and reason                                            |
| `sso.login_started`, `sso.login_failed`           | None     | See [enterprise single sign-on](sso-architecture.md#audit-events) |

Those of the second factor are in [multi-factor authentication](mfa-architecture.md#audit-events).

The reasons are `UNKNOWN_ACCOUNT`, `NO_PASSWORD`, `WRONG_PASSWORD` and `ACCOUNT_INACTIVE`. The last means that the password was right.

- The actor is a foreign key to `User`, so it stays empty for an end user. The resource is the end user.
- Events of administrative users belong to no organization. Events of end users belong to theirs.
- Events of sessions and tokens are in [session and token management](session-and-token-management.md#audit-events).
- The email that was typed is never recorded. It is personal data, and people sometimes type their password into that field.
- Requests stopped by a rate limit, or for an unknown application, are in the request log only. Recording them would let anyone fill a table that cannot be cleaned.

## Configuration

The lifetimes of sessions are in [session and token management](session-and-token-management.md#expiry).

| Variable                              | Required | Default | Purpose                                                              |
| ------------------------------------- | -------- | ------- | -------------------------------------------------------------------- |
| `ACCESS_TOKEN_PRIVATE_KEY`            | Yes      |         | **Secret.** Signs tokens. P-256, PKCS #8, base64                     |
| `ACCESS_TOKEN_ISSUER`                 | Yes      |         | Origin of this API. `https` in production                            |
| `ACCESS_TOKEN_ADDITIONAL_PUBLIC_KEYS` | No       | None    | Public keys that are also accepted, for rotation                     |
| `ACCESS_TOKEN_TTL_SECONDS`            | No       | `900`   | Lifetime, from 60 to 3600                                            |
| `ID_TOKEN_…`                          |          |         | See [OpenID Connect](oidc-architecture.md#signing-keys-and-rotation) |
| `SECRET_ENCRYPTION_…`, `MFA_…`        |          |         | See [multi-factor authentication](mfa-architecture.md#configuration) |
| `PASSWORD_MIN_LENGTH`                 | No       | `15`    | From 8 to 64                                                         |
| `TRUST_PROXY_HOPS`                    | No       | `0`     | Number of proxies in front of the API                                |

`npm run setup:env` generates keys for local development, and `npm run keys:generate` prints new pairs, for access tokens and for [ID tokens](oidc-architecture.md#signing-keys-and-rotation). Use a different key in each environment, and keep the production key in a secret manager. Whoever has it can sign in as anyone.

### Replacing the key

Tokens name their key, so a planned change signs nobody out:

1. Generate a pair. Add its **public** key to `ACCESS_TOKEN_ADDITIONAL_PUBLIC_KEYS`, and deploy everywhere. **Wait at least 5 minutes**, because APIs of customers may keep the published keys that long.
2. Set the new private key, put the **old** public key in the additional list instead, and deploy.
3. After the lifetime of a token has passed, remove the old public key.

**If the key has leaked**, replace it immediately and add nothing to the list. All tokens stop working, and everyone refreshes or signs in again. Changes of keys are [recorded in the audit log](oidc-architecture.md#signing-keys-and-rotation).

## Current limitations

- **Someone invited to an organization who has no account cannot create one.** An operator has to.
- **A forgotten password can be replaced only for administrative users**, by an operator.
- **New passwords are not compared with lists of breached ones.** NIST and OWASP recommend it. It needs a data source to be chosen.
- **Browsers on customers' domains cannot call the end-user endpoints**, because CORS allows only the origins in `CORS_ORIGINS`. Applications in the browser use the [authorization code flow](oauth2-architecture.md#authorization-code-flow).
- **The audit log grows with failed logins**, within the rate limits. It has [no retention policy](audit-logging-architecture.md#limitations) yet.

Those of sessions are in [session and token management](session-and-token-management.md#known-limitations).

Email verification, password reset, social login and [passkeys](mfa-architecture.md#passkeys-and-security-keys) come in later phases.
