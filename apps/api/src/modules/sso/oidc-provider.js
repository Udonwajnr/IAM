import * as openid from 'openid-client';
import { readOidcMethods } from './authentication-methods.js';
import { FederationError } from './federation-error.js';
import { toAuthenticationTime } from './sign-in-time.js';

const CLOCK_SKEW_SECONDS = 60;
const CONFIGURATION_LIFETIME_MS = 10 * 60 * 1000;
const MAX_CONFIGURATIONS = 500;
const TIMEOUT_SECONDS = 8;

const CLIENT_AUTHENTICATION = {
  NONE: () => openid.None(),
  CLIENT_SECRET_BASIC: (secret) => openid.ClientSecretBasic(secret),
  CLIENT_SECRET_POST: (secret) => openid.ClientSecretPost(secret),
};

const refuse = (reason, options) => {
  throw new FederationError(reason, options);
};

// The library gives a code, and says the rest in messages. Tests pin these.
const REASONS = [
  [/JWT timestamp|expiration/, 'EXPIRED'],
  [/"iss"/, 'INVALID_ISSUER'],
  [/"aud"|"azp"/, 'INVALID_AUDIENCE'],
  [/"nonce"/, 'INVALID_NONCE'],
  [/signature|verification key|JWT "alg"/, 'INVALID_SIGNATURE'],
  [/OAUTH_TIMEOUT|OAUTH_ABORT|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT/, 'PROVIDER_UNAVAILABLE'],
];

function reasonOf(err) {
  if (err instanceof openid.AuthorizationResponseError) return 'REFUSED_BY_PROVIDER';
  if (err instanceof openid.ResponseBodyError) return 'CODE_REFUSED_BY_PROVIDER';
  let text = '';
  for (let each = err; each instanceof Error; each = each.cause) {
    text += `${each.code} ${each.message}\n`;
  }
  return REASONS.find(([pattern]) => pattern.test(text))?.[1] ?? 'INVALID_RESPONSE';
}

/**
 * Signs people in through OpenID Connect providers: the authorization code flow
 * with PKCE. `openid-client`, which is certified, does the protocol. Nothing
 * here depends on which provider it is.
 *
 * @param readSecret Returns the client secret of a connection.
 * @param allowLocal For development: also providers on http.
 */
export function createOidcProvider({ serviceProvider, fetch, readSecret, allowLocal = false }) {
  const configurations = new Map();

  async function discover(connection) {
    const { issuer, clientId, clientAuthMethod } = connection;
    let configuration;
    try {
      configuration = await openid.discovery(
        new URL(issuer),
        clientId,
        { [openid.clockTolerance]: CLOCK_SKEW_SECONDS },
        CLIENT_AUTHENTICATION[clientAuthMethod](readSecret(connection)),
        {
          [openid.customFetch]: fetch,
          timeout: TIMEOUT_SECONDS,
          execute: [
            // Verifies the signature of ID tokens, which TLS alone would excuse.
            openid.enableNonRepudiationChecks,
            ...(allowLocal ? [openid.allowInsecureRequests] : []),
          ],
        },
      );
    } catch (cause) {
      return refuse('DISCOVERY_FAILED', { cause });
    }
    // Exactly, also where the library is lenient, as with the shared issuer of
    // Entra ID that stands for every tenant there is.
    if (configuration.serverMetadata().issuer !== issuer) refuse('INVALID_ISSUER');
    return configuration;
  }

  /** Kept for a while. A changed connection has another `updatedAt`. */
  async function getConfiguration(connection) {
    const version = connection.updatedAt.getTime();
    const known = configurations.get(connection.id);
    if (known?.version === version && known.expiresAt > Date.now()) return known.configuration;

    const configuration = await discover(connection);
    configurations.delete(connection.id);
    if (configurations.size >= MAX_CONFIGURATIONS) {
      configurations.delete(configurations.keys().next().value);
    }
    configurations.set(connection.id, {
      configuration,
      version,
      expiresAt: Date.now() + CONFIGURATION_LIFETIME_MS,
    });
    return configuration;
  }

  return {
    discover,

    /** Whether the provider publishes a key that can verify a signature. */
    async hasSigningKeys({ jwks_uri: uri }) {
      try {
        const { keys } = await (await fetch(uri)).json();
        return keys.some(
          ({ kty, use = 'sig' }) => use === 'sig' && ['RSA', 'EC', 'OKP'].includes(kty),
        );
      } catch {
        return false;
      }
    },

    /**
     * Whether the provider knows the client. It gets a code that does not exist:
     * RFC 6749 makes it check who is asking first, so its error tells.
     */
    async probeClient(configuration, connection) {
      const url = new URL(serviceProvider.oidcRedirectUri(connection));
      const { issuer } = configuration.serverMetadata();
      url.search = new URLSearchParams({ code: 'identityhub-connection-test', iss: issuer });
      try {
        await openid.authorizationCodeGrant(configuration, url, {
          pkceCodeVerifier: openid.randomPKCECodeVerifier(),
        });
      } catch (err) {
        if (['invalid_client', 'unauthorized_client'].includes(err.error)) return 'REFUSED';
        if (err.error === 'invalid_grant') return 'ACCEPTED';
        // A wrong secret in the header may be answered with 401 and nothing else.
        if (err.code === 'OAUTH_WWW_AUTHENTICATE_CHALLENGE') return 'REFUSED';
      }
      return 'UNKNOWN';
    },

    /** Returns the address to send the browser to, and what to remember. */
    async start(connection, { state, signedInAfter, prompts = [], loginHint }) {
      const configuration = await getConfiguration(connection);
      const nonce = openid.randomNonce();
      const codeVerifier = openid.randomPKCECodeVerifier();
      const url = openid.buildAuthorizationUrl(configuration, {
        redirect_uri: serviceProvider.oidcRedirectUri(connection),
        scope: connection.scopes.join(' '),
        state,
        nonce,
        code_challenge: await openid.calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: 'S256',
        // Also makes the provider say when the person signed in.
        ...(signedInAfter !== null && {
          max_age: String(Math.max(0, Math.floor((Date.now() - signedInAfter) / 1000))),
        }),
        ...(prompts.length > 0 && { prompt: prompts.join(' ') }),
        ...(loginHint && { login_hint: loginHint }),
      });
      return { url: url.href, checks: { nonce, codeVerifier } };
    },

    /**
     * Exchanges the code and verifies the ID token.
     *
     * @param parameters What the provider added to the redirect URI.
     */
    async finish(connection, { parameters, state, checks, startedAt }) {
      const now = Date.now();
      const configuration = await getConfiguration(connection);
      const currentUrl = new URL(serviceProvider.oidcRedirectUri(connection));
      currentUrl.search = parameters.toString();

      let claims;
      let userInfo = {};
      try {
        const tokens = await openid.authorizationCodeGrant(configuration, currentUrl, {
          expectedState: state,
          expectedNonce: checks.nonce,
          pkceCodeVerifier: checks.codeVerifier,
          idTokenExpected: true,
        });
        claims = tokens.claims();
        if (connection.usesUserInfo) {
          userInfo = await openid.fetchUserInfo(configuration, tokens.access_token, claims.sub);
        }
      } catch (cause) {
        return refuse(reasonOf(cause), { cause });
      }

      // The library leaves this one to us. The token was asked for just now.
      const issuedAt = claims.iat * 1000;
      const skew = CLOCK_SKEW_SECONDS * 1000;
      if (!(issuedAt >= startedAt - skew && issuedAt <= now + skew)) refuse('INVALID_ISSUED_AT');

      const attributes = { ...userInfo, ...claims };
      return {
        issuer: claims.iss,
        subject: claims.sub,
        attributes,
        isEmailVerified: attributes.email_verified === true,
        authenticatedAt: toAuthenticationTime(claims.auth_time * 1000, now),
        authenticationMethods: readOidcMethods(claims.amr),
        contextClass: typeof claims.acr === 'string' ? claims.acr.slice(0, 200) : null,
      };
    },
  };
}
