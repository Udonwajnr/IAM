import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import { createOutboundFetch } from '../../src/infrastructure/outbound-fetch.js';
import { createOidcProvider } from '../../src/modules/sso/oidc-provider.js';
import { createServiceProvider } from '../../src/modules/sso/service-provider.js';
import { createOidcIdp } from '../support/oidc-idp.js';

let idp;
let provider;
let connection;
const serviceProvider = createServiceProvider({ issuer: 'https://id.example.com' });

beforeAll(async () => {
  idp = await createOidcIdp();
});
afterAll(() => idp.close());
beforeEach(() => {
  Object.assign(idp, { metadata: {}, next: {}, userInfo: null, calls: [] });
  provider = createOidcProvider({
    serviceProvider,
    fetch: createOutboundFetch({ allowLocal: true }),
    readSecret: ({ secret }) => secret,
    allowLocal: true,
  });
  connection = {
    id: '018f0000-0000-7000-8000-000000000002',
    issuer: idp.issuer,
    clientId: idp.clientId,
    clientAuthMethod: 'CLIENT_SECRET_BASIC',
    secret: idp.clientSecret,
    scopes: ['openid', 'email'],
    usesUserInfo: false,
    updatedAt: new Date(),
  };
});

async function begin(options) {
  const startedAt = Date.now();
  const state = 'state-1';
  const { url, checks } = await provider.start(connection, {
    state,
    signedInAfter: null,
    ...options,
  });
  return {
    url: new URL(url),
    checks,
    finish: (callback, changes) =>
      provider.finish(connection, {
        parameters: callback.searchParams,
        state,
        checks,
        startedAt,
        ...changes,
      }),
  };
}
async function finishWith({ claims, next, callback }) {
  const { url, finish } = await begin();
  idp.next = next ?? {};
  return finish(idp.signIn(url, claims, callback));
}
const expectRefusal = (promise, reason) => expect(promise).rejects.toMatchObject({ reason });

test('asks for a code with state, nonce and PKCE of its own', async () => {
  const { url, checks } = await begin();
  const parameters = Object.fromEntries(url.searchParams);
  expect(url.origin + url.pathname).toBe(`${idp.issuer}/authorize`);
  expect(parameters).toEqual({
    response_type: 'code',
    client_id: idp.clientId,
    redirect_uri: `https://id.example.com/sso/oidc/${connection.id}/callback`,
    scope: 'openid email',
    state: 'state-1',
    nonce: checks.nonce,
    code_challenge: expect.stringMatching(/^[\w-]{43}$/),
    code_challenge_method: 'S256',
  });
  expect(url.href).not.toContain(checks.codeVerifier);
});

test('passes on that a new sign-in is needed', async () => {
  const { url } = await begin({ signedInAfter: Date.now() - 90_500, prompts: ['login'] });
  expect(url.searchParams.get('max_age')).toBe('90');
  expect(url.searchParams.get('prompt')).toBe('login');
});

test('returns who signed in, how and when', async () => {
  const authTime = Math.floor(Date.now() / 1000) - 60;
  const result = await finishWith({
    claims: {
      email: 'ada@corp.example',
      email_verified: true,
      auth_time: authTime,
      amr: ['pwd', 'mfa', 'made-up', 7],
      acr: 'level-2',
    },
  });
  expect(result).toMatchObject({
    issuer: idp.issuer,
    subject: 'subject-1',
    isEmailVerified: true,
    authenticatedAt: new Date(authTime * 1000),
    authenticationMethods: ['pwd', 'mfa'],
    contextClass: 'level-2',
  });
  expect(result).not.toHaveProperty('access_token');
});

test('makes up nothing that the provider leaves out', async () => {
  await expect(finishWith({ claims: { email_verified: 'true' } })).resolves.toMatchObject({
    isEmailVerified: false,
    authenticatedAt: null,
    authenticationMethods: [],
    contextClass: null,
  });
});

const past = Math.floor(Date.now() / 1000) - 3600;
test.each([
  ['another issuer', { iss: 'https://evil.example' }, 'INVALID_ISSUER'],
  ['another audience', { aud: 'someone-else' }, 'INVALID_AUDIENCE'],
  ['several audiences without azp', { aud: ['identityhub', 'other'] }, 'INVALID_AUDIENCE'],
  ['an expired token', { exp: past }, 'EXPIRED'],
  ['a token from long ago', { iat: past }, 'INVALID_ISSUED_AT'],
  ['a token from the future', { iat: past + 7200 }, 'INVALID_ISSUED_AT'],
  ['another nonce', { nonce: 'other' }, 'INVALID_NONCE'],
  ['no nonce', { nonce: null }, 'INVALID_NONCE'],
  ['no subject', { sub: null }, 'INVALID_RESPONSE'],
  ['no signature', { alg: 'none' }, 'INVALID_SIGNATURE'],
  ['a signature with the client secret', { alg: 'HS256' }, 'INVALID_SIGNATURE'],
])('refuses %s', async (_name, next, reason) => {
  await expectRefusal(finishWith({ next }), reason);
});

test('refuses a key that the provider does not publish', async () => {
  const { privateKey, kid } = idp.createKey();
  await expectRefusal(finishWith({ next: { key: { privateKey, kid } } }), 'INVALID_SIGNATURE');
});

test('refuses a token under the name of a published key, but signed by another', async () => {
  const jwks = await (await fetch(`${idp.issuer}/jwks`)).json();
  const { privateKey } = idp.createKey();
  const key = { privateKey, kid: jwks.keys[0].kid };
  await expectRefusal(finishWith({ next: { key } }), 'INVALID_SIGNATURE');
});

test.each([
  ['another state', { state: 'other' }, 'INVALID_RESPONSE'],
  ['no code', { code: null }, 'INVALID_RESPONSE'],
  ['a code that does not exist', { code: 'made-up' }, 'CODE_REFUSED_BY_PROVIDER'],
  ['an error', { code: null, error: 'access_denied' }, 'REFUSED_BY_PROVIDER'],
  ['an answer of another provider', { iss: 'https://evil.example' }, 'INVALID_ISSUER'],
])('refuses a callback with %s', async (_name, callback, reason) => {
  await expectRefusal(finishWith({ callback }), reason);
});

test('cannot use a code with the verifier of another sign-in', async () => {
  const first = await begin();
  const second = await begin();
  const callback = idp.signIn(first.url);
  await expectRefusal(second.finish(callback), 'CODE_REFUSED_BY_PROVIDER');
});

describe('UserInfo', () => {
  beforeEach(() => {
    connection.usesUserInfo = true;
  });

  test('adds attributes, but never replaces what was signed', async () => {
    idp.userInfo = { sub: 'subject-1', name: 'Ada', email: 'other@corp.example' };
    const result = await finishWith({ claims: { email: 'ada@corp.example' } });
    expect(result.attributes).toMatchObject({ name: 'Ada', email: 'ada@corp.example' });
  });

  test('does not add what belongs to someone else', async () => {
    idp.userInfo = { sub: 'subject-2', name: 'Eve' };
    await expect(finishWith({})).rejects.toMatchObject({ name: 'FederationError' });
  });

  test('is not called when it was not asked for', async () => {
    connection.usesUserInfo = false;
    await finishWith({});
    expect(idp.calls).not.toContain('/userinfo');
  });
});

describe('configuration', () => {
  test('is kept, and read again when the connection changes', async () => {
    const count = () => idp.calls.filter((path) => path.startsWith('/.well-known')).length;
    await begin();
    await begin();
    expect(count()).toBe(1);
    connection.updatedAt = new Date(Date.now() + 1);
    await begin();
    expect(count()).toBe(2);
  });

  test('is refused when the provider calls itself something else', async () => {
    idp.metadata = { issuer: 'https://evil.example' };
    await expectRefusal(begin(), 'DISCOVERY_FAILED');
  });

  test('is refused when there is none', async () => {
    connection.issuer = `${idp.issuer}/nowhere`;
    await expectRefusal(begin(), 'DISCOVERY_FAILED');
  });
});

test('refuses the shared issuer of Entra ID, which stands for every tenant', async () => {
  const base = 'https://login.microsoftonline.com';
  const metadata = {
    issuer: `${base}/{tenantid}/v2.0`,
    authorization_endpoint: `${base}/common/oauth2/v2.0/authorize`,
    token_endpoint: `${base}/common/oauth2/v2.0/token`,
    jwks_uri: `${base}/common/discovery/v2.0/keys`,
  };
  const shared = createOidcProvider({
    serviceProvider,
    fetch: async () => Response.json(metadata),
    readSecret: () => 'secret',
  });
  const start = shared.start(
    { ...connection, issuer: `${base}/common/v2.0` },
    { state: 'state', signedInAfter: null },
  );
  await expectRefusal(start, 'INVALID_ISSUER');
});
