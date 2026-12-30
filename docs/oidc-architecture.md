# OpenID Connect architecture

How applications learn who signed in. It builds on the [OAuth 2.0 architecture](oauth2-architecture.md), which explains clients, codes, consent and tokens, and is not repeated here.

The endpoints and their parameters are described in full by the API itself, at <http://localhost:4000/api/docs>.

## Overview

OAuth tells an application what it may do for someone. OpenID Connect also tells it **who that is**, in a signed statement: the ID token.

1. An administrator switches OpenID Connect on for the application, with `oidcScopes`.
2. The application adds `openid` to the `scope` of its authorization request, and a random `nonce`.
3. The token response has an `id_token` besides the access token. The application validates it.
4. If it needs a name or email address, it asks the UserInfo endpoint.

| Specification                    | Used for                                                      |
| -------------------------------- | ------------------------------------------------------------- |
| OpenID Connect Core 1.0          | ID tokens, UserInfo, request parameters, subject identifiers  |
| OpenID Connect Discovery 1.0     | The metadata                                                  |
| RFC 7515, 7517, 7518, 7519, 7638 | Signatures, keys, algorithms, tokens, key IDs                 |
| RFC 8176                         | The values of `amr`                                           |
| RFC 6750                         | Errors of the UserInfo endpoint                               |
| Those of OAuth 2.0               | See [OAuth 2.0 architecture](oauth2-architecture.md#overview) |

Only the authorization code flow exists. This implementation follows these specifications, but **is not certified**. The [conformance suite was not run](#limitations).

## OAuth and OpenID Connect

**There is one authorization server and one flow.** `openid` is a scope of the same request, and the same code, consent, client authentication and sessions are used. Nothing can sign in through OpenID Connect that could not through OAuth.

|                   | Access token                              | ID token                       |
| ----------------- | ----------------------------------------- | ------------------------------ |
| Says              | What a client may do                      | Who signed in, when and how    |
| For               | The application's API, and UserInfo       | The client itself              |
| `aud`             | `identityhub:application:<applicationId>` | The client ID                  |
| Header `typ`      | `at+jwt`                                  | `JWT`                          |
| Algorithm and key | ES256, `ACCESS_TOKEN_PRIVATE_KEY`         | RS256, `ID_TOKEN_PRIVATE_KEY`  |
| Lifetime          | 15 minutes                                | 5 minutes                      |
| Issued            | Always                                    | Only when `openid` was granted |

**An ID token is never a credential.** No endpoint of IdentityHub accepts one, and an application's API must not either. The separate key means that one cannot pass for the other even if a check of `typ` or `aud` were forgotten.

**Scopes are not roles or policies.** They limit what a client may see. They give no permission in IdentityHub, and [roles](authorization-architecture.md) and [policies](abac-architecture.md) do not look at them.

## Architecture

```mermaid
sequenceDiagram
    actor Person as End user
    participant App as Client
    participant API as IdentityHub API
    participant Page as Sign-in page

    App->>API: GET /.well-known/openid-configuration
    API-->>App: Endpoints, algorithms, jwks_uri
    App->>App: Create state, nonce and code_verifier
    App->>Person: Redirect to /oauth/authorize (scope with openid, nonce, code_challenge, …)
    Person->>API: Authorization request
    API->>API: Check client and redirect URI, then everything else
    alt Signed in recently enough, and everything was approved before
        API-->>Person: Redirect to the client with the code
    else
        API-->>Person: Redirect to the sign-in page
        Person->>Page: Sign in, give consent
        Page-->>Person: Go to the client with the code
    end
    Note over API: The code holds the nonce, and when and how the person signed in
    Person->>App: code, state, iss
    App->>API: POST /oauth/token (code, code_verifier, client authentication)
    API-->>App: access_token, id_token, refresh_token
    App->>App: Validate the ID token
    opt Name or email needed
        App->>API: GET /oauth/userinfo with the access token
        API-->>App: sub and the claims that the scopes allow
    end
```

The parts that are only for OpenID Connect are in [modules/oidc](../apps/api/src/modules/oidc):

| File                           | Contains                                          |
| ------------------------------ | ------------------------------------------------- |
| `metadata.js`                  | The discovery document                            |
| `well-known.routes.js`         | HTTP for metadata and keys                        |
| `id-tokens.js`                 | Issues ID tokens                                  |
| `subjects.js`                  | What a client knows an end user by                |
| `subject-sector.repository.js` | The groups of applications that share identifiers |
| `oidc-scopes.js`, `claims.js`  | The scopes, and what each one shows               |
| `userinfo.service.js`          | The UserInfo endpoint                             |
| `signing-key-log.js`           | Records a change of keys                          |

Requests, codes and tokens stay in [modules/oauth](../apps/api/src/modules/oauth). `client-tokens.js` there issues the ID token together with the access token.

**There is one issuer for the whole installation**, `ACCESS_TOKEN_ISSUER`, and not one for each organization. A client belongs to one organization, and so does everyone who can sign in to it.

## Discovery document

`GET /.well-known/openid-configuration` lets a library configure itself from the issuer alone. It is public, readable by any website, and may be cached for an hour.

- **`issuer` is exactly the `iss` of every token**, and all addresses are built from it, never from the request. A forged `Host` header changes nothing. It must be `https` in production, or the API does not start.
- **It lists only what works.** `end_session_endpoint` and a registration endpoint are missing, because neither exists. `claims`, `request` and `request_uri` are named as not supported, because leaving out the last one would mean the opposite.
- **The algorithm and the claims come from the code that uses them**, so the document cannot disagree with it.
- **Scopes of applications are not in it.** They differ for each client. `scopes_supported` has `openid`, `profile` and `email`.

The document also has the revocation and introspection endpoints. The address of RFC 8414, `/.well-known/oauth-authorization-server`, does not exist.

## Public keys

`GET /.well-known/jwks.json` has the public keys for both kinds of tokens: ES256 for access tokens and RS256 for ID tokens. `GET /oauth/jwks`, the address of Phase 8, returns the same.

```mermaid
sequenceDiagram
    participant App as Client
    participant Cache as Client's key cache
    participant API as IdentityHub API

    App->>App: Read alg and kid in the header of the token
    App->>App: alg must be the one that the client expects
    App->>Cache: Key with this kid
    alt Known
        Cache-->>App: Public key
    else Not known
        App->>API: GET /.well-known/jwks.json
        API-->>App: All current public keys (cache for 5 minutes)
        App->>Cache: Store them
        alt Still not known
            App->>App: Refuse the token
        end
    end
    App->>App: Verify the signature
```

- **`kid` is the thumbprint of the key** (RFC 7638). It is the same in every process and after every restart, and nobody has to choose it.
- **Private members are never exported.** The set is made from public key objects.

## Signing keys and rotation

| Variable                          | Purpose                                                              |
| --------------------------------- | -------------------------------------------------------------------- |
| `ID_TOKEN_PRIVATE_KEY`            | **Secret.** Signs ID tokens. RSA, 2048 to 4096 bits, PKCS #8, base64 |
| `ID_TOKEN_ADDITIONAL_PUBLIC_KEYS` | Also published, while a key is being replaced                        |
| `ID_TOKEN_TTL_SECONDS`            | 300 by default, from 60 to 3600                                      |

**RS256**, because it is the one algorithm that every OpenID Connect client must support. It is fixed in the code. Signing is done by [`jose`](https://www.npmjs.com/package/jose), with a key object of `node:crypto`.

**Keys are made by an operator, not by the API.** `npm run keys:generate` prints new pairs, and `npm run setup:env` puts them into the local `.env`. If a process made its own key at startup, tokens would fail after every restart and between processes. Keep production keys in a secret manager, and use different ones in each environment. Whoever has this key can sign in as anyone at every application.

```mermaid
sequenceDiagram
    actor Operator
    participant API as IdentityHub API
    participant Log as Audit log
    participant App as Clients

    Operator->>Operator: npm run keys:generate
    Operator->>API: 1. Deploy the new PUBLIC key as additional
    App->>API: Fetch keys: old and new
    Note over API,App: Wait at least 5 minutes, until no cache lacks the new key
    Operator->>API: 2. Deploy the new private key, with the OLD public key as additional
    API->>Log: signing_key.rotated
    API-->>App: New tokens, signed with the new key
    Note over API,App: Wait for the lifetime of a token: 5 minutes
    Operator->>API: 3. Remove the old public key
    App->>API: Fetch keys: only the new one
```

- **Each key is replaced on its own.** Access tokens have [the same steps](authentication-architecture.md#replacing-the-key) with their own variables.
- **After a leak**, replace the key at once and add nothing. Clients may still trust the old key for as long as they cache it, up to 5 minutes for those that follow the header.
- **The change is recorded at startup.** Each process compares its keys with the last ones in the audit log. A lock makes several processes record it once. If the database is not available, the API starts anyway and tries again every 30 seconds.

Keys in a hardware module or cloud service would mean that nobody can copy them. `id-tokens.js` is the only place that would change.

## ID tokens

| Claim        | Value                                                                             |
| ------------ | --------------------------------------------------------------------------------- |
| `iss`        | The issuer                                                                        |
| `sub`        | The end user. See [subject identifiers](#subject-identifiers)                     |
| `aud`        | The client ID, as a single value                                                  |
| `iat`, `exp` | Issued, and 5 minutes later                                                       |
| `auth_time`  | When the end user signed in. Missing only if an identity provider did not say     |
| `amr`        | How, such as `["pwd", "otp", "mfa"]`. Missing if an identity provider did not say |
| `acr`        | With one factor or two. See [below](#authentication-context)                      |
| `nonce`      | From the authorization request, if it had one                                     |

- **Every value comes from the server's own records.** Nothing sent to the token endpoint has an influence on them.
- **It holds no name or email address.** These are at the UserInfo endpoint, so tokens in logs or browser storage reveal less.
- **There is no `azp`.** The only audience is the client itself, so it would repeat `aud`.
- **Refreshing returns a new one**, with the same `sub`, `aud` and `auth_time`, a new `iat`, and no `nonce` (Core section 12.2). It stops when `openid` is no longer approved.
- **Issuing one is part of the transaction** that uses up the code, with its audit event.

### How a client validates one

```mermaid
sequenceDiagram
    participant App as Client
    participant API as IdentityHub API

    App->>API: POST /oauth/token (code, code_verifier)
    API->>API: Use up the code. Take nonce, auth_time and amr from it
    API->>API: Work out sub for this client, sign with RS256
    API-->>App: id_token, access_token
    App->>App: 1. Signature, with the key named by kid and RS256 only
    App->>App: 2. iss is the expected issuer, exactly
    App->>App: 3. aud is the own client ID
    App->>App: 4. exp has not passed, iat is not far away
    App->>App: 5. nonce is the one stored in this browser session
    opt max_age was sent
        App->>App: 6. auth_time is recent enough
    end
    alt Any check fails
        App->>App: Do not sign the person in
    else
        App->>App: Find the account by iss and sub
    end
```

**Decoding a token is not validating it.** Anyone can write a token that decodes well. Use a maintained OpenID Connect library, which does all of this and the discovery too. These are the checks, if you write them with `jose`:

```js
const keys = createRemoteJWKSet(new URL('https://id.example.com/.well-known/jwks.json'));
const { payload } = await jwtVerify(idToken, keys, {
  issuer: 'https://id.example.com',
  audience: clientId,
  algorithms: ['RS256'],
  requiredClaims: ['sub', 'iat', 'exp'],
  clockTolerance: 30,
});
if (payload.nonce !== session.nonce) throw new Error('Wrong nonce');
if (Array.isArray(payload.aud) && payload.azp !== clientId) throw new Error('Wrong azp');
// Written so that a missing auth_time is refused too.
if (maxAge !== undefined && !(Date.now() / 1000 - payload.auth_time <= maxAge + 30)) {
  throw new Error('The sign-in is too old');
}
```

- **Take the algorithm from your own configuration**, never from the token, and never allow `none`.
- **`azp` does not occur today.** Checking it as above keeps a client safe if tokens ever get a second audience.
- **Code that verifies access tokens is not a substitute.** It checks another audience, type and key, and knows no nonce.
- **After that, use a session of your own.** Do not keep the ID token as one, and do not send it to APIs.

## Subject identifiers

`sub` is what a client stores to recognize someone. **If it changed, everyone would look new**, so it depends only on values that never change: not on the email address, name or settings of the application.

|                      | `PUBLIC` (default)                                     | `PAIRWISE`                                                   |
| -------------------- | ------------------------------------------------------ | ------------------------------------------------------------ |
| Value                | The ID of the `EndUser`                                | HMAC-SHA256 of that ID, with the secret key of a sector      |
| In two applications  | The same                                               | Different, unless they share a sector                        |
| In two organizations | Different. An `EndUser` belongs to one organization    | Different. So does a sector                                  |
| Choose it when       | The applications belong together and share data anyway | Applications, or their operators, should not match people up |

The same `sub` is in ID tokens, in the access tokens of that client, in introspection and at the UserInfo endpoint.

### Privacy of public identifiers

The public identifier is the ID of a database row. It was judged acceptable for these reasons:

- **It opens nothing.** Every endpoint needs a token and checks who asks. Knowing an ID is never enough.
- **It connects nobody across organizations.**
- **It cannot be guessed.** A UUIDv7 has 74 random bits.
- **It shows when the end user was created**, to the millisecond, because UUIDv7 starts with the time. An application usually knows that already. If it must not, choose `PAIRWISE`.

It also is the `sub` that access tokens have had since Phase 8. Another value would have made every user look new to existing clients.

### Pairwise identifiers

A **sector** is a group of applications with the same pairwise identifiers. It is a row in `subject_sectors`, with a random 256-bit key.

- **By default, each application has a sector of its own**, named by its client ID.
- **`sectorIdentifier`**, a host name such as `example.com`, puts applications of one organization in a common sector. It is a name that administrators agree on. IdentityHub does not fetch anything from it, so registration has no `sector_identifier_uri`.
- **The key is in the database, not in the configuration**, so that no change of an environment variable can alter identifiers. It is stored as it is: it protects against applications that compare notes, and someone who can read the database sees the end users themselves.
- **Collisions are not a concern** with 256 bits.

**The type and sector are chosen when registering, and never change.** The API has no field for it, and triggers in the database refuse an update. To move an application to another type, register a new one, let people sign in to both for a while, and match the accounts in the application. That is a decision with consequences for its users, so it must not be possible by accident.

The application's [own sign-in](authentication-architecture.md#data-plane) below `/api/v1` is not OpenID Connect. It returns the ID of the end user, whatever the subject type. An application that should not see it must use only this flow.

## Authorization requests

All rules of the [OAuth request](oauth2-architecture.md#authorization-code-flow) apply, including the required `state` and PKCE. In addition:

| Parameter                                | Rule                                                                                            |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `scope`                                  | `openid` for an ID token. `profile` and `email` need it, and are `invalid_scope` without        |
| `nonce`                                  | Optional. Up to 500 printable characters                                                        |
| `prompt`                                 | `none`, `login`, `consent`, or the last two together                                            |
| `max_age`                                | Seconds, as a whole number                                                                      |
| `login_hint`                             | An email address to fill in. Anything else is left out                                          |
| `ui_locales`                             | Has no effect. The page is in English, and the metadata says so                                 |
| `acr_values`                             | Asks for a [second factor](#authentication-context)                                             |
| `display`, `claims`                      | Ignored, as Core provides for features that a server does not have. The metadata names `claims` |
| `request`, `request_uri`, `registration` | Refused, each with its own error                                                                |
| `id_token_hint`                          | Refused. Ignoring it could return someone else than the client expects                          |

`POST /oauth/authorize` takes the same parameters as a form. It answers with a redirect to the `GET` address, because browsers do not send the sign-in cookie with a form from another website.

**`login_hint` never says whether an account exists.** The page looks the same for every address.

### Nonce

The nonce ties an ID token to the browser session in which the client began. The client creates it, and compares it with the one in the token.

- **It is stored with the code**, and so belongs to one client, one end user and one request.
- **The token endpoint does not read one.** Whoever steals a code cannot add their own.
- **It is removed when the code is used**, by a rule in the database. Its only other copy is in the token.
- **It is optional**, because PKCE is required and prevents the same attack at the server. Send one anyway: it lets the client check for itself.

### Authentication time and `max_age`

A session at IdentityHub records when the end user typed their password, or signed in at their [identity provider](sso-architecture.md#sessions) (`authenticated_at`) and how (`authentication_methods`). The code copies both, and so does the session of the client.

- **`auth_time` is that moment**, not when the token was issued. A second factor, using the sign-in again or refreshing changes nothing.
- **With `max_age`**, a sign-in that was longer ago does not count. The page asks for a new one. With `prompt=none` the answer is `login_required`.
- **`max_age=0`** always asks, like `prompt=login`.
- **It is measured from the authorization request.** Someone who then takes minutes to decide on consent can bring back an older sign-in, so clients check `auth_time` themselves.
- **Sign-ins from before the migration** use the start of their session, which is when the password was checked. Sessions of clients from then have no time, and no ID token either, because `openid` did not exist.

**Nothing stronger is claimed than what happened.** IdentityHub itself checks passwords, `pwd`, and [second factors](mfa-architecture.md), `otp` and `mfa`. Other values, and times, come from a verified statement of an identity provider. If it says nothing, `auth_time` or `amr` is missing. **Clients that sent `max_age` can rely on `auth_time`**, because a sign-in without a time is refused then.

### Authentication context

| `acr`                               | Meaning                                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `urn:identityhub:acr:single-factor` | One factor was used                                                                                                       |
| `urn:identityhub:acr:mfa`           | Two were, here or at an identity provider that the organization [trusts](mfa-architecture.md#identity-providers) for this |

- **It says what was used**, not what the person has set up. It is missing when nothing is known about the sign-in.
- **`acr_values` asks for one.** The first known value decides, and unknown ones are ignored. Someone who signed in with less is asked for a second factor, and sets one up if there is none. With `prompt=none` the answer is `login_required`.
- **Clients compare the `acr` in the token themselves**, because the parameter passes through the browser.
- **Neither value stands for a method that resists phishing.** There is none yet.

The metadata lists both as `acr_values_supported`. The details are in [multi-factor authentication](mfa-architecture.md#openid-connect-and-oauth).

### Prompt

| `prompt`        | Signed in, all approved | Signed in, something new | Not signed in, or too long ago |
| --------------- | ----------------------- | ------------------------ | ------------------------------ |
| Not sent        | Code                    | Consent                  | Sign in                        |
| `none`          | Code                    | `consent_required`       | `login_required`               |
| `login`         | Sign in                 | Sign in, then consent    | Sign in                        |
| `consent`       | Consent                 | Consent                  | Sign in, then consent          |
| `login consent` | Sign in, then consent   | Sign in, then consent    | Sign in, then consent          |

`none` never shows a page. Native applications with a private scheme or loopback address [always ask for consent](oauth2-architecture.md#consent), so for them it always returns an error. `select_account` is not implemented and gives `invalid_request`. The consent page has "Use another account" instead.

## UserInfo

`GET /oauth/userinfo`, or `POST`, with the access token in the `Authorization` header.

```mermaid
sequenceDiagram
    participant App as Client
    participant API as IdentityHub API
    participant DB as PostgreSQL

    App->>API: GET /oauth/userinfo (Authorization: Bearer access token)
    API->>API: Signature, type, issuer, expiry, and audience <issuer>/oauth/userinfo
    alt Not such a token
        API-->>App: 401 invalid_token
    end
    API->>DB: Client and organization are active
    API->>DB: The session belongs to the client, has not ended, and matches sub
    API->>DB: The end user is active
    alt Any of these fails
        API->>DB: Audit oidc.userinfo_rejected
        API-->>App: 401 invalid_token
    end
    API->>DB: Which scopes of the token are still approved?
    alt openid is not
        API-->>App: 403 insufficient_scope
    end
    API->>DB: Audit oidc.userinfo_returned
    API-->>App: sub and the claims of these scopes
```

- **Only access tokens of clients with `openid` are accepted.** They have a second audience for it, `<issuer>/oauth/userinfo`. Tokens of administrators, of direct sign-ins, without `openid`, and ID tokens are all refused.
- **It answers from the present.** Withdrawn consent, a suspended person or a changed email address count at once.
- **`sub` is the one in the ID token.** Clients must compare the two (Core section 5.3.2).
- Answers are not cached. Any website may call it, because it reads no cookies.
- The token must be in the header. One in the address would end up in logs.

## Scopes and claims

| Scope     | Claims                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------- |
| `openid`  | `sub`, and the ID token                                                                                             |
| `profile` | `name`, `given_name`, `family_name`, `preferred_username`, `picture`, `website`, `locale`, `zoneinfo`, `updated_at` |
| `email`   | `email`, `email_verified`                                                                                           |

- **What is not known is left out**, not sent as null or an empty text.
- **`email_verified` is true only if the end user's own record says so.** Only [single sign-on through a verified domain](sso-architecture.md#attributes) sets that so far, because IdentityHub cannot send email to verify an address itself. Changing the address resets it. Never match accounts by an address that is not verified.
- **`claims.js` is the complete list of what can leave.** `metadata`, status, phone number, roles and other identities are not in it. `address` and `phone` do not exist as scopes.
- **They are stored as scopes of the application**, so consent, withdrawal and tokens work as for any other. Their meaning is fixed: the scope endpoints refuse to change them.
- **The end user is asked**, with a sentence about each. An application that starts to use `email` asks again.

## Client configuration

Below `/api/v1/organizations/:organizationId/applications`, with the same permissions, policies and organization checks as [the OAuth settings](oauth2-architecture.md#clients):

| Setting            | Values                                                     | Can change                            |
| ------------------ | ---------------------------------------------------------- | ------------------------------------- |
| `oidcScopes`       | `[]` for off, or `openid` with optional `profile`, `email` | Yes, with `applications:manage-oauth` |
| `subjectType`      | `PUBLIC` or `PAIRWISE`                                     | No                                    |
| `sectorIdentifier` | A host name, or the client ID                              | No                                    |

- **Existing applications are unchanged:** OpenID Connect is off, and the subject is public. Their requests and tokens stay as they were.
- **Taking a scope away** removes it from every consent. Switching it on again means asking again.
- The other settings, such as the authentication method and grants, are those of OAuth. Lifetimes are set for the whole installation.

## Errors

At the authorization endpoint, an error goes to the redirect URI only after the client and that address were checked. Until then it is a page.

| Error                                                                                                          | When                                                     |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `invalid_request`                                                                                              | A parameter is missing, repeated, malformed or refused   |
| `invalid_scope`                                                                                                | `openid` is off, or `profile` or `email` came without it |
| `login_required`                                                                                               | `prompt=none`, and no sign-in that is recent enough      |
| `consent_required`                                                                                             | `prompt=none`, and something was not approved yet        |
| `request_not_supported`, `request_uri_not_supported`, `registration_not_supported`                             | These parameters                                         |
| `access_denied`, `unauthorized_client`, `unsupported_response_type`, `server_error`, `temporarily_unavailable` | [As for OAuth](oauth2-architecture.md#errors)            |

`interaction_required` is never sent, because one of the two more exact errors always applies. `account_selection_required` belongs to something that does not exist.

The UserInfo endpoint answers with `invalid_token` (401) or `insufficient_scope` (403), in the body and in `WWW-Authenticate`.

## Audit events

| Event                                          | Details                                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| `oauth.authorization_requested`                | Scopes. With `openid` among them, it was a request for OpenID Connect                   |
| `oauth.authorization_rejected`                 | The error, and `isOpenId`                                                               |
| `end_user.login_succeeded`, `.login_failed`    | The authentication itself                                                               |
| `oauth.consent_granted`, `.denied`, `.revoked` | As for OAuth                                                                            |
| `oidc.id_token_issued`                         | Application, end user, session                                                          |
| `oidc.userinfo_returned`                       | Application, end user, session, scopes                                                  |
| `oidc.userinfo_rejected`                       | `CLIENT_INACTIVE`, `SESSION_ENDED` or `MISSING_SCOPE`                                   |
| `application.registered`, `.oauth_updated`     | Include `oidcScopes`, and the first also the subject type and sector                    |
| `signing_key.activated`, `signing_key.rotated` | Purpose, algorithm, and the IDs of the new and previous key. Belongs to no organization |

**Tokens, codes, nonces, hints, keys, claims and email addresses are never recorded.** A test runs the flow and looks for each in the logs and events. A UserInfo request with a token that is not valid is only in the request log, because nothing in it can be believed, not even the organization.

## Security

| Attack                                               | Defense                                                                           |
| ---------------------------------------------------- | --------------------------------------------------------------------------------- |
| Forging a token, or choosing another algorithm       | Asymmetric keys. One fixed algorithm for each kind of token                       |
| Using a token of one client at another               | `aud` is the client ID                                                            |
| Replaying an ID token in another browser             | `nonce`, 5 minutes of validity                                                    |
| Injecting a stolen code                              | PKCE, and a nonce that cannot be replaced                                         |
| Using an ID token as a credential                    | Another key, algorithm, type and audience. No endpoint accepts one                |
| Reading profiles with an administrator's token       | Another audience and `principal_type`                                             |
| Reading profiles from another organization           | Client, session and end user are looked up together, and `sub` must match         |
| Following people across applications                 | Pairwise identifiers                                                              |
| Making a sign-in look newer or stronger than it is   | `auth_time`, `amr` and `acr` come from the sign-in, and unknown ones are left out |
| Taking over an account through an unverified address | `email_verified` tells the truth, and `sub` never depends on the address          |
| Changing everyone's identity by a setting            | Subject type, sector and its key cannot be updated                                |

## Limitations

- **The conformance suite of the OpenID Foundation was not run.** It was not available where this was built. The flow was tested with the independent library `openid-client`. Run the suite for the _Basic_ and _Config_ profiles before calling this conformant.
- **`state` is required**, although the specifications only recommend it. A client that sends none gets `invalid_request`.
- **There is no logout.** Signing out of an application does not end the sign-in at IdentityHub, and the reverse. Clients can use `prompt=login`, and [revoke](oauth2-architecture.md#revocation) their tokens.
- **There is no sign-on across applications.** Each has its own sign-in at IdentityHub.
- **`acr` as an essential claim is not supported**, because the `claims` parameter is not. Compare it in the token.
- **Email addresses cannot be verified yet**, so `email_verified` is false for everyone who registers. It can be true for people whom an [identity provider](sso-architecture.md#attributes) vouches for.
- **Not supported:** the implicit and hybrid flows, encrypted or signed UserInfo, encrypted ID tokens, request objects, the `claims` parameter, `id_token_hint`, and `private_key_jwt`.
- **The page is in English only.**
- **UserInfo writes an audit event each time.** A client that asks very often makes the log grow, within 3000 requests in 15 minutes for each address.
- **A key of a sector cannot be replaced**, because that would change the identifiers.

## Later phases

- **Sign-on across applications** needs a sign-in that counts for several applications of an organization. `auth_time` and `amr` are recorded in a way that can move there. Consent stays with each application.
- **Logout** needs `end_session_endpoint`, registered addresses to return to, and for back-channel logout a `sid` claim in ID tokens. The session ID exists already.
- **[Passkeys](mfa-architecture.md#passkeys-and-security-keys)** add values to `authentication_methods`, and a third `acr`.
- **Social sign-in** can build on [enterprise single sign-on](sso-architecture.md), which makes IdentityHub a client of other providers. [The rules for linking accounts](identity-architecture.md#oauth-and-openid-connect) are set.
- **A page for end users** could show and withdraw consent.
