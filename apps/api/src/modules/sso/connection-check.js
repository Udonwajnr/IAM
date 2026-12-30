import { ForbiddenAddressError } from '../../infrastructure/outbound-fetch.js';
import { describeCertificate, findValidCertificates } from './certificates.js';
import { FederationError } from './federation-error.js';

const EXPIRES_SOON_MS = 30 * 24 * 60 * 60 * 1000;

const passed = (name, message) => ({ name, status: 'PASSED', message });
const failed = (name, message) => ({ name, status: 'FAILED', message });
const unknown = (name, message) => ({ name, status: 'UNKNOWN', message });

/** What an active connection must have. The database requires the same. */
function findMissing({ protocol, ...connection }) {
  if (protocol === 'SAML') {
    const { issuer, ssoUrl, signingCertificates } = connection;
    return Object.entries({ issuer, ssoUrl, signingCertificates: signingCertificates[0] })
      .filter(([, value]) => !value)
      .map(([name]) => name);
  }
  const { issuer, clientId, clientAuthMethod, clientSecretUpdatedAt } = connection;
  const missing = Object.entries({ issuer, clientId })
    .filter(([, value]) => !value)
    .map(([name]) => name);
  const needsSecret = clientAuthMethod !== 'NONE';
  if (needsSecret && clientSecretUpdatedAt === null) missing.push('clientSecret');
  return missing;
}

/**
 * Finds out whether people could sign in through a connection, by asking the
 * provider. Nobody signs in, so what only a person can show stays open: that
 * the provider knows the redirect URI, and which attributes it sends.
 */
export function createConnectionCheck({ oidcProvider, fetch }) {
  async function checkOidc(connection) {
    let configuration;
    try {
      configuration = await oidcProvider.discover(connection);
    } catch (err) {
      if (!(err instanceof FederationError)) throw err;
      return [
        failed(
          'METADATA',
          err.reason === 'INVALID_ISSUER'
            ? 'The provider calls itself something else. Use the issuer from its metadata, and for Entra ID the one of your tenant.'
            : 'The metadata of the provider could not be read. Check the issuer.',
        ),
      ];
    }
    const metadata = configuration.serverMetadata();
    const { response_types_supported: types, code_challenge_methods_supported: pkce } = metadata;
    const checks = [passed('METADATA', 'The metadata was read, and names the same issuer.')];

    checks.push(
      types?.includes('code') !== false
        ? passed('CODE_FLOW', 'The provider supports the authorization code flow.')
        : failed('CODE_FLOW', 'The provider does not support the authorization code flow.'),
    );
    if (!pkce) checks.push(unknown('PKCE', 'The provider does not say whether it supports PKCE.'));
    else if (pkce.includes('S256')) checks.push(passed('PKCE', 'The provider supports PKCE.'));
    else checks.push(failed('PKCE', 'The provider does not support PKCE with S256.'));

    checks.push(
      (await oidcProvider.hasSigningKeys(metadata))
        ? passed('SIGNING_KEYS', 'The provider publishes keys to verify ID tokens.')
        : failed('SIGNING_KEYS', 'The keys of the provider could not be read.'),
    );
    if (connection.usesUserInfo) {
      checks.push(
        metadata.userinfo_endpoint
          ? passed('USERINFO', 'The provider has a UserInfo endpoint.')
          : failed('USERINFO', 'The provider has no UserInfo endpoint.'),
      );
    }

    const messages = {
      ACCEPTED: passed('CLIENT', 'The provider accepted the client ID and its authentication.'),
      REFUSED: failed('CLIENT', 'The provider refused the client ID or its secret.'),
      UNKNOWN: unknown('CLIENT', 'The provider gave no clear answer about the client.'),
    };
    checks.push(messages[await oidcProvider.probeClient(configuration, connection)]);
    return checks;
  }

  function checkCertificates({ signingCertificates }) {
    const valid = findValidCertificates(signingCertificates);
    if (valid.length === 0) {
      return failed('CERTIFICATES', 'No signing certificate is valid now.');
    }
    const lastEnd = Math.max(...valid.map((pem) => describeCertificate(pem).validTo.getTime()));
    return passed(
      'CERTIFICATES',
      lastEnd - Date.now() < EXPIRES_SOON_MS
        ? `The last signing certificate expires on ${new Date(lastEnd).toISOString()}. Add the next one.`
        : 'A signing certificate is valid.',
    );
  }

  async function checkSaml(connection) {
    const name = 'SIGN_ON_ADDRESS';
    let answer;
    try {
      const { status } = await fetch(connection.ssoUrl);
      answer =
        status < 500 && status !== 404
          ? passed(
              name,
              'The sign-on address answers. Requests are not signed, so the provider must not require it.',
            )
          : failed(name, `The sign-on address answered with status ${status}.`);
    } catch (err) {
      // Only browsers have to reach it, so this need not be a mistake.
      answer = unknown(
        name,
        err instanceof ForbiddenAddressError
          ? 'The sign-on address is not public, so it cannot be tried from here.'
          : 'The sign-on address could not be reached from here.',
      );
    }
    return [checkCertificates(connection), answer];
  }

  /** @param connection From `findForCheck`. */
  return async function checkConnection(connection) {
    const missing = findMissing(connection);
    const checks =
      missing.length > 0
        ? [failed('CONFIGURATION', `Missing: ${missing.join(', ')}.`)]
        : [
            passed('CONFIGURATION', 'Nothing is missing.'),
            ...(await (connection.protocol === 'OIDC' ? checkOidc : checkSaml)(connection)),
          ];
    return { isUsable: checks.every(({ status }) => status !== 'FAILED'), checks };
  };
}
