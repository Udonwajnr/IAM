import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createLocalJWKSet, jwtVerify } from 'jose';
import request from 'supertest';
import { hashToken } from '../../../src/lib/tokens.js';
import { randomAddress, TEST_ISSUER, TEST_ORIGIN } from './test-api.js';

export const PASSWORD = 'correct horse battery staple';
export const REDIRECT_URI = 'https://client.example/callback';

export function createPkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** Keeps cookies like a browser does, for the OAuth endpoints. */
export function createBrowser(app, address = randomAddress()) {
  const jar = new Map();
  async function send(req) {
    if (jar.size > 0) req.set('Cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
    const res = await req.set('X-Forwarded-For', address).redirects(0);
    for (const cookie of res.headers['set-cookie'] ?? []) {
      const [name, value] = cookie.split(';')[0].split('=');
      if (value === '') jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  }
  return {
    jar,
    /** Opens an address of the API, whatever host it names. */
    visit(url) {
      const { pathname, search } = new URL(url, TEST_ISSUER);
      return send(request(app).get(pathname + search));
    },
    /** A form that another site submits. Browsers send no Lax cookies with it. */
    postFromElsewhere: (url, form) =>
      request(app)
        .post(new URL(url).pathname)
        .set('X-Forwarded-For', address)
        .type('form')
        .send(form),
    authorize: (parameters) =>
      send(request(app).get(`/oauth/authorize?${new URLSearchParams(parameters)}`)),
    /** Submits a form, and follows the answer like a browser. */
    async authorizeWithForm(parameters) {
      const res = await send(request(app).post('/oauth/authorize').type('form').send(parameters));
      return res.status === 303 ? send(request(app).get(res.headers.location)) : res;
    },
    /** GET without a step, POST with one. */
    interact: (id, step, body, origin = TEST_ORIGIN) =>
      send(
        step
          ? request(app)
              .post(`/oauth/interactions/${id}/${step}`)
              .set('Origin', origin)
              .send(body ?? {})
          : request(app).get(`/oauth/interactions/${id}`),
      ),
  };
}

export const interactionIdOf = (res) => {
  const url = new URL(res.headers.location);
  if (url.origin !== TEST_ORIGIN) throw new Error(`Not the sign-in page: ${url}`);
  return url.searchParams.get('request');
};
export const answerOf = (location) => Object.fromEntries(new URL(location).searchParams);

/** Validates an ID token as a client must, with the published keys. Returns its claims. */
export async function validateIdToken(api, { application }, token) {
  const { body: jwks } = await request(api.app).get('/.well-known/jwks.json');
  const { payload } = await jwtVerify(token, createLocalJWKSet(jwks), {
    issuer: TEST_ISSUER,
    audience: application.clientId,
    algorithms: ['RS256'],
  });
  return payload;
}

/** Moves the sign-ins and sessions of a client into the past. */
export async function ageSignIns(api, { context }, seconds) {
  const authenticatedAt = new Date(Date.now() - seconds * 1000);
  await api.db.endUserSession.updateMany({
    where: { ...context, authenticatedAt: { not: null } },
    data: { authenticatedAt },
  });
  return Math.floor(authenticatedAt.getTime() / 1000);
}

/**
 * An organization with a client, two scopes and an end user with a password.
 * Pass `organization` to add another client to the same one, and `oidcScopes`
 * to switch on OpenID Connect.
 */
export async function createClient(
  api,
  { organization, endUser, oidcScopes = [], ...overrides } = {},
) {
  const org = organization ?? (await api.create.organization());
  const secret = `ihub_cs_${randomBytes(32).toString('base64url')}`;
  const isPublic = ['SPA', 'NATIVE'].includes(overrides.applicationType);
  const application = await api.create.application({
    organizationId: org.id,
    name: 'Orders',
    redirectUris: [REDIRECT_URI],
    grantTypes: ['AUTHORIZATION_CODE', 'REFRESH_TOKEN'],
    ...(!isPublic && { clientSecretHash: hashToken(secret), clientSecretCreatedAt: new Date() }),
    ...overrides,
  });
  const context = { organizationId: org.id, applicationId: application.id };
  const scopes = await Promise.all([
    api.create.oauthScope({ ...context, key: 'orders:read', description: 'Read your orders' }),
    api.create.oauthScope({ ...context, key: 'orders:write', description: 'Change your orders' }),
    ...oidcScopes.map((key) => api.create.oauthScope({ ...context, key, description: key })),
  ]);

  let account = endUser;
  if (!account) {
    const email = `${randomUUID()}@customer.example`;
    const path = `/organizations/${org.id}/applications/${application.id}/auth/register`;
    const res = await api.asStranger().post(path, { email, password: PASSWORD, name: 'Ada' });
    if (res.status !== 201) throw new Error(`Setup failed: ${res.text}`);
    account = { id: res.body.id, email };
  }

  const pkce = createPkce();
  const basic = (id = application.clientId, value = secret) =>
    `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(value)}`).toString('base64')}`;

  const client = {
    organization: org,
    application,
    context,
    owner: { ...context, endUserId: account.id },
    scopes,
    secret,
    endUser: account,
    pkce,
    basic,
    parameters: (changes = {}) => {
      const all = {
        response_type: 'code',
        client_id: application.clientId,
        redirect_uri: REDIRECT_URI,
        scope: 'orders:read',
        state: 'state-123456',
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
        ...changes,
      };
      return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined));
    },

    /** Calls the token, revoke or introspect endpoint as this client. */
    call(endpoint, body, { authorization } = {}) {
      const req = request(api.app)
        .post(`/oauth/${endpoint}`)
        .set('X-Forwarded-For', randomAddress())
        .type('form');
      if (authorization !== undefined) req.set('Authorization', authorization);
      else if (!isPublic) req.set('Authorization', basic());
      return req.send(isPublic ? { client_id: application.clientId, ...body } : body);
    },

    /** Starts an authorization and signs in. The response is the next step. */
    async signIn(browser, changes) {
      const id = interactionIdOf(await browser.authorize(client.parameters(changes)));
      const res = await browser.interact(id, 'sign-in', {
        email: account.email,
        password: PASSWORD,
      });
      return { id, res };
    },

    /** The whole way to a code, with consent when it is asked for. */
    async getCode(browser = createBrowser(api.app), changes) {
      let res = await browser.authorize(client.parameters(changes));
      let location = res.headers.location;
      if (new URL(location).origin === TEST_ORIGIN) {
        const id = interactionIdOf(res);
        res = await browser.interact(id);
        if (res.body.step === 'SIGN_IN') {
          res = await browser.interact(id, 'sign-in', {
            email: account.email,
            password: PASSWORD,
          });
        }
        if (res.body.step === 'CONSENT') {
          res = await browser.interact(id, 'approve', {
            endUserId: res.body.account.id,
            scopes: res.body.scopes.map(({ key }) => key),
          });
        }
        location = res.body.redirectTo;
      }
      const { code } = answerOf(location);
      if (!code) throw new Error(`No code: ${location ?? res.text}`);
      return code;
    },

    exchange: (code, changes) =>
      client.call('token', {
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: pkce.verifier,
        ...changes,
      }),
    refresh: (refreshToken, changes) =>
      client.call('token', {
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        ...changes,
      }),

    async getTokens(browser, changes) {
      const res = await client.exchange(await client.getCode(browser, changes));
      if (res.status !== 200) throw new Error(`No tokens: ${res.text}`);
      return res.body;
    },
  };
  return client;
}
