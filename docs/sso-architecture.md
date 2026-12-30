# Enterprise single sign-on

How people sign in to applications through the identity provider of their organization, such as Microsoft Entra ID, Okta or any other that speaks OpenID Connect or SAML 2.0. It builds on [OAuth 2.0](oauth2-architecture.md) and [OpenID Connect](oidc-architecture.md), which explain what applications see.

The endpoints and their parameters are described in full by the API itself, at <http://localhost:4000/api/docs>.

## Overview

IdentityHub is a **broker**. It stands between applications and identity providers, and plays a different part toward each:

|                      | Upstream                                        | Downstream                                   |
| -------------------- | ----------------------------------------------- | -------------------------------------------- |
| The other side       | The organization's identity provider            | The organization's applications              |
| IdentityHub is       | OpenID Connect client, or SAML service provider | OAuth and OpenID Connect provider            |
| Trust is set up by   | An SSO connection                               | A registered application                     |
| What arrives or goes | ID token or SAML assertion                      | Tokens issued by IdentityHub                 |
| `state` and `nonce`  | Made by IdentityHub, used once                  | Those of the application, returned unchanged |
| A person is known by | Issuer and subject of the provider              | `sub` from IdentityHub                       |

- **An application changes nothing.** It sends people to `/oauth/authorize` as before. It never sees a token, assertion or identifier of the provider.
- **Single sign-on replaces the password, and nothing else.** Sessions, consent, codes and tokens are the ones that a password leads to.
- **It is for end users only.** Administrative users cannot sign in this way, and nobody ever becomes a member of an organization through it.

| Specification                               | Used for                                        |
| ------------------------------------------- | ----------------------------------------------- |
| OpenID Connect Core 1.0, Discovery 1.0      | Signing in with OpenID Connect                  |
| RFC 7636, RFC 9207, RFC 9700                | PKCE, `iss` in responses, current best practice |
| SAML 2.0 Core, Bindings, Profiles, Metadata | Signing in with SAML, web browser profile       |
| RFC 8176                                    | Names of authentication methods                 |

This follows the specifications but **is not certified**, and [it was not tested with every product](#what-was-tested).

## Architecture

```mermaid
flowchart LR
    App[Application] -->|OAuth, OpenID Connect| AS[Authorization server]
    AS -->|not signed in| Page[Sign-in page]
    Page -->|password| Login[End-user login]
    Page -->|single sign-on| Fed[Federation service]
    Fed --> OIDC[OIDC provider]
    Fed --> SAML[SAML provider]
    OIDC <-->|back channel| IdP1[Identity provider]
    SAML <-->|through the browser| IdP2[Identity provider]
    Fed --> Res[Account resolution]
    Login --> Sess[Sessions of type BROWSER]
    Res --> Sess
    Sess -->|consent, code| AS
```

The code is in [modules/sso](../apps/api/src/modules/sso) and [modules/domains](../apps/api/src/modules/domains):

| File                                                 | Contains                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------- |
| `federation.service.js`                              | The way from the sign-in page to the provider and back        |
| `oidc-provider.js`, `saml-provider.js`               | The two protocols, with the same two functions                |
| `saml-xml.js`, `saml-metadata.js`, `certificates.js` | Reading XML, metadata and certificates safely                 |
| `account-resolution.js`, `attribute-mapping.js`      | Which end user it is, and what may be copied                  |
| `sso-transactions.js`                                | What is remembered while someone is at the provider, in Redis |
| `sso-connection.service.js`, `connection-check.js`   | Managing and testing connections                              |
| `sso-policy.service.js`                              | Whether passwords are still accepted                          |
| `mfa-evidence.js`                                    | Whether the provider has shown a second factor                |
| `domain.service.js`                                  | Proving that a domain belongs to an organization              |

**Nothing depends on which provider it is.** `providerType` is a label for administrators. Two libraries do the cryptography and most of the protocols: [`openid-client`](https://www.npmjs.com/package/openid-client) and [`@node-saml/node-saml`](https://www.npmjs.com/package/@node-saml/node-saml).

## Signing in with OpenID Connect

```mermaid
sequenceDiagram
    actor Person as End user
    participant App as Application
    participant Hub as IdentityHub
    participant IdP as Identity provider

    Person->>App: Sign in
    App->>Hub: /oauth/authorize (state, nonce and PKCE of the application)
    Hub-->>Person: Sign-in page
    Person->>Hub: Continue with single sign-on
    Hub->>Hub: Choose the connection. Make state, nonce and PKCE of its own
    Hub-->>Person: Go to the provider
    Person->>IdP: Sign in there
    IdP-->>Person: Back to /sso/oidc/:connectionId/callback (code, state)
    Person->>Hub: code and state, with the browser cookie
    Hub->>Hub: Use up the transaction. Compare connection and browser
    Hub->>IdP: Exchange the code (code_verifier, client authentication)
    IdP-->>Hub: ID token
    Hub->>Hub: Verify signature, iss, aud, exp, iat and nonce
    Hub->>Hub: Find or create the end user, start a session
    alt Consent is needed
        Hub-->>Person: Consent page
    end
    Hub-->>App: Redirect with a code of IdentityHub, and the application's own state
    App->>Hub: /oauth/token
    Hub-->>App: Tokens of IdentityHub, with the application's own nonce
```

- **The configuration is read from the issuer** (`/.well-known/openid-configuration`), and kept for 10 minutes. The issuer in it must be exactly the one of the connection. The shared address of Entra ID (`…/common/…`) is refused, because it stands for every tenant there is.
- **The signature is always verified** with the published keys, although the specification would excuse it for tokens that come directly from the provider. Keys that rotate are found by their `kid`.
- **PKCE with `S256` is always sent.**
- **UserInfo is asked only with `usesUserInfo`**, for providers that put little into the ID token. Its `sub` must match, and claims of the ID token win.
- **The access token and refresh token of the provider are dropped** at once. They are never stored or passed on.

## Signing in with SAML 2.0

```mermaid
sequenceDiagram
    actor Person as End user
    participant App as Application
    participant Hub as IdentityHub
    participant IdP as Identity provider

    Person->>App: Sign in
    App->>Hub: /oauth/authorize
    Hub-->>Person: Sign-in page
    Person->>Hub: Continue with single sign-on
    Hub-->>Person: Go to the provider with SAMLRequest and RelayState
    Person->>IdP: Sign in there
    IdP-->>Person: A form that posts itself
    Person->>Hub: POST /sso/saml/:connectionId/acs (SAMLResponse, RelayState)
    Note over Person,Hub: Browsers send no Lax cookies with a post from another site
    Hub->>Hub: Use up the transaction. Verify the response and its assertion
    Hub-->>Person: Redirect to …/complete with a one-time value, valid for 60 seconds
    Person->>Hub: GET /sso/saml/:connectionId/complete, now with the browser cookie
    Hub->>Hub: Compare the browser. Find or create the end user, start a session
    Hub-->>App: Redirect with a code, or first the consent page
```

**The step in between is there for the cookie.** It shows that the answer came back to the browser that asked. Making the cookie `SameSite=None` instead would weaken it for everything else.

| Checked                                           | Rule                                                                                                |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Signature                                         | The **assertion** must be signed by a certificate of the connection that is valid now               |
| Algorithms                                        | RSA with SHA-256 or SHA-512. SHA-1 is refused                                                       |
| Number of assertions                              | Exactly one, directly in the response. Content is read only from what the signature covers          |
| `Issuer`                                          | The entity ID of the provider, in the response and the assertion                                    |
| `Audience`                                        | The entity ID of this connection                                                                    |
| `Destination`, `Recipient`                        | The ACS address of this connection. A signed response must have a `Destination`                     |
| `InResponseTo`                                    | The ID of the request, in the response and in the confirmation. So nobody can start at the provider |
| `Conditions`, confirmation, `SessionNotOnOrAfter` | Not over, with 60 seconds of tolerance. Assertions older than 10 minutes are refused                |
| Assertion ID                                      | Not seen before. Remembered in Redis until it expires                                               |
| XML                                               | Well-formed, without a document type, so no entities or external files. 256 KB at most              |

The specification leaves the choice between redirect and post. Requests go out through **HTTP-Redirect** and are not signed. Metadata with `WantAuthnRequestsSigned` is accepted anyway, because some providers always say so and decide for each service provider. Responses arrive through **HTTP-POST**.

## Data

```mermaid
erDiagram
    ORGANIZATION ||--o{ SSO_CONNECTION : "has"
    ORGANIZATION ||--o| SSO_POLICY : "has"
    ORGANIZATION ||--o{ ORGANIZATION_DOMAIN : "has"
    SSO_CONNECTION |o--o{ ORGANIZATION_DOMAIN : "is chosen by"
    SSO_CONNECTION |o--o| SSO_POLICY : "is the default of"
    SSO_CONNECTION |o--o{ END_USER_IDENTITY : "vouches for"
    END_USER ||--o{ END_USER_IDENTITY : "has"
    SSO_CONNECTION |o--o{ END_USER_SESSION : "started"
```

| Table                                            | Holds                                                                              |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `sso_connections`                                | One provider of one organization: its settings, status and encrypted client secret |
| `sso_policies`                                   | Whether single sign-on is required, and the default connection                     |
| `organization_domains`                           | Domains, their verification, and the connection each leads to                      |
| `end_user_identities`                            | An account at a provider. For SSO also the connection and `issuer`                 |
| `end_user_sessions`, `oauth_authorization_codes` | `sso_connection_id`, when single sign-on led to them                               |

**There is no separate table of external identities.** `end_user_identities` was made for accounts at providers, so SSO uses it. The key is organization, connection and subject, and the issuer must match too. An email address is never part of it.

Composite foreign keys make sure that a connection is used only within its organization. Constraints refuse an active connection that is incomplete, an unencrypted secret, and a route from an unverified domain.

### What is in Redis

| Content                                           | Kept for          |
| ------------------------------------------------- | ----------------- |
| Transaction: request, connection, nonce, verifier | 10 minutes        |
| Verified result of a SAML response                | 60 seconds        |
| IDs of used assertions, as digests                | Until they expire |

Keys are digests of random values, and the first two are encrypted. **Each is taken with one atomic command, so it works once.** `state` and `RelayState` carry only the random value.

**When Redis is down, nobody can sign in through a provider** (`503`). A lost transaction means starting again. People who are signed in are not affected.

## Connections

All paths start with `/api/v1/organizations/:organizationId`.

| Method and path                                     | Permission                                  | Purpose                            |
| --------------------------------------------------- | ------------------------------------------- | ---------------------------------- |
| `GET /sso-connections`, `/:connectionId`            | `sso-connections:read`                      | See connections, without secrets   |
| `POST /sso-connections`                             | `sso-connections:create`                    | Create a draft                     |
| `PATCH`, `DELETE /sso-connections/:connectionId`    | `sso-connections:manage`                    | Change or delete                   |
| `POST …/test`, `/activate`, `/disable`              | `sso-connections:manage`                    | Check, switch on, switch off       |
| `GET …/metadata`                                    | `sso-connections:read`                      | The SAML metadata of IdentityHub   |
| `GET`, `PATCH /sso-policy`                          | `sso-connections:read`, `sso-policy:update` | Requirement and default connection |
| `GET /domains`, `/:domainId`                        | `domains:read`                              | See domains and their TXT records  |
| `POST`, `PATCH`, `DELETE /domains`, `POST …/verify` | `domains:manage`                            | Manage and verify domains          |

Owners and administrators have all of these. Security administrators can read. [Policies](abac-architecture.md) can deny `sso-connections:manage` for certain connections.

### Lifecycle

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Create
    DRAFT --> ACTIVE: Activate, after all checks
    ACTIVE --> DISABLED: Disable, ends its sessions
    DISABLED --> ACTIVE: Activate, after all checks
    DRAFT --> [*]: Delete
    DISABLED --> [*]: Delete
```

- **A draft can be incomplete.** The provider needs the addresses of IdentityHub first, and those contain the ID of the connection.
- **Activating runs the same checks as testing**, and refuses while one fails.
- **Disabling ends every session that began through the connection**, and unused codes. Sign-ins under way fail.
- **Deleting unlinks everyone** and removes the secret. The end users remain. The row stays for the audit log.
- **There is no error status.** Failures are in the audit log. If they could change a connection, anyone could switch it off with bad requests.

### Testing

`POST …/test` really asks the provider, and changes nothing. Each check is `PASSED`, `FAILED` or `UNKNOWN`.

| OpenID Connect                  | Finds out                                                              |
| ------------------------------- | ---------------------------------------------------------------------- |
| `METADATA`                      | The metadata can be read, and names the same issuer                    |
| `CODE_FLOW`, `PKCE`, `USERINFO` | What the metadata says is supported                                    |
| `SIGNING_KEYS`                  | There are keys to verify ID tokens                                     |
| `CLIENT`                        | The provider accepts the client ID and secret, tried with a false code |

| SAML              | Finds out                                               |
| ----------------- | ------------------------------------------------------- |
| `CERTIFICATES`    | At least one is valid now. Warns 30 days before the end |
| `SIGN_ON_ADDRESS` | Something answers there                                 |

**Only a real sign-in shows the rest**: that the provider knows the redirect address, and which attributes it sends.

### What can change

| Setting                                                           | While active | With linked end users |
| ----------------------------------------------------------------- | ------------ | --------------------- |
| Client secret, certificates, scopes, name, mapping, both switches | Yes          | Yes                   |
| `clientId`, `clientAuthMethod`, `ssoUrl`                          | No           | Yes                   |
| `issuer`, `subjectAttribute`                                      | No           | No                    |

**Changing the issuer removes the client secret**, unless a new one is sent. Otherwise someone could have it sent to a server of their own.

## Domains

A domain does two things, both only after the organization proved that it owns it: it leads people to a connection, and it lets the provider vouch for email addresses in it.

1. `POST /domains` returns a TXT record: `_identityhub-challenge.<domain>` with `identityhub-domain-verification=<token>`.
2. The administrator publishes it in the DNS.
3. `POST /domains/:domainId/verify` looks for it.
4. `PATCH /domains/:domainId` with `ssoConnectionId` lets the domain lead to a connection.

**One organization at most can have a domain verified.** Others can add it, but not verify it until it is removed there. Subdomains count separately.

**Which connection is used:** the one that the domain of the typed address leads to, if it is active. Otherwise the default connection. Otherwise `409 SSO_NOT_AVAILABLE`. The address only chooses the provider. It says nothing about who signs in.

**What the sign-in page shows to anyone:** whether passwords are allowed, the name of the default connection, and whether an address can lead somewhere. Typing an address leads to its provider, so which provider a domain uses can be found out. That is unavoidable with this kind of routing. Issuers, client IDs, domains and the names of other connections are not shown.

## Who it is

```mermaid
flowchart TD
    A[Verified answer of the provider] --> B{Identity known for this connection, issuer and subject?}
    B -- Yes --> C{End user active?}
    C -- Yes --> S[Sign in]
    C -- Suspended or deleted --> N[NO_ACCESS]
    B -- No --> D{createsEndUsers?}
    D -- No --> N
    D -- Yes --> E{Valid email address?}
    E -- No --> N
    E -- Yes --> F{Address used by another end user?}
    F -- Yes --> N
    F -- No --> G[Create the end user and the identity] --> S
```

### Linking

**An email address never links anything**, verified or not. Whoever runs a provider can claim any address, and would take over the account.

When an end user exists already, an administrator with `end-users:manage-identities` links them:

```
POST /api/v1/organizations/:organizationId/end-users/:endUserId/identities
{ "ssoConnectionId": "…", "providerSubject": "00u1abcd…" }
```

- An external account belongs to one end user in an organization. The same person at two organizations has two end users.
- End users cannot link accounts themselves.
- **An end user who was deleted cannot come back by signing in.** Their SSO identities are kept for this. An administrator can link the account to someone else.

### Creating end users

`createsEndUsers` is off by default. With it, the first sign-in creates an end user **without any role**. Two first sign-ins at the same time create one.

### Attributes

| Field        | OpenID Connect claim by default | When creating | With `updatesProfiles` |
| ------------ | ------------------------------- | ------------- | ---------------------- |
| `email`      | `email`                         | Required      | Never                  |
| `username`   | `preferred_username`            | If free       | Never                  |
| `name`       | `name`                          | Yes           | Yes                    |
| `givenName`  | `given_name`                    | Yes           | Yes                    |
| `familyName` | `family_name`                   | Yes           | Yes                    |
| `picture`    | `picture`                       | Yes           | Yes                    |

`attributeMapping` names other sources, or `null` for none. SAML has no usual names, so it nearly always needs one.

- **These six are the only fields there are.** Groups, roles and everything else are ignored. A provider cannot give access.
- **Values follow the rules that apply to everyone else.** One that is not valid is left out, and the audit event names the field.
- **The email counts as verified** only if the provider says `email_verified: true` _and_ the organization verified the domain _and_ it leads to this connection. SAML cannot say it, so there it never does.

## Requiring single sign-on

`PATCH /sso-policy` with `{ "enforcement": "REQUIRED" }`. The default is `OPTIONAL`, and organizations choose for themselves.

- **It is for the whole organization**: every application and every end user, whatever their domain.
- **It must be possible to sign in**, through an active default connection or a verified domain that leads to an active one. Otherwise the answer is `409`.
- **Passwords are refused everywhere** with `403 SSO_REQUIRED`: on the sign-in page, at `…/auth/login`, and for registering. This is checked again in the transaction that creates the session.
- **Every session that began with a password ends at once**, with its refresh tokens and unused codes. Sessions that began through a provider continue. Other organizations and administrative users are not affected.
- **It does not switch itself off.** If the last connection is disabled, nobody can sign in until an administrator changes something. Administrators have accounts of their own, so they cannot lock themselves out.

**Applications that use `…/auth/login` directly stop working.** They have to use the [authorization code flow](oauth2-architecture.md#authorization-code-flow).

**People with a password are not linked by this.** Link them first, or they get `NO_ACCESS`.

## Sessions

A sign-in through a provider creates a session of type `BROWSER`, as a password does. The session, and those of clients that come from it, also record:

| Column                   | Content                                                        |
| ------------------------ | -------------------------------------------------------------- |
| `sso_connection_id`      | The connection                                                 |
| `authenticated_at`       | When the **provider** says that the person signed in, or empty |
| `authentication_methods` | How, as far as the provider said so in a way that is defined   |

**What the provider does not say stays unknown**, and is missing from the ID token:

| Claim       | OpenID Connect                                                                                       | SAML                                                  |
| ----------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `auth_time` | `auth_time`                                                                                          | `AuthnInstant`                                        |
| `amr`       | Registered values of `amr` (RFC 8176). `mfa` only if trusted                                         | `pwd` for the password classes. `mfa` only if trusted |
| `acr`       | [IdentityHub's own](oidc-architecture.md#authentication-context). The provider's is in the audit log | The same                                              |

**Single sign-on does not count as a second factor.** If the person has one at IdentityHub, or a policy requires one, they are asked for it after they come back. The provider's own second factor replaces it only if the connection lists the value that states it:

| Setting                   | Compared with                                                    |
| ------------------------- | ---------------------------------------------------------------- |
| `oidc.trustedMfaMethods`  | `amr`, such as `mfa`                                             |
| `oidc.trustedMfaContexts` | `acr`                                                            |
| `saml.trustedMfaContexts` | `AuthnContextClassRef`, such as `https://refeds.org/profile/mfa` |

All are empty at first. What it means to trust them is in [multi-factor authentication](mfa-architecture.md#identity-providers).

**When an application asks for a new sign-in** (`prompt=login`, `max_age`), the provider is asked for one: `prompt` and `max_age`, or `ForceAuthn`. The answer must show that it happened. A provider that ignores it, or does not say when, leads to the problem `NOT_RECENT`, not to a sign-in. `prompt=none` never goes to a provider.

**Ending someone's account at the provider does not end sessions here.** It takes effect at their next sign-in. Suspend the end user, or disable the connection, to end them now.

## Secrets, keys and certificates

| What                          | Whose              | Where                                                | Replace it by                                            |
| ----------------------------- | ------------------ | ---------------------------------------------------- | -------------------------------------------------------- |
| Client secret                 | The organization's | Database, encrypted with AES-256-GCM. Never returned | `PATCH` with the new one. Works at once                  |
| `SECRET_ENCRYPTION_KEY`       | The installation's | Environment                                          | The steps below                                          |
| Signing keys (OpenID Connect) | The provider's     | Read from the provider                               | Nothing to do                                            |
| Signing certificates (SAML)   | The provider's     | Database. Public                                     | `PATCH` with the old and the new one, later only the new |

An encrypted secret is bound to its organization and connection, so a copy in another row cannot be read. IdentityHub has no SAML key, because it signs no requests and accepts no encrypted assertions.

`SECRET_ENCRYPTION_KEY` also encrypts the secrets of authenticator apps. How to replace it is in [multi-factor authentication](mfa-architecture.md#encryption-and-keys).

**If it is lost**, administrators have to enter the client secrets again, and people with an authenticator app need a recovery code or a reset. Sign-ins under way end.

## Security

| Attack                                           | Defense                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Signing a victim in as the attacker (login CSRF) | The answer must return to the browser that asked, shown by its cookie. Also with SAML      |
| Using an answer twice                            | The transaction is taken atomically. Nonce, code and assertion ID work once                |
| Mixing up providers                              | Each connection has its own addresses, and `iss` is compared                               |
| An answer for another organization               | Its own entity ID, redirect address and transaction for each connection                    |
| Forged tokens or assertions                      | Signatures of known keys, and fixed algorithms                                             |
| Moving the signed part (signature wrapping)      | One assertion, in one place. Only the signed content is read                               |
| Attacks through XML (XXE, expansion)             | No document types. Limited size                                                            |
| Taking over an account with its email address    | Email addresses link nothing                                                               |
| Pretending that a domain is one's own            | Proof in the DNS, and one owner at a time                                                  |
| Going around the requirement with a password     | Checked at every place that takes passwords, in the transaction                            |
| Making the API call internal servers (SSRF)      | Only `https` to public addresses, checked when connecting. No redirects, 8 seconds, 512 KB |
| Stealing client secrets                          | Encrypted, never returned, and removed when the issuer changes                             |
| Fixing a session in advance                      | Each sign-in makes a new session and cookie. The earlier one ends                          |
| Keeping access through a disabled connection     | Checked again in the transaction, which waits for changes                                  |
| Claiming a second factor that was not used       | Only values that the connection lists count, from a verified answer                        |
| Learning why it failed                           | The page knows three problems. The reason is only in the audit log                         |

No cookie was added. `/sso` reads those of the [sign-in page](oauth2-architecture.md#signing-in), and answers no scripts of other sites. In production everything needs `https`: the issuer of IdentityHub, the providers, and the cookies.

**Limits by address:** 1000 requests in 15 minutes to `/sso`, and the same for starting.

## Audit events

| Event                                                                       | Details                                                                  |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `sso_connection.created`, `.updated`, `.deleted`                            | Names of changed fields, both switches, fingerprints of new certificates |
| `sso_connection.tested`, `.activated`, `.disabled`                          | Failed checks, number of sessions ended                                  |
| `sso_policy.updated`                                                        | Old and new values, number of sessions ended                             |
| `domain.added`, `.verified`, `.verification_failed`, `.updated`, `.removed` | Domain, and where it leads                                               |
| `sso.login_started`, `sso.login_failed`                                     | Application, and the reason                                              |
| `end_user.provisioned`                                                      | Connection, identity, whether the email was verified                     |
| `end_user.login_succeeded`                                                  | Also the connection, methods, and fields that were left out              |

**Look at `sso.login_failed` when a sign-in does not work.** Its `reason` is precise:

| Reason                                                         | Usual cause                                                             |
| -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `NO_ACCOUNT`                                                   | Nobody is linked, and `createsEndUsers` is off                          |
| `EMAIL_MISSING`                                                | The provider sends no email, or the mapping names the wrong attribute   |
| `EMAIL_IN_USE`                                                 | The end user exists. Link them                                          |
| `ACCOUNT_SUSPENDED`, `ACCOUNT_DELETED`                         | The end user may not sign in                                            |
| `CODE_REFUSED_BY_PROVIDER`                                     | Wrong or expired client secret                                          |
| `INVALID_SIGNATURE`, `CERTIFICATE_EXPIRED`                     | The provider has a new certificate                                      |
| `INVALID_AUDIENCE`, `INVALID_DESTINATION`, `INVALID_RECIPIENT` | Wrong entity ID or ACS address at the provider                          |
| `EXPIRED`                                                      | A clock is wrong                                                        |
| `SUBJECT_NOT_PERMANENT`, `SUBJECT_MISSING`                     | [The NameID is not usable](#saml-20)                                    |
| `WEAK_ALGORITHM`, `ENCRYPTED_ASSERTION`                        | Settings of the provider that are not supported                         |
| `NOT_RECENT`                                                   | The application wanted a new sign-in, and the provider did not show one |
| `BROWSER_OR_REQUEST_UNKNOWN`                                   | It took too long, or came back to another browser                       |

Tokens, codes, assertions, secrets, `state`, nonces, email addresses and subjects are in neither the audit log nor the other logs. A test for each protocol looks for them.

## Configuring a provider

### OpenID Connect

1. Create a draft:

   ```
   POST /api/v1/organizations/:organizationId/sso-connections
   { "name": "Acme Okta", "providerType": "OKTA", "oidc": {} }
   ```

2. At the provider, register a web application for the authorization code flow, with `oidc.redirectUri` from the answer as its redirect address.
3. Enter what the provider shows:

   ```
   PATCH …/sso-connections/:connectionId
   { "oidc": { "issuer": "https://acme.okta.com", "clientId": "0oa…", "clientSecret": "…" } }
   ```

4. `POST …/test`, then `POST …/activate`.
5. `PATCH …/sso-policy` with `{ "defaultConnectionId": "…" }`, or let a [domain](#domains) lead to it.
6. Link end users, or set `createsEndUsers`.

| Provider         | `issuer`                                             | Note                                                                                             |
| ---------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Entra ID         | `https://login.microsoftonline.com/<tenant ID>/v2.0` | `sub` differs for each application at Entra ID. Changing the client ID there changes everyone's  |
| Okta             | `https://<company>.okta.com`                         | Or that of a custom authorization server                                                         |
| Google Workspace | `https://accounts.google.com`                        | Use an _internal_ application. Otherwise every Google account can sign in with `createsEndUsers` |

These values come from the documentation of the providers and [were not tried](#what-was-tested).

### SAML 2.0

1. Create a draft with `"saml": {}`.
2. Give the provider the document from `GET …/metadata`, or enter `saml.entityId` and `saml.acsUrl` by hand. Let it sign the **assertion**, with SHA-256, not encrypt it, and not require signed requests.
3. Import its metadata, and say where the email address is:

   ```
   PATCH …/sso-connections/:connectionId
   {
     "saml": { "metadataXml": "<md:EntityDescriptor …>" },
     "attributeMapping": { "email": "mail", "name": "displayName" }
   }
   ```

4. Continue as above, from step 4.

**The identifier of a person must never change or pass to someone else.** Use a NameID of the format `persistent`. The formats `transient` and `emailAddress`, and anything that looks like an address, are refused. If the provider can send nothing else as NameID, name an attribute with a permanent ID, such as an employee number, in `saml.subjectAttribute`.

The metadata is read once, when it is sent. IdentityHub does not fetch it from an address, and does not verify a signature on it. The administrator who sends it vouches for it.

## Trying it locally

Providers on `http://` or private addresses are refused, unless `SSO_ALLOW_LOCAL_PROVIDERS=true` is set in `apps/api/.env`. The API does not start with it in production.

[Keycloak](https://www.keycloak.org) is a provider for both protocols:

```
docker run --rm -p 127.0.0.1:8081:8080 \
  -e KC_BOOTSTRAP_ADMIN_USERNAME=admin -e KC_BOOTSTRAP_ADMIN_PASSWORD=<password> \
  quay.io/keycloak/keycloak:26.4 start-dev
```

Open <http://127.0.0.1:8081>, and create a realm and a user with an email address. Use `127.0.0.1` everywhere, not `localhost`: the issuer must match exactly, and it makes the provider another site for the browser, as a real one is.

- **OpenID Connect:** create a client with client authentication and `oidc.redirectUri`. The issuer is `http://127.0.0.1:8081/realms/<realm>`.
- **SAML:** import the document from `GET …/metadata` as a client. Turn on _Sign assertions_ and _Force name ID format_ with `persistent`, turn off _Client signature required_, and add mappers for the email address and name. The metadata of Keycloak is at `/realms/<realm>/protocol/saml/descriptor`.

The automated tests bring providers of their own, which really sign: `npm run test:integration -- sso`.

### What was tested

| Provider                                        | OpenID Connect | SAML 2.0 |
| ----------------------------------------------- | -------------- | -------- |
| Those of the automated tests                    | Yes            | Yes      |
| Keycloak 26.4, in a browser, outside the suite  | Yes            | Yes      |
| Entra ID, Okta, Google Workspace, and any other | **No**         | **No**   |

No conformance suite was run for either protocol. Try each product with a test organization before relying on it.

## Limitations

- **Signing in starts at the application.** Tiles in the portal of a provider do not work with SAML. Let them open the application instead.
- **No single logout**, in either protocol, and no back-channel logout.
- **SAML:** requests are not signed, assertions cannot be encrypted, and certificates must be RSA. Only a response is accepted whose assertion itself is signed. `HTTP-Artifact` is not supported.
- **OpenID Connect:** no `private_key_jwt`, no encrypted ID tokens, and one issuer for each connection.
- **`SessionNotOnOrAfter` is checked when signing in**, but does not shorten the session.
- **A domain is verified once**, and not again later. Remove it when it is sold.
- **The requirement covers the whole organization**, not single applications or domains, and has no exceptions.
- **"Use another account" ends the sign-in at IdentityHub, not at the provider**, which may sign the same person in again.
- **Someone removed at the provider keeps their session here** until it ends. Automatic removal needs SCIM.
- **A sign-in counts for one application.** At the next one the person continues with a click, usually without typing anything.
- **At most** 20 connections and 50 domains for each organization, and 5 certificates for each connection.

Administrators set all of this up through the API or in the [dashboard](dashboard-architecture.md#pages).
