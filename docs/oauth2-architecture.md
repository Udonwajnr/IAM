# OAuth 2.0 architecture

How applications let IdentityHub sign in their end users, and how they get tokens for calling their own API. How end users prove who they are is in [authentication architecture](authentication-architecture.md), and how sessions and refresh tokens work is in [session and token management](session-and-token-management.md). How applications learn who signed in is in [OpenID Connect architecture](oidc-architecture.md).

The endpoints and their parameters are described in full by the API itself, at <http://localhost:4000/api/docs>.

## Overview

An application sends the browser to IdentityHub. The end user signs in and gives consent there, and the application receives a code, which it exchanges for tokens. It never sees the password.

This is the **authorization code grant with PKCE**, following these specifications:

| Specification      | Used for                                                              |
| ------------------ | --------------------------------------------------------------------- |
| RFC 6749, RFC 6750 | The framework, errors, bearer tokens                                  |
| RFC 7636           | PKCE                                                                  |
| RFC 9700           | Current security practice, which overrides RFC 6749 where they differ |
| RFC 7009, RFC 7662 | Revocation, introspection                                             |
| RFC 7517, RFC 9068 | Public keys, JWT access tokens                                        |
| RFC 8252           | Native applications                                                   |
| RFC 9207           | `iss` in authorization responses                                      |

Four rules explain most of the design:

1. **Only end users take part.** An administrative user cannot sign in here, and a client receives nothing that works in IdentityHub's own API.
2. **Nothing goes to an address that is not registered**, not even an error.
3. **A code and a refresh token work once.** Using one again ends the authorization it belongs to.
4. **Scopes only limit.** A scope never gives an end user access that they do not have.

## What the authorization server is responsible for

| Party                    | Here                                                | Responsible for                                                     |
| ------------------------ | --------------------------------------------------- | ------------------------------------------------------------------- |
| Resource owner           | An `EndUser`                                        | Signing in, and deciding                                            |
| Client                   | An `Application`                                    | Keeping its secret and tokens, checking `state` and `iss`           |
| **Authorization server** | IdentityHub: `/oauth`, and the page at `/authorize` | Identifying client and person, consent, issuing and revoking tokens |
| Resource server          | The customer's own API                              | Verifying tokens, checking scopes and its own rules                 |

The protocol is in [modules/oauth](../apps/api/src/modules/oauth):

| File                                        | Contains                                                   |
| ------------------------------------------- | ---------------------------------------------------------- |
| `oauth.routes.js`                           | HTTP: forms, cookies, CORS, limits                         |
| `authorization-request.js`                  | Validation of authorization requests                       |
| `authorization.service.js`                  | Sign-in, consent, issuing codes                            |
| `token.service.js`                          | Exchange, refresh, revocation, introspection               |
| `client-authentication.js`                  | Who is calling the token endpoint                          |
| `client-tokens.js`                          | What the tokens of a client may contain                    |
| `token-lookup.js`                           | Finds the session behind a token, and what it is worth now |
| `redirect-uris.js`, `pkce.js`, `scopes.js`  | The rules for each, without I/O except loading scopes      |
| `pending-requests.js`, `browser-cookies.js` | What is remembered between the steps                       |
| `oauth-errors.js`, `oauth-error-handler.js` | Errors in the format of RFC 6749, and the error page       |

| Endpoint                                               | Called by                                           |
| ------------------------------------------------------ | --------------------------------------------------- |
| `GET` or `POST /oauth/authorize`                       | The browser of the end user                         |
| `/oauth/interactions/:id`                              | IdentityHub's sign-in page only                     |
| `POST /oauth/token`                                    | Clients                                             |
| `POST /oauth/revoke`                                   | Clients                                             |
| `POST /oauth/introspect`                               | Clients with a secret                               |
| `GET /.well-known/jwks.json`                           | APIs and clients. Also at `/oauth/jwks`             |
| `/oauth/userinfo`, `/.well-known/openid-configuration` | Clients. See [OpenID Connect](oidc-architecture.md) |

They are not below `/api/v1`, because their addresses and formats come from the specifications.

## Clients

**An `Application` is the client.** It already belongs to one organization, has a `clientId`, a type, a status and redirect URIs. A separate model would duplicate all of it.

| Type                 | Kind         | Authentication                                | Registered through the API |
| -------------------- | ------------ | --------------------------------------------- | -------------------------- |
| `WEB`                | Confidential | `CLIENT_SECRET_BASIC` or `CLIENT_SECRET_POST` | Yes                        |
| `SPA`                | Public       | `NONE`                                        | Yes                        |
| `NATIVE`             | Public       | `NONE`                                        | Yes                        |
| `MACHINE_TO_MACHINE` | Confidential | A secret                                      | No. It has no grant yet    |

- **The type cannot be changed.** It decides which redirect URIs and authentication are safe.
- **A public client has no secret**, because everyone could read it in the browser or the installed program. The database refuses one.
- **PKCE is required from both kinds.**

An application has these settings, managed below `/api/v1/organizations/:organizationId/applications`:

| Setting                                         | Values                                                          |
| ----------------------------------------------- | --------------------------------------------------------------- |
| `redirectUris`                                  | Up to 20                                                        |
| `grantTypes`                                    | `AUTHORIZATION_CODE`, and optionally `REFRESH_TOKEN`            |
| `responseTypes`                                 | Always `code`. Derived from the grants and not stored           |
| `tokenEndpointAuthMethod`                       | Exactly one. No other is accepted                               |
| Scopes                                          | A list of its own, at `…/scopes`                                |
| `oidcScopes`, `subjectType`, `sectorIdentifier` | See [OpenID Connect](oidc-architecture.md#client-configuration) |
| `status`                                        | `…/disable` and `…/enable`. Disabling ends all sessions         |

| Permission                    | Allows                                        | Policies can deny it |
| ----------------------------- | --------------------------------------------- | -------------------- |
| `applications:read`           | See applications and scopes                   |                      |
| `applications:create`         | Register one                                  |                      |
| `applications:manage-oauth`   | Redirect URIs, grants, authentication, scopes | Yes                  |
| `applications:manage-secrets` | Generate, rotate and revoke secrets           | Yes                  |
| `applications:disable`        | Disable and enable                            | Yes                  |

**Registering an application is not consent.** Each end user is asked, whoever registered it.

## Authorization code flow

```mermaid
sequenceDiagram
    actor Person as End user
    participant App as Client
    participant API as IdentityHub API
    participant Page as Sign-in page

    App->>App: Create state and code_verifier, and hash the verifier
    App->>Person: Redirect to GET /oauth/authorize (client_id, redirect_uri, scope, state, code_challenge)
    Person->>API: Authorization request
    API->>API: Check client_id and redirect_uri
    alt Either is not valid
        API-->>Person: Error page. No redirect
    end
    API->>API: Check everything else
    alt Not valid
        API-->>Person: Redirect to the client with error, state and iss
    end
    API-->>Person: Redirect to the sign-in page with the ID of the pending request
    Person->>Page: Sign in, give consent
    Page-->>Person: Go to the redirect URI with code, state and iss
    Person->>App: code, state, iss
    App->>App: Check state and iss
    App->>API: POST /oauth/token (code, code_verifier, redirect_uri, client authentication)
    API->>API: Check the code, client, redirect URI and verifier
    API-->>App: access_token, refresh_token, expires_in, scope
```

**The order of checks decides where errors may go.** Until the client and the redirect URI are certain, the answer is a page.

| Parameter                                                             | Rule                                                                        |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `client_id`                                                           | An active client of an active organization                                  |
| `redirect_uri`                                                        | Always required. Equal to a registered one                                  |
| `response_type`                                                       | `code`                                                                      |
| `scope`                                                               | Required. Every scope must be registered for this application               |
| `state`                                                               | Required. 8 to 1000 printable characters, returned unchanged                |
| `code_challenge`                                                      | Required                                                                    |
| `code_challenge_method`                                               | `S256`. Leaving it out would mean `plain`, so that is refused too           |
| `prompt`                                                              | Optional. See below                                                         |
| `max_age`                                                             | Optional. Seconds since the last sign-in, at most                           |
| `nonce`, `login_hint`                                                 | Optional. See [OpenID Connect](oidc-architecture.md#authorization-requests) |
| `request`, `request_uri`, `resource`, `registration`, `id_token_hint` | Refused, because ignoring them would change what the client asked for       |
| Others                                                                | Ignored, as RFC 6749 requires. No parameter may be repeated                 |

| `prompt`  | Effect                                                                                       |
| --------- | -------------------------------------------------------------------------------------------- |
| Not sent  | Pages are shown only when needed                                                             |
| `none`    | Never shows a page. Returns `login_required` or `consent_required` instead. Must stand alone |
| `login`   | The password is needed again, even with a sign-in from a moment ago                          |
| `consent` | Asks again, even when everything was approved before                                         |

Any other value, such as `select_account`, gives `invalid_request`. The two errors of `none` are defined by OpenID Connect and registered for OAuth. `max_age`, `nonce` and `login_hint` are explained in [OpenID Connect architecture](oidc-architecture.md#authorization-requests).

`POST /oauth/authorize` takes the same parameters as a form, for requests that are too long for a link, and redirects to the `GET` address.

### The pending request

While someone signs in or decides, the validated request waits in Redis for up to 10 minutes. The browser holds only its ID, so nobody can change the scopes or the redirect URI between the steps.

- **It belongs to the browser that started it**, through a cookie. An ID that someone sends to a victim, or finds in a history, is worthless elsewhere.
- **It is answered once.** Of several approvals at the same moment, one succeeds.
- **The client is loaded again at each step.** If it was disabled, or its redirect URI removed, the request has ended.
- **If Redis is down**, the client gets `temporarily_unavailable`.

## PKCE

The client creates a random `code_verifier`, sends its SHA-256 hash with the authorization request, and shows the verifier itself when it exchanges the code. A stolen code is useless without it.

- `S256` only. `plain` would send the secret along with the request.
- The verifier must have 43 to 128 of the allowed characters. It is hashed with `node:crypto` and compared in constant time.
- It is required from confidential clients too, because a secret does not stop someone from injecting a stolen code into the client's own flow.
- **`state` is a different protection**, and both are required. PKCE ties the code to the client's request. `state` ties the answer to the browser that the client sent.

## Signing in

```mermaid
sequenceDiagram
    actor Person as End user
    participant Page as Sign-in page
    participant API
    participant Redis
    participant DB as PostgreSQL

    Page->>API: GET /oauth/interactions/:id
    API->>Redis: Load the request, which must belong to this browser
    API-->>Page: SIGN_IN with the names of application and organization
    Person->>Page: Email and password
    Page->>API: POST …/sign-in
    API->>Redis: Count the attempt
    API->>API: The same login as for the application's own sign-in
    alt Refused
        API-->>Page: 401 INVALID_CREDENTIALS
    end
    API->>DB: Create a session of type BROWSER
    API->>DB: Which scopes can this person grant, and which did they approve?
    alt Can grant none of them
        API-->>Page: Go to the client with access_denied
    else Everything was approved before
        API->>DB: Create the code
        API-->>Page: Go to the client with the code
    else Something is new
        API-->>Page: CONSENT with account and scopes, and set the cookie
        Person->>Page: Allow, or don't allow
        Page->>API: POST …/approve with the scopes and account shown, or …/deny
        API->>DB: Lock organization and end user, check the session and scopes again
        API->>DB: Store the consent and the code
        API->>Redis: Remove the request
        API-->>Page: Go to the client with the code, or access_denied
        Page-->>Person: The browser leaves
    end
```

- **There is one implementation of passwords.** The page uses the same service as `POST …/auth/login`, with the same limits and one shared count, so it gives no extra attempts.
- **Or the organization's identity provider signs them in.** `POST …/sso` returns its address, and the person comes back to the same request. If the organization [requires it](sso-architecture.md#requiring-single-sign-on), the page has no password field. See [enterprise single sign-on](sso-architecture.md).
- **A [second factor](mfa-architecture.md) comes next**, if the person has one, a policy requires one, or the client [asks for it](oidc-architecture.md#authentication-context). The step is `SECOND_FACTOR`, and there is no session or cookie before it is done. After setting one up, `RECOVERY_CODES` shows the recovery codes, and the code for the client is made only after that.
- **The organization comes from the client.** An end user is looked up only there. Someone from another organization, or an administrative user, gets the same answer as for a wrong password.
- **The sign-in is a session** in `end_user_sessions` with the type `BROWSER`. It lasts 12 hours (`BROWSER_SESSION_SECONDS`) and has no refresh token.
- **It counts for one application.** Each has its own cookie, and the session is looked up together with the organization and application, so the cookie of one is worthless for another. There is no sign-on across applications.
- **It is checked in PostgreSQL every time**, with the status of the end user. Suspending someone ends it at once.

| Cookie                                       | Purpose                               |
| -------------------------------------------- | ------------------------------------- |
| `__Host-identityhub_browser`                 | Ties pending requests to this browser |
| `__Host-identityhub_signin_<application ID>` | The sign-in                           |

Both are `HttpOnly`, `Secure` and `SameSite=Lax`. Not `Strict`, because people arrive from the application's site. Without `https`, which only development allows, they have no prefix. The page and the API must be on the same site, such as `app.example.com` and `id.example.com`.

## Consent

`OAuthConsent` says that one end user allowed one application something, and `OAuthConsentScope` what. There is at most one for each pair, by a unique constraint.

- **The page shows** the application, the organization, the account, a description of each scope, and where the browser goes next.
- **Only what was shown can be approved.** The page sends back the account and scopes. If either has changed, for example because someone signed in with another account in a second tab, the answer is `409 ACCOUNT_CHANGED` and the page shows the new state.
- **Earlier consent is used again** if it covers everything that is asked for now. New scopes are added to it after asking.
- **Revoking** ends all sessions of that client for that person, and deletes codes that were not used yet. A later consent starts empty.
- **Native applications with a private scheme or loopback address always ask**, because another program on the device could claim that address (RFC 8252 section 8.6).

| Who can revoke   | How                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------ |
| The end user     | `DELETE …/applications/:applicationId/auth/consent`, when signed in to that application directly |
| An administrator | `DELETE …/end-users/:endUserId/consents/:consentId`, with `end-users:manage-consents`            |

## Authorization codes

A code is 32 random bytes, valid for 60 seconds. `OAuthAuthorizationCode` stores its SHA-256 hash with everything it is bound to: organization, application, end user, redirect URI, PKCE challenge, scopes, and when and how the person signed in. For OpenID Connect it also holds the `nonce`, until it is used.

**A code is used up by a single conditional update.** Of any number of requests at the same moment, one changes the row and the others find it used. This happens in the transaction that creates the session, so a failure leaves the code usable.

| Case                                       | Result                                                    |
| ------------------------------------------ | --------------------------------------------------------- |
| Unknown, or of another client              | `invalid_grant`                                           |
| Other redirect URI, or wrong verifier      | `invalid_grant`. The code stays usable for its real owner |
| The redirect URI is no longer registered   | `invalid_grant`                                           |
| Expired                                    | `invalid_grant`                                           |
| End user, application or consent has ended | `invalid_grant`                                           |
| **Used before, with the right verifier**   | `invalid_grant`, and **everything it gave is revoked**    |

The answer is the same for all of them. The reason is in the audit log. Reuse needs the right verifier, because otherwise anyone who sees an old code in a log could sign people out.

## Token endpoint

`POST /oauth/token` accepts `application/x-www-form-urlencoded` only. Credentials in the query string are not read. Every answer has `Cache-Control: no-store`.

### Exchanging a code

```mermaid
sequenceDiagram
    participant App as Client
    participant API
    participant DB as PostgreSQL

    App->>API: POST /oauth/token (authorization_code)
    API->>DB: Find the client, check its method and secret
    alt Unknown, disabled, wrong method or secret
        API-->>App: invalid_client
    end
    API->>DB: Find the hash of the code, for this client only
    API->>API: Compare the redirect URI, check the verifier
    API->>DB: Begin. Lock the organization and end user, who must be active
    API->>DB: Use up the code
    alt It was used before
        API->>DB: Revoke the session it gave, audit, commit
        API-->>App: invalid_grant
    end
    API->>DB: Create a session of type OAUTH with the scopes and a refresh token hash
    API->>DB: Which of the scopes are still approved and permitted?
    API->>API: Sign the access token, and with openid an ID token
    API->>DB: Commit
    API-->>App: access_token, token_type, expires_in, refresh_token, scope, id_token
```

### Errors

| Error                       | When                                                                         |
| --------------------------- | ---------------------------------------------------------------------------- |
| `invalid_request`           | Something is missing, repeated or malformed                                  |
| `invalid_client`            | 401 with `WWW-Authenticate` if the `Authorization` header was used, else 400 |
| `invalid_grant`             | The code or refresh token cannot be used, for whatever reason                |
| `unauthorized_client`       | The client is not registered for this grant                                  |
| `unsupported_grant_type`    | Any other grant, including `password` and `client_credentials`               |
| `invalid_scope`             | Unknown, malformed, or more than was granted                                 |
| `unsupported_response_type` | At the authorization endpoint: anything but `code`                           |
| `access_denied`             | The end user refused, or can grant none of the scopes                        |
| `temporarily_unavailable`   | 429 with `Retry-After`, or 503                                               |
| `server_error`              | Anything unexpected, without details                                         |

## Access tokens

JWTs signed with ES256 through `jose`, with the header type `at+jwt`.

| Claim                               | Value                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `iss`                               | `ACCESS_TOKEN_ISSUER`                                                                                         |
| `sub`                               | `EndUser` ID, or a [pairwise identifier](oidc-architecture.md#subject-identifiers)                            |
| `aud`                               | `identityhub:application:<applicationId>`. With `openid` it is a list that also has `<issuer>/oauth/userinfo` |
| `client_id`                         | The client that received it                                                                                   |
| `scope`                             | What it allows, separated by spaces                                                                           |
| `principal_type`                    | `end_user`                                                                                                    |
| `organization_id`, `application_id` | Where it belongs                                                                                              |
| `sid`                               | The session, which has the type `OAUTH`                                                                       |
| `iat`, `exp`, `jti`                 | Issued, expires, unique ID                                                                                    |

- **The audience is the API of one application.** IdentityHub's own endpoints expect other audiences, so they refuse these tokens. An application with several APIs has one audience for all of them.
- **An access token is not an ID token.** It says what a client may do, and is not proof for the client that someone signed in. That is what [ID tokens](oidc-architecture.md#id-tokens) are for. Clients should treat access tokens as opaque.
- **It holds no email, name or role.**

### How an API verifies one

There are two ways, and an API can choose for each request:

|                               | Locally, with `GET /.well-known/jwks.json` | `POST /oauth/introspect`                   |
| ----------------------------- | ------------------------------------------ | ------------------------------------------ |
| Cost                          | None after loading the keys                | A request each time                        |
| Notices that access has ended | When the token expires, 15 minutes at most | At once, or up to 30 seconds without Redis |
| Needs                         | Nothing                                    | The application's secret                   |

For local verification, check the signature with `ES256` only, `typ`, `iss`, `aud` and `exp`. Then check that `scope` contains what the operation needs, **and that the end user may do it**. With `jose`:

```js
const keys = createRemoteJWKSet(new URL('https://id.example.com/.well-known/jwks.json'));
const { payload } = await jwtVerify(token, keys, {
  issuer: 'https://id.example.com',
  audience: `identityhub:application:${applicationId}`,
  typ: 'at+jwt',
  algorithms: ['ES256'],
});
```

## Refresh tokens

**Each authorization is an `EndUserSession` of the type `OAUTH`.** Phase 5's session service handles it, so [rotation, reuse detection and expiry](session-and-token-management.md#refresh-tokens) are the same code and not a copy.

```mermaid
sequenceDiagram
    participant App as Client
    participant API
    participant DB as PostgreSQL

    App->>API: POST /oauth/token (refresh_token, optionally scope)
    API->>DB: Authenticate the client
    API->>DB: Find the token hash, for this application and the type OAUTH
    alt Unknown, of another client, or not an OAuth token
        API-->>App: invalid_grant
    end
    API->>DB: Begin. Lock organization, end user and session
    alt Used before
        API->>DB: Revoke the family and session, audit, commit
        API-->>App: invalid_grant
    end
    API->>DB: Mark the token as used, store its successor
    API->>DB: Which granted scopes are still approved and permitted?
    alt More scopes requested than granted
        API->>DB: Roll back. The token stays usable
        API-->>App: invalid_scope
    end
    API->>DB: Commit
    API-->>App: New access token and refresh token
```

- **Bound to the client.** The lookup includes the organization, the application and the type of session.
- **A direct sign-in and an OAuth authorization never mix.** `…/auth/refresh` does not accept a client's refresh token, or a client could turn limited access into full access. The reverse is refused as well.
- **Scopes can only shrink.** `scope` in a refresh gives one access token with less. The next refresh starts from what was granted.
- **A client gets one only with the `REFRESH_TOKEN` grant.** Without it, the authorization ends with the access token.
- **Lifetimes** are those of end users: 7 days without use, 30 days at most.

## Scopes

A scope is what a client may do for an end user, such as `invoices:read`. Each application registers its own, with a description that end users see. The form is `resource:action`. `openid`, `profile` and `email` have a fixed meaning and are [switched on separately](oidc-architecture.md#client-configuration).

A scope can name a **permission of the application**. Then only end users who have that permission can grant it, and they are not asked for it otherwise.

A token contains a scope only if all of this is true at the moment it is issued:

1. The scope is registered for the application.
2. The client asked for it, and it was part of the authorization.
3. The end user has approved it, and has not revoked that.
4. The end user has the permission it names, if any.

**Losing a role therefore narrows the next token**, without ending the authorization. If nothing is left, `scope` is empty.

**A scope does not replace authorization.** `invoices:read` lets the client read invoices for Ada. Whether Ada may read invoice 17 is still up to the application's roles and rules. Scopes have no effect in IdentityHub's own API. Its [roles](authorization-architecture.md) and [policies](abac-architecture.md) do not look at them.

## Redirect URIs

**Comparison is by exact text**, when authorizing and again when exchanging the code. There are no wildcards, prefixes or normalization. Registration refuses any text that is not already in normal form, so there is one way to write each address.

| Client          | Allowed                                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------- |
| `WEB` and `SPA` | `https`. For development, `http` on `localhost`, `127.0.0.1` and `[::1]`, with the exact port                    |
| `NATIVE`        | `https`. `http` on `127.0.0.1` and `[::1]`, where **any port** matches. Schemes with a dot: `com.example.app:/…` |

- **The port is the only exception to exact comparison.** A native application learns it when it starts (RFC 8252 section 7.3). Host, path and query must still be equal.
- **`localhost` is refused for native applications**, as RFC 8252 advises: it can be pointed elsewhere. The two addresses cannot.
- **A scheme must contain a dot**, which excludes `javascript:`, `data:` and names that anyone might choose, such as `myapp:`.
- **Fragments, user names, wildcards** and the names of response parameters, such as `code` and `state`, are refused.

An `http` address on the developer's own computer is allowed in every environment. Only programs on that computer can receive it. Remove such addresses from applications in production.

## Client authentication

| Method                | How                                                                       |
| --------------------- | ------------------------------------------------------------------------- |
| `CLIENT_SECRET_BASIC` | `Authorization: Basic`, with ID and secret form-encoded first             |
| `CLIENT_SECRET_POST`  | `client_id` and `client_secret` in the form                               |
| `NONE`                | `client_id` only. Sending a secret is refused, because something is wrong |

- **Only the registered method works**, and never two at once.
- **Secrets are 32 random bytes** after `ihub_cs_`, which lets secret scanners find leaked ones. Only the SHA-256 hash is stored, and it is compared in constant time. [Session management](session-and-token-management.md#refresh-tokens) explains why no slow hash is needed.
- **A secret is shown once**, in the response that creates it. No endpoint returns it again.
- **Rotation without downtime:** `previousExpiresInSeconds` keeps the old secret working for up to 7 days. The default is 0, which is right after a leak. There are never more than two.
- **A public client proves nothing by naming itself.** Its protection is the exact redirect URI, PKCE and the single use of codes and refresh tokens.

A client secret has nothing to do with the password of an end user. It identifies software, and gives no access to anyone's account by itself.

## Revocation

```mermaid
sequenceDiagram
    participant App as Client
    participant API
    participant DB as PostgreSQL
    participant Redis

    App->>API: POST /oauth/revoke (token)
    API->>DB: Authenticate the client
    API->>DB: Find the session of the token, for this client only
    alt Unknown, or of another client
        API-->>App: 200
    else
        API->>DB: Revoke the session and its refresh tokens, audit
        API->>Redis: Mark the session as revoked
        API-->>App: 200
    end
    App->>API: Refresh or introspect
    API-->>App: invalid_grant, or active is false
```

- **Either token ends the whole authorization**, so that a client that signs someone out leaves nothing behind. Other authorizations and the person's own sign-ins continue.
- **The answer never tells whether a token existed.** `token_type_hint` is accepted and not needed.
- **An API that verifies tokens locally accepts them until they expire**, 15 minutes at most. Use introspection where that is too long.

An authorization also ends when the refresh token or code is reused, the consent is revoked, the end user is suspended or deleted, one of their identities is removed, they end all their sessions, or the application or organization is disabled.

## Introspection

`POST /oauth/introspect` is for the API of an application, which authenticates with the secret of the same application.

- `active: true` means that the token can be used **now**: signature, session, end user, application and organization were all checked. The scopes are those that apply now, which can be fewer than in the token.
- `active: false` comes alone for everything else, including tokens of other clients.
- **`acr` and `auth_time`** say how and when the end user signed in (RFC 9470), so an API can insist on a second factor.
- It also accepts refresh tokens. Asking about a used one does not count as reuse.
- **Public clients cannot use it**, because anyone could ask. Their APIs verify tokens locally.

## Security

| Attack                                             | Defense                                                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Sending codes to an attacker's address             | Exact comparison. No redirect of any kind until the address is verified                       |
| Stealing a code                                    | PKCE, 60 seconds, one use, bound to the client                                                |
| Using a code or refresh token twice                | Decided by the database. Both holders lose access                                             |
| Forged responses to the client (CSRF)              | `state` is required                                                                           |
| Confusing a client that uses several servers       | `iss` in every response                                                                       |
| Approving in someone's name from another site      | `SameSite` cookies, and an `Origin` that must be the sign-in page                             |
| Making a victim finish the attacker's request      | The request belongs to the browser that started it                                            |
| Hiding the consent page in a frame                 | Refused by header on the page and the error page                                              |
| Approving as someone else, or for unseen scopes    | The account and scopes shown are compared inside the transaction                              |
| Forged answers of an identity provider             | See [enterprise single sign-on](sso-architecture.md#security)                                 |
| Guessing passwords through the page                | The same limits and count as the other sign-in                                                |
| Guessing secrets, codes or tokens                  | 256 random bits                                                                               |
| Using one organization's client in another         | Every lookup includes organization and application. Composite foreign keys refuse a mix       |
| Continuing while being suspended or losing consent | The end user is locked and checked in the transaction that issues                             |
| Reading secrets in logs                            | Only method, path and status are logged. The ID of a pending request is removed from the path |

**CORS is not one of the defenses.** The token, revocation and key endpoints can be called from any site, because they read no cookies. The authorization endpoint allows no site, and the sign-in steps allow only IdentityHub's page.

**There is no implicit grant and no password grant.** The first puts tokens into addresses. The second gives the password to the client.

**Limits by address**, in 15 minutes: 3000 requests to the authorization endpoint, and 3000 to the token, revocation and introspection endpoints together. They protect against load. While Redis is down they let requests through, but signing in is refused.

## Audit events

Written in the transaction of the change, with the address, user agent and request ID. The actor is empty for end users and clients, because it can only be an administrative user.

| Event                                                                | Details                                                               |
| -------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `application.registered`, `application.oauth_updated`                | The settings, or their old and new values                             |
| `application.secret_generated`, `.secret_rotated`, `.secret_revoked` | How long the previous secret still works                              |
| `application.disabled`, `application.enabled`                        | Number of sessions that ended                                         |
| `oauth.scope_created`, `.scope_updated`, `.scope_deleted`            | Key, and what changed                                                 |
| `oauth.authorization_requested`, `.authorization_rejected`           | Scopes, or the error and whether it was for OpenID Connect            |
| `oauth.consent_granted`, `.consent_denied`, `.consent_revoked`       | End user, scopes, who revoked it, number of sessions that ended       |
| `oauth.code_issued`                                                  | End user, scopes                                                      |
| `oauth.token_issued`, `oauth.token_rejected`                         | End user, session and scopes, or the reason                           |
| `oauth.code_reused`                                                  | End user, session that was ended                                      |
| `oauth.token_revoked`                                                | End user, session                                                     |
| `oidc.…`, `signing_key.…`                                            | See [OpenID Connect](oidc-architecture.md#audit-events)               |
| `sso.…`, `sso_connection.…`, `domain.…`                              | See [enterprise single sign-on](sso-architecture.md#audit-events)     |
| `oauth.client_authentication_failed`                                 | `CLIENT_INACTIVE`, `WRONG_METHOD` or `WRONG_SECRET`                   |
| `end_user.refresh_token_rotated`, `.refresh_token_reused`            | As for [other sessions](session-and-token-management.md#audit-events) |

**Codes, tokens, secrets, passwords, `state` and their hashes are never recorded.** A test runs the whole flow and looks for each of them in the logs and events. Requests that name an unknown client, code or token are only in the request log, because they belong to no organization.

## Configuration and signing keys

| Variable                              | Purpose                                                                |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `ACCESS_TOKEN_ISSUER`                 | Origin of the API. Becomes `iss` in tokens and authorization responses |
| `ACCESS_TOKEN_PRIVATE_KEY`            | Signs all access tokens                                                |
| `ACCESS_TOKEN_ADDITIONAL_PUBLIC_KEYS` | Also accepted, and also published                                      |
| `ACCESS_TOKEN_TTL_SECONDS`            | 15 minutes by default                                                  |
| `BROWSER_SESSION_SECONDS`             | How long a sign-in on the page counts. 12 hours by default             |
| `WEB_APP_URL`                         | Origin of the sign-in page. The only one that may continue a sign-in   |

The key is the one that signs IdentityHub's other access tokens. The audience and type keep them apart. [ID tokens have a key of their own](oidc-architecture.md#signing-keys-and-rotation).

`GET /.well-known/jwks.json` publishes the current and the additional public keys, never private members. [Replacing the key](authentication-architecture.md#replacing-the-key) already publishes a new key before it is used. **Wait at least 5 minutes** between the first and second step, because APIs may keep the key set that long.

## Trying it locally

1. Register an application with `redirectUris: ["http://localhost:5099/callback"]`, add a scope, and generate a secret.
2. Register an end user through `POST …/auth/register`.
3. Open `http://localhost:4000/oauth/authorize?…` in a browser while both applications run.

## Limitations

- **No client credentials grant.** Such a token stands for a service, and IdentityHub has no principal for one: roles belong to members and end users, sessions need an account, and `principal_type` knows two values. It needs a service principal that belongs to an organization and application, permissions of its own that an administrator grants instead of consent, tokens without a session or refresh token, and a check that no endpoint takes it for a person. `MACHINE_TO_MACHINE` applications can exist, but not use OAuth until then.
- **No sign-up or password reset on the sign-in page.** End users register through the application's API.
- **No sign-on across applications**, and signing out of an application does not end the sign-in on the page. `prompt=login` asks again.
- **Losing access takes up to 15 minutes** to reach an API that verifies tokens locally.
- **An end user can see and revoke consent only with a direct sign-in** to the application. There is no page for it.
- **One audience for each application.** `resource` (RFC 8707) is refused.
- **Tokens are bearer tokens**, usable by whoever has them. DPoP would bind them to a key of the client.
- **A lost response costs the authorization.** A client that repeats an exchange or a refresh is treated like a thief, on purpose.
- **The metadata is only at the address of OpenID Connect**, `/.well-known/openid-configuration`, and not at that of RFC 8414.
- **Existing applications have no grants** after the migration, so nothing starts to work unasked.
- **Used codes and ended sessions are not deleted** yet, like [other sessions](session-and-token-management.md#known-limitations).
- **The conformance suite was not run.** See [OpenID Connect](oidc-architecture.md#limitations).
