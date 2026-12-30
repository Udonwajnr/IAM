# Multi-factor authentication

How a second factor is set up, asked for, required and recovered. It builds on [sign-in](authentication-architecture.md), [sessions](session-and-token-management.md), [OpenID Connect](oidc-architecture.md) and [single sign-on](sso-architecture.md).

The endpoints and their parameters are described in full by the API itself, at <http://localhost:4000/api/docs>.

## Overview

| Method                         | Status        | Proves                                                                      |
| ------------------------------ | ------------- | --------------------------------------------------------------------------- |
| Authenticator app (TOTP)       | Works         | Possession of the device with the secret                                    |
| Recovery codes                 | Work          | Possession of a list that was shown once. For when the app is lost          |
| Factor of an identity provider | Works         | What a [trusted provider](#identity-providers) states about its own sign-in |
| Passkeys and security keys     | **Not built** | See [what they need](#passkeys-and-security-keys)                           |
| Codes by SMS or email          | Not planned   | They can be intercepted, and email is often what the attacker already has   |

**Codes can be phished.** A fake page can ask for one and use it at once. A second factor stops stolen and guessed passwords, not that. Nothing in IdentityHub calls these methods phishing-resistant.

Four rules hold everywhere:

1. **No session exists before the second factor.** After the password there is only a [challenge](#challenges), which opens nothing but the next step.
2. **Whoever has a second factor is always asked for it** when signing in, whether or not a policy requires one.
3. **What a session has shown comes from its own record**, never from the client, a token or the fact that a factor is set up.
4. **A check that cannot be made is refused.** See [when something is down](#when-something-is-down).

## Two separate systems

Administrators (`User`) and end users (`EndUser`) use the same rules, and share no data.

|                 | Control plane                                                    | Data plane                                                                                                                                |
| --------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Belongs to      | One `User`, everywhere                                           | One `EndUser`, and so one organization                                                                                                    |
| Tables          | `user_mfa_factors`, `user_recovery_codes`, `user_mfa_challenges` | `end_user_mfa_factors`, `end_user_recovery_codes`, `end_user_mfa_challenges`                                                              |
| Endpoints       | `/api/v1/auth/mfa/…`                                             | `/api/v1/organizations/:organizationId/applications/:applicationId/auth/mfa/…`, and the [sign-in page](oauth2-architecture.md#signing-in) |
| Name in the app | IdentityHub                                                      | The name of the organization                                                                                                              |
| Required by     | Any organization that the person belongs to                      | The organization, or the application                                                                                                      |

- **There is no table for "a person of either kind".** Foreign keys make it impossible that a factor belongs to both, or to an end user of another organization.
- **The services are built twice**, once for each kind, from the descriptions in `mfa-domains.js`. An instance only has the repository of its own kind. A query without a complete owner throws instead of finding more.
- **An end user has one factor for all applications of the organization**, as with the password.

## Architecture

Everything is in `apps/api/src/modules/mfa`:

| File                                       | Content                                              |
| ------------------------------------------ | ---------------------------------------------------- |
| `totp.js`, `recovery-codes.js`             | The two kinds of codes                               |
| `factor-verification.js`                   | Checking a code, counting failures and waiting times |
| `enrollment.js`                            | Setting up an authenticator                          |
| `challenges.js`                            | The state between two steps                          |
| `mfa-sign-in.service.js`                   | The step after the first factor                      |
| `step-up.service.js`                       | Proving it again, and managing one's own factor      |
| `mfa-policy.service.js`, `….repository.js` | Who must have one                                    |
| `assurance.js`                             | Levels, and their names for clients                  |
| `mfa-domains.js`                           | What differs between administrators and end users    |

Codes are computed by [`otpauth`](https://www.npmjs.com/package/otpauth), and QR codes drawn by [`uqr`](https://www.npmjs.com/package/uqr) on the server, so the secret reaches no other service.

## Authenticator apps

```mermaid
sequenceDiagram
    actor Person
    participant App as Authenticator app
    participant API
    participant DB as PostgreSQL

    Person->>API: POST …/mfa/enroll/totp
    API->>DB: Did this session prove who it is in the last 10 minutes?
    alt No
        API-->>Person: 403 STEP_UP_REQUIRED
    end
    API->>API: Make a secret of 160 bits and encrypt it
    API->>DB: Store it as PENDING, instead of an earlier pending one
    API-->>Person: 201 with secret, address and QR code
    Person->>App: Scan
    App-->>Person: Code
    Person->>API: POST …/mfa/enroll/totp/verify (code)
    API->>DB: Lock the account and the pending factor
    alt Wrong code
        API->>DB: Count it. After 10, or 15 minutes, start again
        API-->>Person: 401 INVALID_MFA_CODE
    else Right code
        API->>DB: Disable the old factor, activate this one
        API->>DB: Replace the recovery codes, end the other sessions, audit
        API-->>Person: 200 with the recovery codes, this once
    end
```

- **RFC 6238 with the values that every app supports:** SHA-1, 6 digits, 30 seconds. Some apps ignore other values and then show codes that never work. SHA-1 is not a weakness here, because HMAC does not depend on resistance to collisions.
- **One step early or late is accepted**, so a code works for about 90 seconds.
- **A code works once.** The step of the last one is stored, and only later steps count. The factor is locked meanwhile, so of two requests with the same code one is refused. That includes the code used for the setup.
- **A pending factor changes nothing.** The old one stays in use until the new one has shown a code. A setup that was never finished cannot lock anyone out.
- **The secret is returned once**, by the request that creates it, with `Cache-Control: no-store`. No other endpoint has it. A disabled factor loses it, and the database enforces that.

### Encryption and keys

The server must be able to read the secrets, so they are encrypted and not hashed: AES-256-GCM from Node.js, in `lib/secret-box.js`, which also protects [client secrets of identity providers](sso-architecture.md#secrets-keys-and-certificates).

```
v1.<key ID>.<nonce>.<tag>.<ciphertext>
```

- **The key is in the environment**, never in the database or the repository. A copy of the database alone reveals no secret.
- **Every encryption uses a new random nonce** of 96 bits.
- **The value names its key**, so several can be in use while one is replaced.
- **It is tied to its account.** The kind of account, the owner and the ID of the factor are authenticated with it. A value copied to another row, or from an administrator to an end user, cannot be read.

**To replace `SECRET_ENCRYPTION_KEY`:**

1. Generate one with `npm run keys:generate`. Set it, and put the old one in `SECRET_ENCRYPTION_PREVIOUS_KEYS`. Deploy everywhere. With several processes, first add the new key to the previous keys everywhere, so that each can read what another writes.
2. Run `npm run secrets:reencrypt`. It covers authenticators and identity providers, reports how many it encrypted, and fails if one could not be read. It can run again, and beside running servers.
3. Remove the old key from the list, and deploy.

If the key **leaked together with a copy of the database**, replacing it is not enough: the secrets are known. Everyone must set up a new authenticator. If it is **lost**, codes from apps stop working. Recovery codes still work, because they need no key, and otherwise a [reset](#when-everything-is-lost).

**In production**, take the key from a secret manager or KMS, let only the API process read it, use a different one in each environment, back it up apart from the database, and replace it on a schedule and when someone with access leaves.

## Recovery codes

| Step        | What happens                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------- |
| Creating    | 10 codes (`MFA_RECOVERY_CODE_COUNT`) such as `k3f9-0xtm-7q2d-w8ha`, with 80 random bits each                        |
| Showing     | Once, in the answer to the setup or to `…/recovery-codes/regenerate`                                                |
| Storing     | SHA-256 digest. A slow hash is for values that can be guessed, which 80 random bits cannot                          |
| Using       | Instead of a code from the app. One conditional `UPDATE` marks it as used, so only one of several requests succeeds |
| Replacing   | Deletes all earlier ones, used or not. Needs a recent proof                                                         |
| Running out | `GET …/factors` says how many are left. Nothing else changes                                                        |

- **Using one does not switch off the second factor.** The next sign-in asks again.
- **Capital letters, spaces and dashes do not matter**, and `O`, `I` and `L` count as the digits they look like.
- **The answer to a wrong one says nothing more.** Unknown, used, or right but for another account all give `401 INVALID_MFA_CODE`.
- **On the sign-in page they are a step of their own.** The client gets its authorization code, which lives for 60 seconds, only after the person has confirmed that they saved them. Reloading that page does not show them again.

## Challenges

A challenge is the state between two steps: _the password was right, and the code is missing_.

```mermaid
stateDiagram-v2
    [*] --> Open: First factor, or step-up asked for
    Open --> Open: Wrong code, up to 4 times
    Open --> Used: Right code, together with the session
    Open --> Ended: 5th wrong code
    Open --> Ended: 5 minutes, or 15 for a setup
    Open --> Ended: Password changed, account suspended
    Used --> [*]
    Ended --> [*]
```

| Purpose      | After                                               | Bound to                                                       | Ends in                    |
| ------------ | --------------------------------------------------- | -------------------------------------------------------------- | -------------------------- |
| `SIGN_IN`    | The first factor, with a second one                 | The account, and for end users application and kind of session | A new session              |
| `ENROLLMENT` | The first factor, where one is required and missing | The same                                                       | A factor and a new session |
| `STEP_UP`    | A request from a session                            | That session                                                   | The same session, raised   |

- **It is kept in PostgreSQL**, and not in Redis. Using it up, counting the code and creating the session are one transaction. No outage and no two requests at once can skip or repeat a part.
- **The client holds a random token**, `ihub_mfa_…`, and the database its digest. On the sign-in page there is none: the pending request, which belongs to one browser, names the challenge.
- **It is not an access token.** Endpoints refuse it like any unknown text.
- **It remembers how and when the first factor was given.** The session gets these values, so the time spent on the second factor does not make the sign-in look newer.
- **The account is checked again** when it is used: still active, single sign-on not required meanwhile, connection not disabled.

## Signing in

```mermaid
sequenceDiagram
    actor Person
    participant API
    participant Redis
    participant DB as PostgreSQL

    Person->>API: POST …/auth/login (email, password)
    API->>Redis: Count the attempt
    API->>API: Verify the password, as without a second factor
    API->>DB: Lock the account. Has it a factor? Does a policy require one?
    alt Neither
        API->>DB: Create the session
        API-->>Person: 200 with tokens
    else Has a factor
        API->>DB: Create a SIGN_IN challenge
        API-->>Person: 200 with mfa.step VERIFY and the challenge, no tokens
        Person->>API: POST …/mfa/challenge/verify (challenge, code)
        API->>Redis: Count the attempt
        API->>DB: Lock account, challenge and factor
        alt Wrong, used or waiting
            API->>DB: Count it, audit mfa_failed
            API-->>Person: 401, or 429 with Retry-After
        else Right
            API->>DB: Use up code and challenge, create the session, audit
            API-->>Person: 200 with tokens
        end
    else Required, but none is set up
        API->>DB: Create an ENROLLMENT challenge
        API-->>Person: 200 with mfa.step ENROLL and the challenge, no tokens
        Note over Person,API: …/mfa/challenge/setup, then …/setup/verify,<br/>which starts the session and returns the recovery codes
    end
```

**A new session begins only at the end**, with new tokens. Nothing that existed before the second factor becomes a session, so there is nothing to fix in advance. On the sign-in page the cookie is new too.

**With a recovery code** only the check differs:

```mermaid
sequenceDiagram
    actor Person
    participant API
    participant DB as PostgreSQL

    Person->>API: POST …/mfa/challenge/verify (challenge, recoveryCode)
    API->>API: Unify the spelling and compute the digest
    API->>DB: Lock account, challenge and factor
    alt The factor waits after wrong codes
        API-->>Person: 429 with Retry-After, whether or not the code is right
    end
    API->>DB: UPDATE … SET used_at WHERE owner, digest and used_at IS NULL
    alt No row changed: unknown, used, or of someone else
        API->>DB: Count it on factor and challenge, audit mfa_failed
        API-->>Person: 401 INVALID_MFA_CODE
    else One row changed
        API->>DB: Use up the challenge, create the session
        API->>DB: Audit login_succeeded with secondFactor RECOVERY_CODE
        API-->>Person: 200 with tokens
    end
    Note over Person,DB: The authenticator stays required at the next sign-in
```

**Someone who only knows the password** of an account without a second factor can set one up when a policy asks for it. This is a property of every setup at sign-in. Let people set it up during a [grace period](#policies), before it is required, and look for `mfa_enrolled` events that nobody expects.

## Policies

`GET` and `PUT` on two addresses under `/api/v1/organizations/:organizationId`:

| Address                                   | Says                             |
| ----------------------------------------- | -------------------------------- |
| `/mfa-policy`                             | What members need, and end users |
| `/applications/:applicationId/mfa-policy` | What end users need there        |

```json
{
  "members": { "requirement": "ADMINISTRATORS", "graceEndsAt": null },
  "endUsers": { "requirement": "REQUIRED", "graceEndsAt": "2027-02-01T00:00:00Z" }
}
```

| Requirement      | For       | Meaning                                                                 |
| ---------------- | --------- | ----------------------------------------------------------------------- |
| `OPTIONAL`       | Both      | The default. People can still set one up, and are then always asked     |
| `ADMINISTRATORS` | Members   | Everyone with a permission that changes something, through any role     |
| `EVERYONE`       | Members   | All members                                                             |
| `REQUIRED`       | End users | Everyone who signs in to the application, or to any of the organization |

"Administrators of the organization must have a second factor" is `ADMINISTRATORS` without a date. There is no setting for all of IdentityHub: administrators belong to organizations.

### Which rule wins

**The strictest one, always.**

- For end users, the rule of the organization and that of the application are combined. If either requires a second factor, it is required. If both have a date, the earlier one counts.
- **An application can add, and never take away.** `OPTIONAL` there means "nothing extra". The answer has `effective`, which is what applies.
- For members, one organization that requires it is enough, because a session is for the person and all their organizations.
- **A grace period** of up to 90 days gives people time. Until then nobody is asked who has no factor.

`PUT` replaces the policy as a whole, so nothing in it can be left out unnoticed.

### What happens to people who are signed in

| Change                                                | Takes effect                                                                |
| ----------------------------------------------------- | --------------------------------------------------------------------------- |
| A requirement in force at once                        | At once: sessions without a second factor end, and unused codes are deleted |
| A grace period ends                                   | At the next refresh, **within 15 minutes** (`ACCESS_TOKEN_TTL_SECONDS`)     |
| A member gets a role that makes them an administrator | The same                                                                    |
| Someone signs in just while it is being changed       | The same, for members                                                       |

Refreshing ends such a session with the reason `MFA_REQUIRED`. A sign-in on the page without a second factor stops counting immediately in every case.

### Who may change it

| Permission            | Owner | Administrator | Security administrator |
| --------------------- | ----- | ------------- | ---------------------- |
| `mfa-policy:read`     | Yes   | Yes           | Yes                    |
| `mfa-policy:update`   | Yes   | Yes           |                        |
| `end-users:reset-mfa` | Yes   | Yes           |                        |

- **It uses the existing [authorization](authorization-architecture.md).** Policies of the kind in [ABAC](abac-architecture.md) can also deny `end-users:reset-mfa` for certain end users.
- **Changing it needs a [recent proof](#step-up).**
- **Whoever requires it of members must have a second factor**, or gets `409 MFA_NOT_SET_UP`. This shows that it works for them, and that they do not lock themselves out.
- Every change is in the audit log, with both values and the number of sessions that ended.

## Step-up

A session lasts for hours. Before something sensitive, the person proves again who they are.

```mermaid
sequenceDiagram
    actor Person
    participant Client
    participant API
    participant DB as PostgreSQL

    Client->>API: PUT …/mfa-policy
    API->>DB: Permission? Then: proof in the last 10 minutes?
    API-->>Client: 403 STEP_UP_REQUIRED. Nothing was done
    Client->>API: POST …/mfa/step-up
    API->>DB: Create a challenge for this session
    API-->>Client: 201 with the challenge and what can answer it
    Client->>Person: Ask
    Person->>Client: Code
    Client->>API: POST …/mfa/step-up/verify
    API->>DB: Lock account, session, challenge and factor
    API->>DB: Use up code and challenge, raise the session, audit
    API-->>Client: 200 with validUntil
    Client->>API: PUT …/mfa-policy, the same request again
    API->>DB: Proof found. Do it, once
    API-->>Client: 200
```

- **Nothing happens twice.** The check comes before the operation, and nothing is stored to be run later. The client sends the request again, and that is the first time it is carried out.
- **With a second factor, only that counts.** Without one it is the password.
- **The session is raised in place**, and only the one that asked. Its ID is an identifier and not a credential, and its tokens do not change hands, so there is nothing to fix or steal by keeping it.
- **A client cannot claim it.** Extra fields such as `mfaVerified` are refused, and claims in tokens are not used.

Asked for before: managing one's own second factor, for both kinds of accounts, and for members `mfa-policy:update`, `end-users:reset-mfa`, `sso-connections:create` and `:manage`, `sso-policy:update`, `domains:manage`, `applications:manage-secrets` and `organizations:deactivate`. The list is `STEP_UP_PERMISSIONS` in [require-permission.js](../apps/api/src/modules/authorization/require-permission.js).

### Assurance levels

| Level    | Meaning                                    | `acr` for clients                   |
| -------- | ------------------------------------------ | ----------------------------------- |
| `LOW`    | One factor                                 | `urn:identityhub:acr:single-factor` |
| `MEDIUM` | Two, checked here or by a trusted provider | `urn:identityhub:acr:mfa`           |

**There is no `HIGH`.** It would stand for a method that cannot be phished, and there is none yet. The level comes from `mfa_verified_at` of the session, and is shown in the list of sessions.

## OpenID Connect and OAuth

| Claim       | Value                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------ |
| `amr`       | What was **used**: `pwd`, then `otp` and `mfa` for an app, or `mfa` for a recovery code. Never what is only set up |
| `acr`       | One of the two values above. Missing if nothing is known about the sign-in                                         |
| `auth_time` | When the **first** factor was given. Neither the second one nor refreshing changes it                              |

- **`acr_values`** with `urn:identityhub:acr:mfa` asks for a second factor, whatever the policy says. Someone who signed in with less is asked again, or sets one up. The values are in order of preference: the first known one decides, and unknown ones are ignored. With `prompt=none` the answer is `login_required`.
- **It works for plain OAuth too** (RFC 9470). Introspection returns `acr` and `auth_time`, so an API can ask for more.
- **`max_age` counts from the first factor.** A new sign-in then asks for both.
- **Check `acr` yourself.** Core makes `acr_values` a voluntary request, and a parameter in the browser can be changed.
- **Existing clients keep working.** Tokens have one more claim, `acr`, which [must be ignored](https://openid.net/specs/openid-connect-core-1_0.html#IDToken) where it is unknown. Where nobody has a second factor and no policy asks for one, nothing else is different.

## Identity providers

**Single sign-on is not a second factor by itself.** Many providers accept a password alone, and the same value means different things at different ones. So a provider's word counts only where an administrator has listed it:

| Setting of the connection | Compared with                           |
| ------------------------- | --------------------------------------- |
| `oidc.trustedMfaMethods`  | Each value of `amr` in the ID token     |
| `oidc.trustedMfaContexts` | `acr` in the ID token                   |
| `saml.trustedMfaContexts` | `AuthnContextClassRef` in the assertion |

```mermaid
sequenceDiagram
    actor Person
    participant API as IdentityHub
    participant IdP as Identity provider
    participant DB as PostgreSQL

    API->>IdP: Authentication request
    Person->>IdP: Signs in, in its way
    IdP-->>API: ID token or assertion
    API->>API: Verify signature, issuer, audience, times and nonce
    API->>DB: Lock the organization and load the connection as it is now
    alt A listed value is in the verified answer
        API->>DB: Session with the provider as the source of the second factor
        API-->>Person: On to the application, with acr mfa
    else No listed value, and a factor exists here or is required
        API->>DB: Challenge, with the time and methods of the provider
        API-->>Person: Code, or setup, at IdentityHub
        Person->>API: Code
        API->>DB: Session with IdentityHub as the source
        API-->>Person: On to the application, with acr mfa
    else No listed value, and nothing asks for a second factor
        API->>DB: Session with one factor
        API-->>Person: On to the application, without mfa in amr
    end
```

- **The lists are empty at first.** Only exact values count, from an answer whose signature was verified. Nothing is guessed from the name of the provider.
- **Values that state one factor cannot be listed**, such as `pwd`, or the SAML classes for passwords and `unspecified`.
- **`mfa` from a provider that is not trusted is left out** of what applications see. They read it as a promise of IdentityHub.
- **Changing the lists** needs `sso-connections:manage` and a recent proof, and is audited. Sessions keep what they had.
- **What trust means:** the organization answers for its provider. If the provider sends `mfa` without checking, IdentityHub cannot notice. Before listing a value, sign in without a second factor and see that it is missing.

## Recovering an account

| Situation                         | Way                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------- |
| New phone, old one still works    | Set up the new one. It replaces the old one, also where a policy requires one |
| App lost, recovery codes there    | Sign in with a code, then set up a new app                                    |
| End user has lost everything      | An administrator removes the factor                                           |
| Administrator has lost everything | An operator removes it on the server                                          |

**Removing one's own factor** needs a recent proof with that factor. Where a policy requires one, it is refused with `409 MFA_REQUIRED_BY_POLICY`, and replacing it is the way.

**Setting up, replacing and removing end all other sessions** (`MFA_CHANGED`), because someone else may be in one.

### When everything is lost

**End users:** `POST …/end-users/:endUserId/reset-mfa`. It needs its own permission, no policy that denies it, and a recent proof by the administrator. It removes factor and recovery codes, ends every session, and is recorded with the administrator as the actor. The password stays, and if a policy requires a second factor, the next sign-in begins with setting one up.

**Administrators:** `npm run user:reset-mfa -- --email you@example.com`, by an operator with access to the server. Administrators of an organization cannot do this for a member: the account also opens other organizations, whose policies they do not decide.

**Before either, make sure who is asking**, over a way that was known before: in person, a call to a number on file, or their manager. Not by a reply to the email address in the request. IdentityHub cannot check this step, and it is where attackers try. Nobody can reset a second factor by email alone, on purpose.

**What is missing:** no request form, no second administrator who must agree, no waiting time with a notice to the owner. The last two need email delivery. Until then, limit `end-users:reset-mfa` to few people, and watch for `mfa_reset` events.

## Limits and security

| Limit                                  | Value                                                                | Kept in    |
| -------------------------------------- | -------------------------------------------------------------------- | ---------- |
| Wrong codes in a row, for a factor     | 4 are free. From the 5th, wait 30 seconds, doubling up to 15 minutes | PostgreSQL |
| Wrong codes for a challenge            | 5, then start again                                                  | PostgreSQL |
| Wrong codes for a setup                | 10, then a new secret                                                | PostgreSQL |
| Answering a challenge, by address      | As for [login](authentication-architecture.md#rate-limits)           | Redis      |
| Answering a challenge, by challenge    | 10 in 15 minutes from one address, 100 an hour                       | Redis      |
| Managing one's own factor, and step-up | 30 in 15 minutes for each account                                    | Redis      |

**All codes count together**, from apps and recovery codes, at sign-in and step-up. The count survives a new sign-in, and only a right code clears it. At the longest wait an attacker gets 4 tries an hour. With three codes valid at a time, a 6-digit code would take more than six years to reach even odds. And they need the password first.

**The wait can be abused** by someone who knows the password, to keep the owner out. `mfa_failed` events that the owner did not cause mean that the password is known. Changing it stops the attempts, and ends open challenges.

| Attack                                                 | Defense                                                                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Using a stolen password                                | No session without the second factor                                                                                                        |
| Guessing codes                                         | The limits above, in the same transaction as the check                                                                                      |
| Using a code again, or twice at once                   | The step is stored, and the factor is locked                                                                                                |
| Using a challenge again, elsewhere or for someone else | Used up with the session. Bound to account, application, kind of session, and for step-up session                                           |
| Skipping the step with the challenge as a token        | It is no access token, and no endpoint takes it as one                                                                                      |
| Replacing the factor with only the password            | A setup at sign-in is refused where a factor exists                                                                                         |
| Changing the factor in a stolen session                | A recent proof, with that factor. All other sessions end                                                                                    |
| Reading secrets in a stolen database                   | Encrypted, with the key elsewhere. Recovery codes and challenges are digests                                                                |
| Moving a secret to one's own account                   | It is tied to its owner                                                                                                                     |
| A provider that claims too much                        | Only listed values count                                                                                                                    |
| Weakening the rule in an application                   | The strictest rule wins                                                                                                                     |
| Having the factor removed by an administrator          | Permission, recent proof, audit, and all sessions end                                                                                       |
| Forged requests from another site                      | [As for sessions](session-and-token-management.md#security-considerations): `Origin`, `SameSite`, and no cookie for the API of applications |

### When something is down

| Down                        | Then                                                                                                            |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Redis                       | Codes, setups and step-ups answer 503, because attempts could not be counted. People who are signed in continue |
| PostgreSQL                  | Everything is refused                                                                                           |
| The encryption key is wrong | Codes from apps give 500, without a reason. Recovery codes work                                                 |

Nothing is let through in any of these cases.

### Audit events

With `user.` or `end_user.` in front:

| Event                                                    | When                            | Details                                   |
| -------------------------------------------------------- | ------------------------------- | ----------------------------------------- |
| `mfa_challenged`                                         | The first factor was right      | Purpose                                   |
| `mfa_failed`                                             | A code was refused              | `WRONG_CODE`, `LOCKED` or `NO_FACTOR`     |
| `login_succeeded`                                        | Signed in                       | `secondFactor`: `TOTP` or `RECOVERY_CODE` |
| `mfa_enrollment_started`, `mfa_enrolled`                 | Setting up                      | Factor, and whether it replaced one       |
| `mfa_disabled`, `mfa_recovery_codes_replaced`            | By the person                   | Sessions that ended                       |
| `mfa_reset`                                              | By an administrator or operator | Sessions that ended                       |
| `step_up_started`, `step_up_succeeded`, `step_up_failed` | Proving it again                | Session, method or reason                 |

`mfa_policy.updated` records changes of a policy. Secrets, codes, recovery codes and challenge tokens are never recorded, here or in the logs. A test uses all of them and searches both.

## Endpoints

Under `/api/v1/auth/mfa` for administrators, and under `/api/v1/organizations/:organizationId/applications/:applicationId/auth/mfa` for end users:

| Method and path                    | Needs                    | Purpose                                              |
| ---------------------------------- | ------------------------ | ---------------------------------------------------- |
| `POST /challenge/verify`           | Challenge                | Sign in with a code or recovery code                 |
| `POST /challenge/setup`            | Challenge                | Get a secret, where a factor is required and missing |
| `POST /challenge/setup/verify`     | Challenge                | Finish that, and sign in                             |
| `GET /factors`                     | Session                  | What is set up, without secrets                      |
| `POST /enroll/totp`                | Session and recent proof | Get a secret                                         |
| `POST /enroll/totp/verify`         | Session and recent proof | Finish the setup                                     |
| `DELETE /factors/:factorId`        | Session and recent proof | Remove one                                           |
| `POST /disable`                    | Session and recent proof | Remove all                                           |
| `POST /recovery-codes/regenerate`  | Session and recent proof | Replace the recovery codes                           |
| `POST /step-up`, `/step-up/verify` | Session                  | Prove it again                                       |

The sign-in page uses `/oauth/interactions/:id/mfa`, `/mfa-setup`, `/mfa-setup/verify` and `/continue`.

## Configuration

| Variable                          | Required | Default | Purpose                                                                   |
| --------------------------------- | -------- | ------- | ------------------------------------------------------------------------- |
| `SECRET_ENCRYPTION_KEY`           | Yes      |         | **Secret.** Encrypts the secrets of authenticators and identity providers |
| `SECRET_ENCRYPTION_PREVIOUS_KEYS` | No       | None    | **Secret.** Still decrypt, while the key is being replaced                |
| `MFA_RECOVERY_CODE_COUNT`         | No       | `10`    | From 5 to 20                                                              |

### Trying it locally

1. `npm run db:deploy`, then `npm run dev`.
2. Sign in with `POST /api/v1/auth/login`. In the API reference at <http://localhost:4000/api/docs>, "Second factor" has all requests.
3. `POST /api/v1/auth/mfa/enroll/totp` returns `qrCodeSvg`. Save it as a file, open it in a browser, and scan it with any authenticator app. Send the code to `…/enroll/totp/verify`, and keep the recovery codes.
4. Sign in again. The answer now has `mfa` instead of tokens.
5. Require it of end users with `PUT …/mfa-policy`, and open the sign-in page of an application.

If codes are always wrong, compare the clocks of phone and computer.

### In production

- **The clock of every server is synchronized.** A difference of more than 30 seconds refuses right codes.
- `https` everywhere. The API does not start without it.
- The key is kept as described [above](#encryption-and-keys).
- Redis is highly available, because nobody can sign in without it.
- Announce a requirement, give a grace period, and have at least two owners with a second factor before it ends.

## Passkeys and security keys

**Not implemented.** No endpoint, setting or claim suggests otherwise, and the database accepts `TOTP` only. They were left out because half of WebAuthn is worse than none: it needs parts that do not exist here yet.

| Part             | What it needs                                                                                                                                                                                                                                             |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Relying party ID | Decided once and never changed, because credentials are bound to a domain. IdentityHub's own for the sign-in page. For sign-in through an application's own API it would be the customer's domain, which must be verified and stored for each application |
| Library          | A maintained one, such as `@simplewebauthn/server`. No verification of attestation and assertion by hand                                                                                                                                                  |
| Data             | A new factor type, with tables for credential ID, public key, signature counter, transports, and whether it is synchronized. Several for each account, so the rule "one active factor" must change for this type                                          |
| Challenges       | The existing table, with the random challenge and expected origin added                                                                                                                                                                                   |
| Pages            | `navigator.credentials` on both sign-in pages, and in the account settings of the dashboard                                                                                                                                                               |
| Policy           | A setting for allowed methods, which only makes sense with more than one                                                                                                                                                                                  |
| Assurance        | A level above `MEDIUM`, with an `acr` value of its own and `hwk` or `swk` in `amr`, for a verified credential with user verification                                                                                                                      |
| Recovery         | Rules for losing the last passkey, so that a phishable method does not silently replace one that is not                                                                                                                                                   |

What exists carries over: domains, challenges, policies, step-up, recovery codes and audit do not depend on the kind of factor.

## Limitations

- **One authenticator for each account.** A second device needs the same secret, scanned at the same time.
- **Requirements that begin later reach signed-in people within 15 minutes**, not at once. See [above](#what-happens-to-people-who-are-signed-in).
- **A code does not say what it is for.** Someone tricked into reading one out gives it away.
- **End users manage their factor only with a direct sign-in** to the application, like [their consents](oauth2-architecture.md#limitations). People who sign in on the page, or through a provider, get to set one up when it is required.
- **Nobody is told by email** when a factor is added, removed or reset. It is in the audit log.
- **Administrators have no page for this.** The API works, and a dashboard is a later phase.
- **There is no "remember this device".** Everyone is asked at every sign-in, which on the page is once in 12 hours for each application.
- **Changing one's password would need a recent proof, but nobody can do that yet.** Only an operator sets passwords. An endpoint for it must use `requireRecent`.
- **Applications cannot ask for a step-up in the middle of a session** through the API of IdentityHub. They start an authorization request with `acr_values`, and `max_age` if it must be recent.
- **Changing roles of members does not need a recent proof.** The list was kept to what opens or closes ways in.
- **Used challenges and codes are not deleted** yet, like [ended sessions](session-and-token-management.md#known-limitations).
