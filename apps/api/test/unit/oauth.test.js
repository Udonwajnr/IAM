import { verifyCodeVerifier } from '../../src/modules/oauth/pkce.js';
import {
  addParameters,
  findRedirectUriProblem,
  isExclusiveRedirectUri,
  isRegisteredRedirectUri,
} from '../../src/modules/oauth/redirect-uris.js';
import { parseScope } from '../../src/modules/oauth/scopes.js';

describe('PKCE', () => {
  // The example of RFC 7636 appendix B.
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

  it('accepts the verifier of the specification', () => {
    expect(verifyCodeVerifier(verifier, challenge)).toBe(true);
  });

  it.each([
    ['another verifier', verifier.replace('d', 'e')],
    ['the challenge itself', challenge],
    ['one that is too short', verifier.slice(1)],
    ['one that is too long', 'a'.repeat(129)],
    ['characters that are not allowed', `${verifier}+`],
    ['nothing', undefined],
  ])('refuses %s', (_case, value) => {
    expect(verifyCodeVerifier(value, challenge)).toBe(false);
  });
});

describe('registering a redirect URI', () => {
  it.each([
    ['WEB', 'https://client.example/callback'],
    ['WEB', 'https://client.example'],
    ['WEB', 'https://client.example/callback?tenant=1'],
    ['WEB', 'http://localhost:3000/callback'],
    ['SPA', 'http://127.0.0.1:5173/'],
    ['SPA', 'http://[::1]:5173/'],
    ['NATIVE', 'https://app.example/callback'],
    ['NATIVE', 'http://127.0.0.1/callback'],
    ['NATIVE', 'com.example.app:/callback'],
  ])('%s may use %s', (type, uri) => {
    expect(findRedirectUriProblem(uri, type)).toBeNull();
  });

  it.each([
    ['WEB', '/callback'],
    ['WEB', '//client.example/callback'],
    ['WEB', 'http://client.example/callback'],
    ['WEB', 'http://localhost.evil.example/'],
    ['WEB', 'http://127.0.0.2/'],
    ['WEB', 'com.example.app:/callback'],
    ['WEB', 'https://*.client.example/callback'],
    ['WEB', 'https://client.example/*'],
    ['WEB', 'https://client.example/callback#part'],
    ['WEB', 'https://client.example/callback#'],
    ['WEB', 'https://user:pw@client.example/'],
    ['WEB', 'https://CLIENT.example/callback'],
    ['WEB', 'https://client.example:443/callback'],
    ['WEB', 'https://client.example/a/../callback'],
    ['WEB', 'https:client.example/callback'],
    ['WEB', 'https://client.example\\@evil.example/'],
    ['WEB', ' https://client.example/callback'],
    ['WEB', 'https://client.example/call\nback'],
    ['WEB', 'https://client.example/callback?code=1'],
    ['WEB', 'https://client.example/callback?state=1'],
    ['WEB', `https://client.example/${'a'.repeat(2000)}`],
    ['WEB', 'javascript:alert(1)'],
    ['NATIVE', 'http://localhost/callback'],
    ['NATIVE', 'http://client.example/callback'],
    ['NATIVE', 'myapp://callback'],
    ['NATIVE', 'javascript:alert(1)'],
    ['NATIVE', 'data:text/html,x'],
    ['NATIVE', 'file:///etc/passwd'],
  ])('%s may not use %s', (type, uri) => {
    expect(findRedirectUriProblem(uri, type)).toEqual(expect.any(String));
  });
});

describe('comparing a redirect URI', () => {
  const isAllowed = (applicationType, registered, value) =>
    isRegisteredRedirectUri({ applicationType, redirectUris: [registered] }, value);

  it('takes the text as it is', () => {
    const uri = 'https://client.example';
    expect(isAllowed('WEB', uri, uri)).toBe(true);
    expect(isAllowed('WEB', uri, `${uri}/`)).toBe(false);
    expect(isAllowed('WEB', uri, 'HTTPS://client.example')).toBe(false);
  });

  it.each([
    ['NATIVE', 'http://127.0.0.1/cb', 'http://127.0.0.1:9/cb', true],
    ['NATIVE', 'http://127.0.0.1:80/cb', 'http://127.0.0.1:9/cb', false],
    ['NATIVE', 'http://[::1]:5/cb', 'http://[::1]:9/cb', true],
    ['NATIVE', 'http://127.0.0.1/cb', 'http://127.0.0.1:9/cb?x=1', false],
    ['NATIVE', 'http://127.0.0.1/cb', 'http://a@127.0.0.1:9/cb', false],
    ['NATIVE', 'http://127.0.0.1/cb', 'http://127.1:9/cb', false],
    ['NATIVE', 'https://client.example/cb', 'https://client.example:9/cb', false],
    ['WEB', 'http://127.0.0.1/cb', 'http://127.0.0.1:9/cb', false],
  ])('%s: %s allows %s: %s', (type, registered, value, expected) => {
    expect(isAllowed(type, registered, value)).toBe(expected);
  });

  it('knows which addresses another application could claim', () => {
    const native = { applicationType: 'NATIVE' };
    expect(isExclusiveRedirectUri(native, 'https://app.example/cb')).toBe(true);
    expect(isExclusiveRedirectUri(native, 'com.example.app:/cb')).toBe(false);
    expect(isExclusiveRedirectUri(native, 'http://127.0.0.1:9/cb')).toBe(false);
    expect(isExclusiveRedirectUri({ applicationType: 'SPA' }, 'http://localhost/')).toBe(true);
  });
});

it('adds parameters without touching the registered text', () => {
  expect(addParameters('https://c.example/cb', { code: 'a b', state: undefined })).toBe(
    'https://c.example/cb?code=a+b',
  );
  expect(addParameters('https://c.example/cb?t=1', { code: 'x&y' })).toBe(
    'https://c.example/cb?t=1&code=x%26y',
  );
});

it('parses scopes', () => {
  expect(parseScope('b a b')).toEqual(['b', 'a']);
  for (const value of ['', ' a', 'a ', 'a  b', 'a\tb', 'a"b', 'é', 'a'.repeat(101)]) {
    expect(parseScope(value)).toBeNull();
  }
  expect(parseScope(Array.from({ length: 51 }, (_, i) => `s${i}`).join(' '))).toBeNull();
});
