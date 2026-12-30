# Session and token management

What happens after someone has signed in: how their session is stored, kept alive, checked and ended. How they prove who they are is in [authentication architecture](authentication-architecture.md). Why there are two kinds of accounts is in [identity architecture](identity-architecture.md).

The endpoints are described in full by the API itself, at <http://localhost:4000/api/docs>.

## Overview

Signing in creates a **session**, a row in PostgreSQL, and returns two tokens that belong to it:

|              | Access token                      | Refresh token                              |
| ------------ | --------------------------------- | ------------------------------------------ |
| Purpose      | Sent with every request           | Exchanged for a new pair                   |
| Form         | Signed JWT that names its session | Random text without meaning                |
| Lifetime     | 15 minutes                        | Until used, or until the session goes idle |
| Uses         | Any number                        | **One**                                    |
| Stored by us | No                                | Only its SHA-256 hash                      |

**A token is only as good as its session.** Both are refused as soon as the session ends, whatever their own expiry says.

## Two separate kinds of sessions

|                  | Control plane                   | Data plane                                                               |
| ---------------- | ------------------------------- | ------------------------------------------------------------------------ |
| Who              | Administrative users            | End users                                                                |
| Tables           | `sessions`, `refresh_tokens`    | `end_user_sessions`, `end_user_refresh_tokens`                           |
| Belongs to       | A `User`                        | An `EndUser`, in one `Application` of one `Organization`                 |
| Endpoints, below | `/api/v1/auth`                  | `/api/v1/organizations/:organizationId/applications/:applicationId/auth` |
| Refresh token    | Cookie by default, `ihub_urt_…` | Response body, `ihub_eurt_…`                                             |
| Default lifetime | 1 hour idle, 12 hours at most   | 7 days idle, 30 days at most                                             |

The rules are the same, so the code is shared, but the data is not. `createSessionService` is built once for each kind. `session-domains.js` holds what differs: the tables, the columns that identify the owner, the audit events and the token claims. An instance can reach only its own tables, so a token of the other kind is simply unknown to it. There is no table or column that could refer to either kind.

| Endpoint                      | Purpose                                                         |
| ----------------------------- | --------------------------------------------------------------- |
| `POST /refresh`               | Exchange a refresh token for a new pair                         |
| `POST /logout`                | End the current session                                         |
| `GET /sessions`               | List the caller's own sessions, optionally by `status`          |
| `DELETE /sessions/:sessionId` | End one of the caller's own sessions                            |
| `POST /sessions/revoke-all`   | End all of the caller's own sessions, including the current one |

There is no endpoint for other people's sessions. The owner always comes from the verified token and is part of every query, so the ID of someone else's session gives 404, like one that does not exist.

### Control plane

An administrative session belongs to the person, not to an organization, because one sign-in gives access to all of theirs. Losing a membership does not end it. Access to that organization ends anyway, on the next request, because memberships are checked every time.

```mermaid
sequenceDiagram
    actor Admin as Administrative user
    participant API
    participant DB as PostgreSQL

    Admin->>API: POST /auth/login
    API->>API: Check limits and password
    API->>DB: Begin
    API->>DB: Lock the user, who must be active
    API->>DB: Insert the session and the hash of a refresh token
    API->>DB: Check that the verified password is still the current one
    alt Suspended, or password changed in the meantime
        API->>DB: Roll back
        API-->>Admin: 401 INVALID_CREDENTIALS
    else
        API->>DB: Audit user.session_created and user.login_succeeded
        API->>API: Sign an access token with the session ID
        API->>DB: Commit
        API-->>Admin: 200 with the access token, and the refresh token as a cookie
    end
```

### Data plane

An end-user session is for one application. The same person signing in to a second application gets a second session. Listing sessions and ending all of them cover only the application in the path, so one application cannot see or affect another. Suspending or deleting the end user covers all applications.

```mermaid
sequenceDiagram
    actor Person as End user
    participant API
    participant DB as PostgreSQL

    Person->>API: POST .../applications/:applicationId/auth/login
    API->>DB: Find the active application in this organization
    API->>API: Check limits and password
    API->>DB: Begin
    API->>DB: Lock the organization, then the end user. Both must be active
    API->>DB: Check that the application is still active
    API->>DB: Insert the session and the hash of a refresh token
    API->>DB: Check that the verified password is still the current one
    alt Anything was deactivated or changed in the meantime
        API->>DB: Roll back
        API-->>Person: 401 INVALID_CREDENTIALS
    else
        API->>DB: Audit end_user.session_created and end_user.login_succeeded
        API->>API: Sign an access token with session, organization and application
        API->>DB: Commit
        API-->>Person: 200 with both tokens
    end
```

With a [second factor](mfa-architecture.md#challenges), the session begins only after it was checked. Until then there is a challenge, which is not a session.

Registering creates no session. The person signs in afterwards.

### Types of end-user sessions

| Type      | Made by                                                                                                                             | Kept through                 | Ends at the latest |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------ |
| `DIRECT`  | `POST …/auth/login`                                                                                                                 | Refresh token, `ihub_eurt_…` | 30 days            |
| `OAUTH`   | [Exchanging a code](oauth2-architecture.md#token-endpoint)                                                                          | Refresh token, `ihub_oart_…` | 30 days            |
| `BROWSER` | Signing in on [IdentityHub's page](oauth2-architecture.md#signing-in), with a password or [through a provider](sso-architecture.md) | Cookie, without refresh      | 12 hours           |

Each session also records when the end user proved who they are and how, as `authenticated_at` and `authentication_methods`, and with `mfa_verified_at` when a [second factor](mfa-architecture.md) was last checked. Administrative sessions have the same columns. A client's session copies both from the sign-in on the page, and refreshing does not change them. After [single sign-on](sso-architecture.md#sessions) they say what the provider said, and `sso_connection_id` names the connection. [ID tokens](oidc-architecture.md#authentication-time-and-max_age) report them.

Each type has its own instance of the session service, which finds only its own. So a client's refresh token does not work at `…/auth/refresh`, a direct one does not work at `/oauth/token`, and the cookie works at neither. The list of sessions shows all three with their `type`, and ending all of them covers all three.

### Status

A session is **active**, **expired** or **revoked**. The status is computed from its dates and never stored, so it cannot disagree with them. Ended sessions are kept, with the time and reason, to explain past activity and to recognize their tokens if someone tries them.

## Refresh tokens

- **32 random bytes** from the operating system, after a prefix that lets secret scanners find leaked tokens.
- **Only the SHA-256 hash is stored.** The slow hashing used for passwords protects guessable input. It would add nothing for 256 random bits.
- **Every sign-in starts a family.** Each refresh adds a token that points to the one it replaced. A session has exactly one family.
- **At most one token of a family is usable** at any time.
- **A token expires together with the idle limit of its session.**

### Rotation

```mermaid
sequenceDiagram
    actor Client
    participant API
    participant DB as PostgreSQL

    Client->>API: POST /auth/refresh (token 1)
    API->>DB: Find the hash of token 1, in this context only
    alt Unknown
        API-->>Client: 401 INVALID_REFRESH_TOKEN
    end
    API->>DB: Begin
    API->>DB: Lock the owner, then the session. Read token 1 again
    API->>API: Session and token not revoked or expired, token unused, owner active
    API->>DB: Mark token 1 as used, only if it still was not
    API->>DB: Insert the hash of token 2, extend the idle limit
    API->>DB: Audit refresh_token_rotated
    API->>API: Sign a new access token
    API->>DB: Commit
    API-->>Client: 200 with a new access token and token 2
```

**A token cannot be used twice, also not at the same moment.** Three things prevent it, and each is enough alone:

1. Requests for one session wait for each other at the row lock.
2. A token is marked as used by an update that applies only to an unused one. If it changes no row, everything is rolled back.
3. A unique constraint allows a token one successor.

The access token is signed before the commit. If signing fails, the old refresh token is still usable.

### Reuse

A token that was already used means that two parties have had it. One may be a thief, and nothing in the request tells which. So both lose access:

```mermaid
sequenceDiagram
    actor Thief
    actor Owner
    participant API
    participant DB as PostgreSQL
    participant Redis

    Note over Thief,Owner: Both have token 1
    Thief->>API: Refresh with token 1
    API-->>Thief: Access token and token 2
    Owner->>API: Refresh with token 1
    API->>DB: Token 1 is already used
    API->>DB: Revoke the family and the session (TOKEN_REUSE)
    API->>DB: Audit refresh_token_reused, token_family_revoked, session_revoked
    API->>Redis: Mark the session as revoked
    API-->>Owner: 401 INVALID_REFRESH_TOKEN
    Thief->>API: Request with the access token, or refresh with token 2
    API-->>Thief: 401
    Owner->>API: Signs in again, in a new session
```

It works the same if the owner refreshes first and the thief second. Other sessions of the owner continue.

**There is no grace period.** Some systems accept a used token again for a few seconds, to forgive clients that send two refreshes at once. A thief who is quick would benefit equally, so that is left out. The consequences for clients:

- **Send one refresh at a time.** Several requests that get a 401 together must share one refresh. Browser tabs share the cookie, so the dashboard must coordinate them, for example with `navigator.locks`.
- **Do not repeat a refresh automatically.** If the answer is lost on the way, the token has been used, and trying again ends the session. The person signs in again.

### What a refusal reveals

Nothing. Unknown, expired, used and revoked tokens all get the same 401. The reason is in the audit log only. Attempts with unknown tokens are in the request log only, because they belong to nobody and anyone could fill the audit log with them.

## Ending sessions

```mermaid
sequenceDiagram
    actor Caller
    participant API
    participant DB as PostgreSQL
    participant Redis

    Caller->>API: Sign out, end a session, suspend an account, ...
    API->>DB: Begin
    API->>DB: Set revokedAt and the reason on the active sessions
    API->>DB: Set revokedAt on their refresh tokens
    API->>DB: Audit event
    API->>DB: Commit
    API->>Redis: Mark each session as revoked
    API-->>Caller: Done
    Caller->>API: Any request with an old access token
    API->>Redis: Look up the session
    API-->>Caller: 401
```

| What happens                                          | Sessions that end                                                                                                            | Recorded reason            |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Signing out                                           | The current one                                                                                                              | `SIGNED_OUT`               |
| Ending one or all of one's own                        | Those                                                                                                                        | `REVOKED_BY_OWNER`         |
| Reuse of a refresh token                              | The one it belongs to                                                                                                        | `TOKEN_REUSE`              |
| `npm run user:suspend`                                | All of the administrative user                                                                                               | `ACCOUNT_SUSPENDED`        |
| `npm run user:set-password`                           | All of the administrative user                                                                                               | `PASSWORD_CHANGED`         |
| Suspending an end user                                | All, in every application                                                                                                    | `ACCOUNT_SUSPENDED`        |
| Deleting an end user                                  | All, in every application                                                                                                    | `ACCOUNT_DELETED`          |
| Removing an identity of an end user                   | All, in every application                                                                                                    | `IDENTITY_REMOVED`         |
| Deactivating an organization                          | All of its end users                                                                                                         | `ORGANIZATION_DEACTIVATED` |
| Disabling an application                              | All of its end users                                                                                                         | `APPLICATION_DISABLED`     |
| Revoking a consent                                    | All of that client for that end user                                                                                         | `CONSENT_REVOKED`          |
| `POST /oauth/revoke`                                  | The one the token belongs to                                                                                                 | `REVOKED_BY_CLIENT`        |
| Reuse of an authorization code                        | The one it was exchanged for                                                                                                 | `CODE_REUSED`              |
| Disabling an SSO connection                           | All that began through it                                                                                                    | `SSO_CONNECTION_DISABLED`  |
| Requiring single sign-on                              | All of the organization that began with a password                                                                           | `SSO_REQUIRED`             |
| Setting up, replacing or removing one's second factor | All of the person's others                                                                                                   | `MFA_CHANGED`              |
| Resetting the second factor of someone                | All of that account                                                                                                          | `MFA_CHANGED`              |
| Requiring a second factor                             | Those in its scope without one, at once or [when they refresh](mfa-architecture.md#what-happens-to-people-who-are-signed-in) | `MFA_REQUIRED`             |
| Suspending or removing a member                       | None, but access to the organization ends immediately                                                                        |                            |

- **Ending something twice is harmless**, and keeps the first time and reason.
- **Reactivating never restores a session.** The person signs in again.
- **A refresh in progress cannot escape.** It holds a lock on the owner and session, so a revocation waits for it and then also covers the token it added.
- **Enabling an application again restores nothing.** Unused authorization codes were deleted together with its sessions.
- **`MEMBERSHIP_SUSPENDED`** and the columns `Session.organizationId` and `applicationId` are for sessions that are limited to one organization. Signing in does not create any.

## Access tokens and sessions

An access token has the session ID as `sid`, and its own ID as `jti`. For every request the middleware checks, in this order:

1. The signature and claims, for this kind of account.
2. That the session exists, belongs to the account in the token and has not ended. For end users, also to the organization and application.
3. That the account, and for end users the application and organization, are active.

Step 3 always asks PostgreSQL. Step 2 may be answered by Redis.

An access token never outlives its session: near the end of a session, its lifetime is shortened.

### Redis

**PostgreSQL decides. Redis only remembers a recent answer**, for at most 30 seconds, and never longer than the session has left.

| Entry   | Written                                | Kept                                  |
| ------- | -------------------------------------- | ------------------------------------- |
| Valid   | After PostgreSQL confirmed the session | 30 seconds at most                    |
| Revoked | After a revocation has been committed  | 2 hours, longer than any access token |

Revoking **writes a marker** and does not just delete the entry. Otherwise a request that read the session shortly before could store "valid" shortly after. It cannot replace a marker, because it only writes when there is no entry.

The store publishes revocations for every transaction by itself, so a service cannot forget to.

| When Redis is unavailable | Effect                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| Checking a session        | PostgreSQL is asked. Slower, equally strict. A command that hangs is given up after 250 ms      |
| Ending a session          | It ends in PostgreSQL. **An entry that says "valid" may be believed for up to 30 more seconds** |
| Refreshing                | Unaffected. It never uses the cache                                                             |
| Signing in                | Refused with 503, because guessing could not be limited                                         |

If PostgreSQL is unavailable, every request fails. A session that cannot be checked is never treated as valid.

**The trade-off:** the cache saves one of the queries of each request. The price is the 30 seconds above, which need two things at once: a revocation, and Redis failing to store it while still answering reads afterwards. The same applies if the API stops in the instant between the commit and the marker.

## How clients hold the refresh token

### Dashboard in the browser

`POST /auth/login` sets the refresh token as a cookie, and the response body does not contain it:

```
__Host-identityhub_refresh=…; Path=/; HttpOnly; Secure; SameSite=Strict
```

- **`HttpOnly`**: scripts cannot read it, so an injected script cannot take it away.
- **`SameSite=Strict`**: other sites cannot cause it to be sent. The dashboard and API must be on the same site, such as `app.example.com` and `api.example.com`.
- **`__Host-`**: browsers accept it only with `Secure`, `Path=/` and no `Domain`. Another subdomain therefore cannot plant its own.
- **Without `https`**, which is allowed only outside production, the cookie is called `identityhub_refresh` and is not `Secure`.

**Cross-site request forgery.** Only `POST /auth/refresh` reads the cookie, and it requires an `Origin` that is listed in `CORS_ORIGINS`. All other endpoints need the access token in a header, which browsers never add by themselves.

**The access token** is in the response body. Keep it in memory only. **Never put either token in `localStorage` or `sessionStorage`.** After a reload, refreshing gives a new one.

A refresh answers the way it was asked: a cookie is replaced by a cookie. A script can therefore not use the cookie to get a refresh token it can read.

### Other clients of the control plane

Tools that can keep a secret sign in with `"tokenTransport": "body"`, and send `{ "refreshToken": "…" }`. Browsers must not use this.

### End users

Always the response body. The callers are customers' servers and native apps. A cookie from IdentityHub would be a third-party cookie on a customer's site, which browsers block. Keep the token in the server-side session, or in the secure storage of the device. A single-page application without a server has no safe place for it, and should use the [authorization code flow](oauth2-architecture.md#authorization-code-flow).

## Devices

A session records the address and `User-Agent` of the sign-in. The list shows the browser, operating system and kind of device, described by [`bowser`](https://www.npmjs.com/package/bowser), and which session is the current one.

**This is a description, not an identification.** Anyone can send any `User-Agent`, and many devices send the same. No decision depends on it. The IP address is kept for investigations and is not in the list.

`lastActivityAt` is updated at most every 5 minutes, to avoid a write on every request.

## Expiry

| Limit        | Meaning                                | Administrators | End users |
| ------------ | -------------------------------------- | -------------- | --------- |
| Idle         | Ends unless refreshed within this time | 1 hour         | 7 days    |
| Absolute     | Ends in any case                       | 12 hours       | 30 days   |
| Access token |                                        | 15 minutes     | The same  |

**Only refreshing extends the idle limit**, not every request. Clients refresh when their access token expires, so someone active never reaches it. Administrators get short limits because their access is powerful, and end users long ones because signing in to a shop every day is a nuisance.

| Variable                            | Default   | Purpose                                            |
| ----------------------------------- | --------- | -------------------------------------------------- |
| `SESSION_IDLE_SECONDS`              | `3600`    | Administrators, idle                               |
| `SESSION_ABSOLUTE_SECONDS`          | `43200`   | Administrators, absolute                           |
| `END_USER_SESSION_IDLE_SECONDS`     | `604800`  | End users, idle                                    |
| `END_USER_SESSION_ABSOLUTE_SECONDS` | `2592000` | End users, absolute                                |
| `BROWSER_SESSION_SECONDS`           | `43200`   | Sign-in on the page for OAuth. Not extended by use |

The API refuses to start if an idle limit is above the absolute one, or below twice `ACCESS_TOKEN_TTL_SECONDS`. A new absolute limit applies to new sessions only.

## Audit events

Written in the same transaction as the change. Names start with `user.` or `end_user.`, and the resource is the session.

| Event                   | When                                                | Details, besides the owner  |
| ----------------------- | --------------------------------------------------- | --------------------------- |
| `session_created`       | Signing in                                          |                             |
| `refresh_token_rotated` | A refresh                                           | Family                      |
| `refresh_token_reused`  | A used token was presented                          | Family                      |
| `token_family_revoked`  | As a result                                         | Family and number of tokens |
| `session_revoked`       | One session ended                                   | Reason                      |
| `all_sessions_revoked`  | Someone ended all their own                         | Number of sessions          |
| `refresh_rejected`      | A known token was refused                           | Reason                      |
| `session_expired`       | The first refresh after a limit, once for a session |                             |

- **Suspending, deleting, changing a password and so on** are recorded as those events, with the number of sessions they ended, and not once for each session.
- **A session that expires unnoticed has no event.** Its dates say when it ended.
- **The actor is empty** for end users, because it can only be an administrative user, and for refused refreshes, because the sender may not be the owner.
- **Tokens and their hashes are never recorded**, here or in the logs.

## Security considerations

| Attack                                       | Defense                                                                       |
| -------------------------------------------- | ----------------------------------------------------------------------------- |
| Stealing the database                        | It holds only hashes of tokens                                                |
| Stealing a refresh token                     | It works once. The second use ends the session                                |
| Stealing an access token                     | It works for 15 minutes at most, and ending the session ends it immediately   |
| Using a token elsewhere                      | Looked up by kind, organization and application. Elsewhere it is unknown      |
| Managing the sessions of others              | The owner comes from the token and is part of every query                     |
| Signing in while being suspended             | The account is locked and checked in the transaction that creates the session |
| Signing in with a password as it is replaced | The verified password must still be the current one in that transaction       |
| Doing harm in a session left open            | Sensitive requests need a [recent proof](mfa-architecture.md#step-up)         |
| Forged requests from another site            | `SameSite=Strict`, and an `Origin` check                                      |

**Refresh is limited by address**: 1000 in 15 minutes for administrators and 3000 for end users, and for [clients](oauth2-architecture.md#security), whose requests may all come from one customer's server. The limit is against load, not guessing, so it lets requests through while Redis is down.

## Known limitations

- **A thief who is never noticed stays signed in** until the absolute limit, if the owner does not refresh again. Binding tokens to a key of the client (DPoP) would prevent it.
- **An answer lost on the way ends the session at the next refresh**, as [described above](#reuse).
- **Ended sessions and used tokens are never deleted.** A purge job with an agreed retention period is needed before launch. It must delete whole families, and only after the absolute limit.
- **Every refresh adds an audit event**, about four an hour for someone active. The audit log has no retention policy yet.
- **Administrators cannot see or end the sessions of an end user individually**, only by suspending the end user. Members' sessions are not shown to an organization, because they belong to the person.
- **An operator suspends administrative users from the command line.** There is no endpoint for it.
