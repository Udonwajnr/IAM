import { Writable } from 'node:stream';
import request from 'supertest';
import { createLogger } from '../../../src/lib/logger.js';
import { createSessionDomains, PASSWORD } from '../support/session-domains.js';
import { createTestApi, randomAddress, TEST_ORIGIN } from '../support/test-api.js';

const COOKIE = '__Host-identityhub_refresh';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const domains = createSessionDomains(() => api);

function post(path, { cookie, origin = TEST_ORIGIN, token, body } = {}) {
  const req = request(api.app).post(`/api/v1${path}`).set('X-Forwarded-For', randomAddress());
  if (cookie) req.set('Cookie', `theme=dark; ${COOKIE}=${cookie}`);
  if (origin) req.set('Origin', origin);
  if (token) req.set('Authorization', `Bearer ${token}`);
  return body ? req.send(body) : req;
}
const readCookie = (res) => {
  const [header, ...others] = res.headers['set-cookie'] ?? [];
  expect(others).toEqual([]);
  if (!header) return null;
  const [pair, ...attributes] = header.split('; ');
  return { value: pair.replace(`${COOKIE}=`, ''), attributes };
};

async function signIn() {
  const { email } = await domains.user.createAccount();
  const res = await post('/auth/login', { body: { email, password: PASSWORD } });
  expect(res.status).toBe(200);
  return { res, cookie: readCookie(res).value, token: res.body.accessToken };
}

describe('the refresh token cookie of the dashboard', () => {
  it('is out of reach of scripts, other sites and other hosts', async () => {
    const { res, cookie } = await signIn();
    const { attributes } = readCookie(res);
    expect(attributes).toEqual(
      expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']),
    );
    expect(attributes.join()).not.toMatch(/domain/i);
    const expires = attributes.find((value) => value.startsWith('Expires=')).slice(8);
    const difference = new Date(expires) - new Date(res.body.refreshTokenExpiresAt);
    expect(Math.abs(difference)).toBeLessThan(1000);
    expect(res.body).not.toHaveProperty('refreshToken');
    expect(res.text).not.toContain(cookie);
  });

  it('refreshes without a body, and stays a cookie', async () => {
    const { cookie } = await signIn();
    const res = await post('/auth/refresh', { cookie });
    expect(res.status).toBe(200);
    const replaced = readCookie(res);
    expect(replaced.value).not.toBe(cookie);
    expect(replaced.attributes).toContain('HttpOnly');
    expect(res.body).not.toHaveProperty('refreshToken');
    expect(res.text).not.toContain(replaced.value);
    expect((await post('/auth/refresh', { cookie: replaced.value })).status).toBe(200);
  });

  it.each([['https://evil.example'], ['null'], [null]])(
    'is refused from the origin %s, and stays usable',
    async (origin) => {
      const { cookie } = await signIn();
      const res = await post('/auth/refresh', { cookie, origin });
      expect(res.status).toBe(403);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect((await post('/auth/refresh', { cookie })).status).toBe(200);
    },
  );

  it.each(['/auth/logout', '/auth/sessions/revoke-all'])('is cleared by %s', async (path) => {
    const { cookie, token } = await signIn();
    const res = await post(path, { token, cookie });
    expect(res.status).toBeLessThan(300);
    expect(readCookie(res)).toMatchObject({
      value: '',
      attributes: expect.arrayContaining(['Expires=Thu, 01 Jan 1970 00:00:00 GMT', 'Secure']),
    });
    const refused = await post('/auth/refresh', { cookie });
    expect(refused.status).toBe(401);
    expect(readCookie(refused).value).toBe('');
  });

  it('is needed when the body has no token', async () => {
    const res = await post('/auth/refresh');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('is allowed across origins only for the dashboard', async () => {
    const preflight = (origin) =>
      request(api.app)
        .options('/api/v1/auth/refresh')
        .set({ Origin: origin, 'Access-Control-Request-Method': 'POST' });
    const allowed = await preflight(TEST_ORIGIN);
    expect(allowed.headers).toMatchObject({
      'access-control-allow-origin': TEST_ORIGIN,
      'access-control-allow-credentials': 'true',
    });
    const other = await preflight('https://evil.example');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('refresh tokens in the body', () => {
  it('are never set as a cookie, for either kind of account', async () => {
    for (const { createAccount } of Object.values(domains)) {
      const account = await createAccount();
      const login = await account.login();
      const refreshed = await account.refresh(login.body.refreshToken);
      expect(refreshed.body.refreshToken).toEqual(expect.any(String));
      expect(login.headers['set-cookie']).toBeUndefined();
      expect(refreshed.headers['set-cookie']).toBeUndefined();
    }
  });

  it('are the only way for end users, whose login offers no cookie', async () => {
    const { authPath } = await domains.endUser.createAccount();
    const body = { email: 'a@customer.example', password: PASSWORD, tokenTransport: 'cookie' };
    expect((await post(`${authPath}/login`, { body })).status).toBe(400);
    const { cookie } = await signIn();
    expect((await post(`${authPath}/refresh`, { cookie })).status).toBe(400);
  });
});

it('keeps refresh tokens, cookies and access tokens out of the logs', async () => {
  let output = '';
  const destination = new Writable({
    write(chunk, _encoding, done) {
      output += chunk;
      done();
    },
  });
  const main = api;
  api = await createTestApi({ logger: createLogger({ level: 'trace' }, destination) });
  try {
    const secrets = [];
    const { cookie, token } = await signIn();
    const next = await post('/auth/refresh', { cookie });
    const nextCookie = readCookie(next).value;
    await post('/auth/refresh', { cookie });
    secrets.push(cookie, token, nextCookie, next.body.accessToken);
    const account = await domains.endUser.createAccount();
    const { accessToken, refreshToken } = await account.signIn();
    await account.refresh(refreshToken);
    await account.refresh(refreshToken);
    await account.with(accessToken).list();
    secrets.push(accessToken, refreshToken);

    expect(output).toContain('/api/v1/auth/refresh');
    for (const secret of secrets) expect(output).not.toContain(secret);
  } finally {
    await api.close();
    api = main;
  }
});
