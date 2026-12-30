import request from 'supertest';
import { createTestApi, randomAddress, statusesOf, TEST_ISSUER } from '../support/test-api.js';
import {
  answerOf,
  createBrowser,
  createClient,
  interactionIdOf,
  PASSWORD,
  REDIRECT_URI,
} from '../support/oauth.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const browse = () => createBrowser(api.app);
const countCodes = ({ context }) => api.db.oAuthAuthorizationCode.count({ where: context });

describe('authorization request with an unknown client or redirect URI', () => {
  it.each([
    ['no client_id', { client_id: undefined }],
    ['an unknown client_id', { client_id: 'unknown' }],
    ['a client_id with a NUL', { client_id: 'a\0b' }],
    ['no redirect_uri', { redirect_uri: undefined }],
    ['another host', { redirect_uri: 'https://evil.example/callback' }],
    ['another path', { redirect_uri: `${REDIRECT_URI}/more` }],
    ['a trailing slash', { redirect_uri: `${REDIRECT_URI}/` }],
    ['an added query', { redirect_uri: `${REDIRECT_URI}?next=x` }],
    ['another scheme', { redirect_uri: 'http://client.example/callback' }],
    ['another case', { redirect_uri: 'https://client.example/Callback' }],
    ['a prefix of the host', { redirect_uri: 'https://client.example.evil.example/callback' }],
    ['user information', { redirect_uri: 'https://client.example@evil.example/callback' }],
    ['a script', { redirect_uri: 'javascript:alert(1)' }],
  ])('shows a page and never redirects: %s', async (_case, changes) => {
    const client = await createClient(api);
    const res = await browse().authorize(client.parameters(changes));
    expect(res.status).toBe(400);
    expect(res.headers.location).toBeUndefined();
    expect(res.headers['content-type']).toMatch('text/html');
    expect(res.headers['content-security-policy']).toMatch("frame-ancestors 'none'");
    expect(res.text).not.toMatch(/evil|<script|alert/);
  });

  it.each(['client_id', 'redirect_uri'])('refuses a repeated %s', async (name) => {
    const client = await createClient(api);
    const query = new URLSearchParams(client.parameters());
    query.append(name, query.get(name));
    const res = await request(api.app).get(`/oauth/authorize?${query}`);
    expect([res.status, res.headers.location]).toEqual([400, undefined]);
  });

  it('refuses a disabled client, and one of a suspended organization', async () => {
    const [disabled, suspended] = await Promise.all([createClient(api), createClient(api)]);
    await api.db.application.update({
      where: { id: disabled.application.id },
      data: { status: 'DISABLED' },
    });
    await api.db.organization.update({
      where: { id: suspended.organization.id },
      data: { status: 'SUSPENDED' },
    });
    for (const client of [disabled, suspended]) {
      const res = await browse().authorize(client.parameters());
      expect([res.status, res.headers.location]).toEqual([400, undefined]);
    }
  });
});

describe('invalid authorization request', () => {
  it.each([
    ['no response_type', { response_type: undefined }, 'invalid_request'],
    ['the implicit grant', { response_type: 'token' }, 'unsupported_response_type'],
    ['a hybrid flow', { response_type: 'code id_token' }, 'unsupported_response_type'],
    ['no code_challenge', { code_challenge: undefined }, 'invalid_request'],
    ['a malformed code_challenge', { code_challenge: 'short' }, 'invalid_request'],
    [
      'no challenge method, which means plain',
      { code_challenge_method: undefined },
      'invalid_request',
    ],
    ['the plain method', { code_challenge_method: 'plain' }, 'invalid_request'],
    ['no scope', { scope: undefined }, 'invalid_scope'],
    ['an empty scope', { scope: '' }, 'invalid_scope'],
    ['an unknown scope', { scope: 'orders:read admin:all' }, 'invalid_scope'],
    ['openid, when it is not switched on', { scope: 'openid' }, 'invalid_scope'],
    ['a malformed scope', { scope: 'orders:read  orders:write' }, 'invalid_scope'],
    ['an unknown prompt', { prompt: 'select_account' }, 'invalid_request'],
    ['prompt none with another', { prompt: 'none login' }, 'invalid_request'],
    ['a request object', { request: 'x.y.z' }, 'request_not_supported'],
    ['a request URI', { request_uri: 'https://a.example' }, 'request_uri_not_supported'],
    ['a registration', { registration: '{}' }, 'registration_not_supported'],
    ['an ID token hint', { id_token_hint: 'x.y.z' }, 'invalid_request'],
    ['a resource', { resource: 'https://a.example' }, 'invalid_request'],
    ['a negative max_age', { max_age: '-1' }, 'invalid_request'],
    ['a max_age that is no number', { max_age: '1.5' }, 'invalid_request'],
    ['a fragment response', { response_mode: 'fragment' }, 'invalid_request'],
  ])('returns an error to the client: %s', async (_case, changes, error) => {
    const client = await createClient(api);
    const res = await browse().authorize(client.parameters(changes));
    expect(res.status).toBe(302);
    expect(res.headers.location.startsWith(`${REDIRECT_URI}?`)).toBe(true);
    expect(answerOf(res.headers.location)).toEqual({
      error,
      error_description: expect.any(String),
      state: 'state-123456',
      iss: TEST_ISSUER,
    });
  });

  it.each([undefined, 'short', 'with\nnewline', 'ünicode-state'])(
    'requires a usable state: %j',
    async (state) => {
      const client = await createClient(api);
      const res = await browse().authorize(client.parameters({ state }));
      const answer = answerOf(res.headers.location);
      expect(answer.error).toBe('invalid_request');
      expect(answer.state).toBeUndefined();
    },
  );

  it('refuses repeated parameters', async () => {
    const client = await createClient(api);
    const query = new URLSearchParams(client.parameters());
    query.append('scope', 'orders:write');
    const res = await request(api.app).get(`/oauth/authorize?${query}`);
    expect(answerOf(res.headers.location).error).toBe('invalid_request');
  });

  it('refuses a client without the grant', async () => {
    const client = await createClient(api, { grantTypes: [] });
    const res = await browse().authorize(client.parameters());
    expect(answerOf(res.headers.location).error).toBe('unauthorized_client');
  });

  it('refuses the scope of another application of the organization', async () => {
    const client = await createClient(api);
    const other = await createClient(api, { organization: client.organization });
    await api.create.oauthScope({ ...other.context, key: 'invoices:read' });
    const res = await browse().authorize(client.parameters({ scope: 'invoices:read' }));
    expect(answerOf(res.headers.location).error).toBe('invalid_scope');
  });

  it('is recorded without the values that were sent', async () => {
    const client = await createClient(api);
    await browse().authorize(client.parameters({ scope: 'secret:thing' }));
    await browse().authorize(client.parameters({ redirect_uri: 'https://evil.example' }));
    const events = await api.auditEvents(client.organization.id, 'oauth.authorization_rejected');
    expect(events.map(({ metadata }) => metadata)).toEqual(
      expect.arrayContaining([
        { error: 'invalid_scope', requestId: expect.any(String) },
        { error: 'INVALID_REDIRECT_URI', requestId: expect.any(String) },
      ]),
    );
    expect(events).toHaveLength(2);
  });
});

describe('native clients', () => {
  const native = (redirectUris) => createClient(api, { applicationType: 'NATIVE', redirectUris });

  it('may use any port of a registered loopback address, and nothing else', async () => {
    const client = await native(['http://127.0.0.1/callback']);
    const statusFor = async (redirectUri) =>
      (await browse().authorize(client.parameters({ redirect_uri: redirectUri }))).status;
    expect(await statusFor('http://127.0.0.1:51004/callback')).toBe(302);
    expect(await statusFor('http://127.0.0.1:51004/other')).toBe(400);
    expect(await statusFor('http://localhost:51004/callback')).toBe(400);
    expect(await statusFor('http://[::1]:51004/callback')).toBe(400);
    expect(await statusFor('https://127.0.0.1:51004/callback')).toBe(400);
  });

  it('does not extend that to other clients', async () => {
    const client = await createClient(api, {
      applicationType: 'SPA',
      redirectUris: ['http://127.0.0.1/callback'],
    });
    const res = await browse().authorize(
      client.parameters({ redirect_uri: 'http://127.0.0.1:51004/callback' }),
    );
    expect(res.status).toBe(400);
  });

  it('asks for consent every time, because others can claim the address', async () => {
    const redirectUri = 'com.example.app:/callback';
    const client = await native([redirectUri]);
    const browser = browse();
    const changes = { redirect_uri: redirectUri };
    await client.getCode(browser, changes);
    const again = await browser.authorize(client.parameters(changes));
    const step = await browser.interact(interactionIdOf(again));
    expect(step.body.step).toBe('CONSENT');
    const silent = await browser.authorize(client.parameters({ ...changes, prompt: 'none' }));
    expect(answerOf(silent.headers.location).error).toBe('consent_required');
  });
});

describe('signing in and giving consent', () => {
  it('leads to a code, and issues none before that', async () => {
    const client = await createClient(api);
    const browser = browse();
    const started = await browser.authorize(
      client.parameters({ scope: 'orders:read orders:write' }),
    );
    expect(started.status).toBe(302);
    expect(started.headers['cache-control']).toBe('no-store');
    const id = interactionIdOf(started);

    const first = await browser.interact(id);
    expect(first.body).toEqual({
      step: 'SIGN_IN',
      application: { name: 'Orders' },
      organization: { name: client.organization.name },
      redirectUri: REDIRECT_URI,
      loginHint: null,
      isPasswordAllowed: true,
      sso: { providerName: null, isByEmail: false, problem: null },
    });

    const second = await browser.interact(id, 'sign-in', {
      email: client.endUser.email,
      password: PASSWORD,
    });
    const { application, organization, redirectUri } = first.body;
    expect(second.body).toEqual({
      application,
      organization,
      redirectUri,
      step: 'CONSENT',
      account: { id: client.endUser.id, name: 'Ada', email: client.endUser.email },
      scopes: [
        { key: 'orders:read', description: 'Read your orders' },
        { key: 'orders:write', description: 'Change your orders' },
      ],
    });
    expect(await countCodes(client)).toBe(0);

    const third = await browser.interact(id, 'approve', {
      endUserId: client.endUser.id,
      scopes: ['orders:write', 'orders:read'],
    });
    expect(answerOf(third.body.redirectTo)).toEqual({
      code: expect.stringMatching(/^[\w-]{43}$/),
      state: 'state-123456',
      iss: TEST_ISSUER,
    });
    expect(await countCodes(client)).toBe(1);
    // The request is finished.
    expect((await browser.interact(id)).status).toBe(404);
  });

  it('sets cookies that scripts and other sites cannot use', async () => {
    const client = await createClient(api);
    const browser = browse();
    const started = await browser.authorize(client.parameters());
    const { res } = await client.signIn(browser);
    const cookies = [...started.headers['set-cookie'], ...res.headers['set-cookie']];
    expect(cookies).toHaveLength(2);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/^__Host-/);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Secure/);
      expect(cookie).toMatch(/SameSite=Lax/);
    }
  });

  it('refuses a wrong password, and stays at the first step', async () => {
    const client = await createClient(api);
    const browser = browse();
    const id = interactionIdOf(await browser.authorize(client.parameters()));
    const res = await browser.interact(id, 'sign-in', {
      email: client.endUser.email,
      password: 'not the right password',
    });
    expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_CREDENTIALS']);
    expect((await browser.interact(id)).body.step).toBe('SIGN_IN');
  });

  it('refuses an administrative user who is not an end user', async () => {
    const owned = await api.createOrganization();
    const client = await createClient(api, { organization: owned.organization });
    const passwordHash = await api.passwordHasher.hash(PASSWORD);
    await api.store.userCredentials.setPassword({ userId: owned.owner.id, passwordHash });
    const browser = browse();
    const id = interactionIdOf(await browser.authorize(client.parameters()));
    const res = await browser.interact(id, 'sign-in', {
      email: owned.owner.email,
      password: PASSWORD,
    });
    expect(res.status).toBe(401);
  });

  it('refuses the end user of another organization', async () => {
    const [client, other] = await Promise.all([createClient(api), createClient(api)]);
    const browser = browse();
    const id = interactionIdOf(await browser.authorize(client.parameters()));
    const { email } = other.endUser;
    const res = await browser.interact(id, 'sign-in', { email, password: PASSWORD });
    expect(res.status).toBe(401);
  });

  it('works only in the browser that started it', async () => {
    const client = await createClient(api);
    const { id } = await client.signIn(browse());
    const other = browse();
    await other.authorize(client.parameters());
    for (const browser of [browse(), other]) {
      expect((await browser.interact(id)).status).toBe(404);
      expect((await browser.interact(id, 'deny')).status).toBe(404);
    }
  });

  it('accepts changes only from the sign-in page', async () => {
    const client = await createClient(api);
    const browser = browse();
    const { id } = await client.signIn(browser);
    const body = { endUserId: client.endUser.id, scopes: ['orders:read'] };
    for (const origin of ['https://client.example', 'null', '']) {
      const res = await browser.interact(id, 'approve', body, origin);
      expect(res.status).toBe(403);
    }
    expect(await countCodes(client)).toBe(0);
    expect((await browser.interact(id, 'approve', body)).status).toBe(200);
  });

  it('refuses to approve before signing in, for another account, or other scopes', async () => {
    const client = await createClient(api);
    const other = await createClient(api, { organization: client.organization });
    const browser = browse();
    const body = { endUserId: client.endUser.id, scopes: ['orders:read'] };
    const started = interactionIdOf(await browser.authorize(client.parameters()));
    expect((await browser.interact(started, 'approve', body)).status).toBe(409);

    const { id } = await client.signIn(browser);
    for (const changes of [
      { endUserId: other.endUser.id },
      { scopes: ['orders:read', 'orders:write'] },
      { scopes: ['orders:write'] },
    ]) {
      const res = await browser.interact(id, 'approve', { ...body, ...changes });
      expect([res.status, res.body.error.code]).toEqual([409, 'ACCOUNT_CHANGED']);
    }
    expect(await countCodes(client)).toBe(0);
    expect(await api.db.oAuthConsent.count({ where: client.context })).toBe(0);
  });

  it('issues one code for several approvals at once', async () => {
    const client = await createClient(api);
    const browser = browse();
    const { id } = await client.signIn(browser);
    const body = { endUserId: client.endUser.id, scopes: ['orders:read'] };
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => browser.interact(id, 'approve', body)),
    );
    expect(statusesOf(responses)).toEqual([200, 404, 404, 404, 404]);
    expect(await countCodes(client)).toBe(1);
  });

  it('refuses when the client was disabled, or the redirect URI removed, meanwhile', async () => {
    for (const data of [{ status: 'DISABLED' }, { redirectUris: [] }, { grantTypes: [] }]) {
      const client = await createClient(api);
      const browser = browse();
      const { id } = await client.signIn(browser);
      await api.db.application.update({ where: { id: client.application.id }, data });
      const body = { endUserId: client.endUser.id, scopes: ['orders:read'] };
      expect((await browser.interact(id, 'approve', body)).status).toBe(404);
    }
  });

  it('refuses when the end user was suspended meanwhile', async () => {
    const client = await createClient(api);
    const browser = browse();
    const { id } = await client.signIn(browser);
    await api.db.endUser.update({
      where: { id: client.endUser.id },
      data: { status: 'SUSPENDED' },
    });
    const body = { endUserId: client.endUser.id, scopes: ['orders:read'] };
    expect((await browser.interact(id, 'approve', body)).status).toBe(409);
    expect((await browser.interact(id)).body.step).toBe('SIGN_IN');
  });

  it('returns access_denied when the end user refuses', async () => {
    const client = await createClient(api);
    const browser = browse();
    const { id } = await client.signIn(browser);
    const res = await browser.interact(id, 'deny');
    expect(answerOf(res.body.redirectTo)).toMatchObject({
      error: 'access_denied',
      state: 'state-123456',
    });
    expect(await api.db.oAuthConsent.count({ where: client.context })).toBe(0);
    const [event] = await api.auditEvents(client.organization.id, 'oauth.consent_denied');
    expect(event.metadata).toEqual({
      endUserId: client.endUser.id,
      scopes: ['orders:read'],
      requestId: expect.any(String),
    });
  });

  it('lets someone continue with another account', async () => {
    const client = await createClient(api);
    const browser = browse();
    const { id } = await client.signIn(browser);
    const used = new Map(browser.jar);
    const res = await browser.interact(id, 'sign-out');
    expect(res.body.step).toBe('SIGN_IN');
    // The old cookie is worthless, even if someone kept it.
    used.forEach((value, name) => browser.jar.set(name, value));
    expect((await browser.interact(id)).body.step).toBe('SIGN_IN');
  });

  it('counts password attempts together with the sign-in of the application', async () => {
    const client = await createClient(api);
    const address = randomAddress();
    const { organizationId, applicationId } = client.context;
    const path = `/organizations/${organizationId}/applications/${applicationId}/auth/login`;
    const wrong = { email: client.endUser.email, password: 'not the right password' };
    const stranger = api.asStranger(address);
    for (let i = 0; i < 9; i += 1) await stranger.post(path, wrong);
    const browser = createBrowser(api.app, address);
    const id = interactionIdOf(await browser.authorize(client.parameters()));
    expect((await browser.interact(id, 'sign-in', wrong)).status).toBe(401);
    expect((await browser.interact(id, 'sign-in', wrong)).status).toBe(429);
  });
});

describe('a later request', () => {
  it('is answered at once when everything was approved before', async () => {
    const client = await createClient(api);
    const browser = browse();
    await client.getCode(browser);
    for (const prompt of [undefined, 'none']) {
      const res = await browser.authorize(client.parameters({ prompt }));
      expect(answerOf(res.headers.location).code).toBeDefined();
    }
    expect(await api.db.oAuthConsent.count({ where: client.context })).toBe(1);
  });

  it('asks again for scopes that were not approved, and then keeps both', async () => {
    const client = await createClient(api);
    const browser = browse();
    await client.getCode(browser);
    const changes = { scope: 'orders:read orders:write' };
    const silent = await browser.authorize(client.parameters({ ...changes, prompt: 'none' }));
    expect(answerOf(silent.headers.location).error).toBe('consent_required');
    await client.getCode(browser, changes);
    const consents = await api.store.oauthConsents.find(client.owner);
    expect(consents.scopes.map(({ key }) => key)).toEqual(['orders:read', 'orders:write']);
  });

  it('with prompt=consent asks although nothing is new', async () => {
    const client = await createClient(api);
    const browser = browse();
    await client.getCode(browser);
    const res = await browser.authorize(client.parameters({ prompt: 'consent' }));
    expect((await browser.interact(interactionIdOf(res))).body.step).toBe('CONSENT');
  });

  it('with prompt=login needs the password again', async () => {
    const client = await createClient(api);
    const browser = browse();
    await client.getCode(browser);
    const res = await browser.authorize(client.parameters({ prompt: 'login' }));
    const id = interactionIdOf(res);
    expect((await browser.interact(id)).body.step).toBe('SIGN_IN');
    const body = { endUserId: client.endUser.id, scopes: ['orders:read'] };
    expect((await browser.interact(id, 'approve', body)).status).toBe(409);
    const next = await browser.interact(id, 'sign-in', {
      email: client.endUser.email,
      password: PASSWORD,
    });
    expect(answerOf(next.body.redirectTo).code).toBeDefined();
  });

  it('with prompt=none returns login_required without a sign-in', async () => {
    const client = await createClient(api);
    const res = await browse().authorize(client.parameters({ prompt: 'none' }));
    expect(answerOf(res.headers.location)).toMatchObject({
      error: 'login_required',
      state: 'state-123456',
    });
  });

  it('does not use the sign-in of another application or organization', async () => {
    const client = await createClient(api);
    const sameOrganization = await createClient(api, {
      organization: client.organization,
      endUser: client.endUser,
    });
    const other = await createClient(api);
    const browser = browse();
    await client.getCode(browser);
    const [name, value] = [...browser.jar].find(([key]) => key.includes('signin'));
    for (const { application, parameters } of [sameOrganization, other]) {
      // Even when the cookie is given the name that belongs to the other one.
      browser.jar.set(name.replace(client.application.id, application.id), value);
      const res = await browser.authorize(parameters({ prompt: 'none' }));
      expect(answerOf(res.headers.location).error).toBe('login_required');
    }
  });

  it('needs a new sign-in once the session has ended', async () => {
    const past = new Date(Date.now() - 1000);
    const start = new Date(0);
    for (const data of [
      { revokedAt: new Date(), revokedReason: 'REVOKED_BY_OWNER' },
      { createdAt: start, lastActivityAt: start, idleExpiresAt: past, expiresAt: past },
    ]) {
      const client = await createClient(api);
      const browser = browse();
      await client.getCode(browser);
      await api.db.endUserSession.updateMany({ where: client.context, data });
      const res = await browser.authorize(client.parameters({ prompt: 'none' }));
      expect(answerOf(res.headers.location).error).toBe('login_required');
    }
  });
});

describe('scopes that need a permission', () => {
  async function createGuarded() {
    const client = await createClient(api);
    const { context, scopes, endUser } = client;
    const [permission, role] = await Promise.all([
      api.create.applicationPermission({ ...context, key: 'orders:write' }),
      api.create.applicationRole(context),
    ]);
    await api.db.applicationRolePermission.create({
      data: { ...context, roleId: role.id, permissionId: permission.id },
    });
    await api.db.oAuthScope.update({
      where: { id: scopes[1].id },
      data: { permissionId: permission.id },
    });
    const data = { ...context, endUserId: endUser.id, roleId: role.id };
    return {
      client,
      assign: () => api.db.endUserRoleAssignment.create({ data }),
      unassign: () => api.db.endUserRoleAssignment.deleteMany({ where: data }),
    };
  }

  it('are not offered to an end user without it', async () => {
    const { client } = await createGuarded();
    const { res } = await client.signIn(browse(), { scope: 'orders:read orders:write' });
    expect(res.body.scopes.map(({ key }) => key)).toEqual(['orders:read']);
  });

  it('lead to access_denied when nothing else was asked for', async () => {
    const { client } = await createGuarded();
    const { res } = await client.signIn(browse(), { scope: 'orders:write' });
    expect(answerOf(res.body.redirectTo).error).toBe('access_denied');
  });

  it('are lost with the next token when the permission is taken away', async () => {
    const { client, assign, unassign } = await createGuarded();
    await assign();
    const tokens = await client.getTokens(browse(), { scope: 'orders:read orders:write' });
    expect(tokens.scope).toBe('orders:read orders:write');
    await unassign();
    const checked = await client.call('introspect', { token: tokens.access_token });
    expect(checked.body.scope).toBe('orders:read');
    expect((await client.refresh(tokens.refresh_token)).body.scope).toBe('orders:read');
  });
});

it('answers temporarily_unavailable when requests cannot be remembered', async () => {
  const failing = await createTestApi({
    pendingRequests: { save: () => Promise.reject(new Error('Redis is down')) },
  });
  try {
    const client = await createClient(failing);
    const res = await createBrowser(failing.app).authorize(client.parameters());
    expect(answerOf(res.headers.location).error).toBe('temporarily_unavailable');
  } finally {
    await failing.close();
  }
});
