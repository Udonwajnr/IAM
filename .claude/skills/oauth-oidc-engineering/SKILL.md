---
name: oauth-oidc-engineering
description: Requirements for implementing OAuth 2.0 and OpenID Connect as an authorization server or client. Use when working on authorization, token, consent, discovery, JWKS, userinfo, introspection, revocation or logout endpoints, client registration, PKCE, scopes, ID tokens, access tokens, refresh tokens or social login.
---

# OAuth and OIDC engineering

Implement what the specifications say. Read the relevant section before writing an endpoint, and cite it in the test name or a short comment where behavior would otherwise look arbitrary. Use `iam-security` alongside this skill.

## Specifications

| Need                               | Specification                                   |
| ---------------------------------- | ----------------------------------------------- |
| Core framework, error formats      | RFC 6749                                        |
| Bearer token use                   | RFC 6750                                        |
| **Security best current practice** | **RFC 9700, which overrides RFC 6749**          |
| PKCE                               | RFC 7636                                        |
| ID tokens, UserInfo                | OpenID Connect Core 1.0                         |
| OIDC discovery                     | OpenID Connect Discovery 1.0                    |
| Server metadata                    | RFC 8414                                        |
| Issuer in authorization response   | RFC 9207                                        |
| JWT access tokens                  | RFC 9068                                        |
| JWT, JWS, JWK                      | RFC 7519, 7515, 7517, and RFC 8725 for security |
| Revocation, introspection          | RFC 7009, RFC 7662                              |
| Audience restriction               | RFC 8707                                        |
| Native apps, device flow           | RFC 8252, RFC 8628                              |
| Sender-constrained tokens          | RFC 9449 (DPoP), RFC 8705 (mTLS)                |
| Pushed authorization requests      | RFC 9126                                        |
| Dynamic registration               | RFC 7591                                        |
| Logout                             | OIDC RP-Initiated and Back-Channel Logout       |

OAuth 2.1 consolidates these rules. Check whether it is still a draft before citing it as a standard.

## Supported grants

- Authorization code with PKCE, client credentials, refresh token. Device authorization only when a phase asks for it.
- **Never implement** the implicit grant or the resource owner password grant.

## Authorization endpoint

Validate in this order, because it decides where errors may go:

1. `client_id` exists and is active.
2. `redirect_uri` **exactly matches** a registered value by string comparison. No wildcards, prefixes or normalization. The only exception is the port of a loopback IP redirect for native apps (RFC 8252 section 7.3).
3. If either fails, show an error page. **Never redirect.** Redirecting here creates an open redirector.
4. Every later error is returned to the redirect URI with `error` and the original `state`.

Also:

- Require PKCE from every client, public and confidential, with `S256` only. Reject `plain`.
- Return `iss` in the response (RFC 9207), and advertise it in metadata.
- Honor `prompt`, `max_age` and `nonce`. `prompt=none` must never show an interface.
- Redirect with 303 after a form post, never 307, which would resend credentials.
- Consent and sign-in pages must refuse framing.
- Do not accept repeated parameters.

## Authorization codes

- High-entropy, stored hashed, valid for 60 seconds or less, single use, consumed atomically.
- Bound to client, redirect URI, PKCE challenge, user, scope, nonce and authentication time. Verify all of them at exchange.
- If a code is used twice, deny the request and revoke the tokens issued from it.

## Token endpoint

- Accept `POST` with `application/x-www-form-urlencoded` only. Never read credentials from the query string.
- Authenticate confidential clients with `client_secret_basic`, `client_secret_post` or `private_key_jwt`. Reject more than one method in a request. Basic credentials are form-encoded before base64.
- Send `Cache-Control: no-store` on every response.
- Errors use the RFC 6749 section 5.2 shape, **not** the IdentityHub envelope: `{ "error": "invalid_grant", "error_description": "..." }`. Status 400, or 401 with `WWW-Authenticate` for a failed `Authorization` header.
- Use `invalid_grant` for expired, reused, mismatched and unknown codes alike. Log the precise reason, do not return it.

## Tokens

**Access tokens** live for minutes (15 is a reasonable default). If they are JWTs, follow RFC 9068: `typ` of `at+jwt`, with `iss`, `sub`, `aud`, `exp`, `iat`, `jti` and `client_id`. The audience is the API, never the client.

**ID tokens** tell the client who signed in. The audience is the client ID. Include `nonce` when it was sent, and `auth_time` when `max_age` was requested. An ID token is never accepted as an API credential.

**Refresh tokens** are opaque, stored hashed and bound to the client. Rotate them for public clients on every use. Reuse of a rotated token revokes the whole family. Enforce an absolute lifetime. A refresh cannot widen scope.

`sub` is stable, never reassigned and not an email address.

## Verifying JWTs

- Pass an explicit allowlist of algorithms. Never take the algorithm from the token, and never accept `none`.
- Check signature, `iss`, `aud`, `exp`, `nbf` and `typ`. Allow about 60 seconds of clock skew at most.
- Choose keys by `kid` from a trusted JWKS. Ignore `jku`, `x5u` and embedded `jwk` headers.

## Keys and discovery

- Sign with asymmetric keys: RS256 for interoperability (OIDC requires support for it), ES256 or EdDSA as options. Never sign with a client-shared secret.
- Rotate in overlap: publish the new key, wait for caches to expire, start signing with it, and retire the old key once its last token has expired.
- The JWKS endpoint exposes public members only. Test that `d`, `p` and `q` are absent.
- `issuer` is an exact string, identical in metadata and tokens. Per-tenant issuers must not accept each other's tokens.
- Metadata lists only what works.

## Acting as a client (social and enterprise login)

- Send `state`, `nonce` and PKCE, bound to the browser session, single use.
- Check `iss` to prevent mix-up attacks between providers.
- Identify the external account by `iss` and `sub`, never by email. Link by email only when the provider is authoritative for the domain and marks it verified, or the user proves control of both accounts.

## Testing expectations

For each endpoint, test the specification's rejections as well as success: altered redirect URI, wrong or missing verifier, `plain` method, reused code, code from another client, reused refresh token, widened scope, wrong audience, wrong issuer, expired token, altered algorithm. Run two exchanges of one code concurrently and assert that exactly one succeeds. Before claiming conformance, run the OpenID Foundation conformance suite.

## Common mistakes

- Matching redirect URIs with `startsWith` or by parsed host.
- Redirecting when the redirect URI itself is invalid.
- Treating OAuth access as proof of identity. That is what OIDC is for.
- Treating scopes as user permissions. A scope limits the client; the user's own permissions still apply.
- Allowing browser clients to hold a client secret.
- Enabling CORS on the authorization endpoint. It is for navigation. Token, JWKS, discovery and UserInfo may need it.
