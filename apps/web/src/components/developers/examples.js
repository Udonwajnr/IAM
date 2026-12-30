/** Code for the guides. `examples.test.js` checks that it is complete. Run it against a server after a change. */
export const getSignInExample = (issuer) => `import * as client from 'openid-client';

const redirectUri = 'http://localhost:8080/callback';
const config = await client.discovery(
  new URL('${issuer}'),
  process.env.CLIENT_ID,
  undefined,
  client.ClientSecretBasic(process.env.CLIENT_SECRET),${
    issuer.startsWith('http:')
      ? `
  // Only because this IdentityHub runs without https, for development.
  { execute: [client.allowInsecureRequests] },`
      : ''
  }
);

/** Send the browser to \`url\`, and keep \`checks\` in its session. */
export async function startSignIn() {
  const checks = {
    pkceCodeVerifier: client.randomPKCECodeVerifier(),
    expectedState: client.randomState(),
    expectedNonce: client.randomNonce(),
  };
  const url = client.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri,
    scope: 'openid profile email',
    code_challenge: await client.calculatePKCECodeChallenge(checks.pkceCodeVerifier),
    code_challenge_method: 'S256',
    state: checks.expectedState,
    nonce: checks.expectedNonce,
  });
  return { url, checks };
}

/** For requests to the redirect URI. \`currentUrl\` is the full address, as a URL. */
export async function finishSignIn(currentUrl, checks) {
  const tokens = await client.authorizationCodeGrant(config, currentUrl, checks);
  // Checked already. \`sub\` identifies the person. The email address can change.
  const { sub } = tokens.claims();
  const profile = await client.fetchUserInfo(config, tokens.access_token, sub);
  return { tokens, profile };
}
`;

export const getApiExample = (issuer) => `import { createRemoteJWKSet, jwtVerify } from 'jose';

const keys = createRemoteJWKSet(new URL('${issuer}/.well-known/jwks.json'));

export async function readAccessToken(token) {
  const { payload } = await jwtVerify(token, keys, {
    issuer: '${issuer}',
    audience: \`identityhub:application:\${process.env.APPLICATION_ID}\`,
    typ: 'at+jwt',
    algorithms: ['ES256'],
  });
  return { endUserId: payload.sub, scopes: payload.scope.split(' ') };
}
`;

export const getIntrospectionExample = (issuer) => `curl ${issuer}/oauth/introspect \\
  -u "$CLIENT_ID:$CLIENT_SECRET" \\
  -d "token=$ACCESS_TOKEN"`;

export const getRegisterExample = (
  apiUrl,
) => `curl ${apiUrl}/api/v1/organizations/$ORGANIZATION_ID/applications/$APPLICATION_ID/auth/register \\
  -H "Content-Type: application/json" \\
  -d '{ "email": "test@example.com", "password": "correct horse battery staple" }'`;
