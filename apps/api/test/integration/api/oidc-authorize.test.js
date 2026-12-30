import request from 'supertest';
import {
  ageSignIns,
  answerOf,
  createBrowser,
  createClient,
  interactionIdOf,
  PASSWORD,
  validateIdToken,
} from '../support/oauth.js';
import { createTestApi, randomAddress, TEST_ORIGIN } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const ALL = ['openid', 'profile', 'email'];
const createOidcClient = (options) => createClient(api, { oidcScopes: ALL, ...options });
const browse = () => createBrowser(api.app);
const nowInSeconds = () => Math.floor(Date.now() / 1000);

describe('an ID token', () => {
  it('says who signed in, to which client, when and how', async () => {
    const client = await createOidcClient();
    const tokens = await client.getTokens(browse(), {
      scope: 'openid orders:read',
      nonce: 'n-0S6_WzA2Mj',
    });
    expect(tokens.scope).toBe('openid orders:read');
    const claims = await validateIdToken(api, client, tokens.id_token);
    expect(claims).toEqual({
      iss: expect.any(String),
      sub: client.endUser.id,
      aud: client.application.clientId,
      iat: expect.any(Number),
      exp: claims.iat + 300,
      auth_time: expect.any(Number),
      amr: ['pwd'],
      acr: 'urn:identityhub:acr:single-factor',
      nonce: 'n-0S6_WzA2Mj',
    });
    expect(Math.abs(claims.auth_time - nowInSeconds())).toBeLessThan(10);
  });

  it('is issued only with openid', async () => {
    const client = await createOidcClient();
    const tokens = await client.getTokens(browse(), { nonce: 'ignored-without-openid' });
    expect(tokens).not.toHaveProperty('id_token');
    const [code] = await api.db.oAuthAuthorizationCode.findMany({ where: client.context });
    expect(code.nonce).toBeNull();
  });

  it('works for public clients, and with openid as the only scope', async () => {
    const client = await createOidcClient({ applicationType: 'SPA' });
    const tokens = await client.getTokens(browse(), { scope: 'openid' });
    const claims = await validateIdToken(api, client, tokens.id_token);
    expect(claims).not.toHaveProperty('nonce');
    expect(claims.sub).toBe(client.endUser.id);
  });

  it('fails validation for another client, or when it was altered', async () => {
    const [client, other] = [await createOidcClient(), await createOidcClient()];
    const { id_token: token } = await client.getTokens(browse(), { scope: 'openid' });
    await expect(validateIdToken(api, other, token)).rejects.toMatchObject({ claim: 'aud' });
    const [header, payload, signature] = token.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url'));
    const forged = Buffer.from(JSON.stringify({ ...claims, sub: other.endUser.id }));
    await expect(
      validateIdToken(api, client, [header, forged.toString('base64url'), signature].join('.')),
    ).rejects.toMatchObject({ code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
  });

  it('is not accepted by any endpoint as an access token', async () => {
    const client = await createOidcClient();
    const { id_token: token } = await client.getTokens(browse(), { scope: 'openid' });
    const { organizationId, applicationId } = client.context;
    const paths = [
      '/oauth/userinfo',
      '/api/v1/me',
      `/api/v1/organizations/${organizationId}`,
      `/api/v1/organizations/${organizationId}/applications/${applicationId}/auth/me`,
    ];
    for (const path of paths) {
      const res = await request(api.app).get(path).set('Authorization', `Bearer ${token}`);
      expect([path, res.status]).toEqual([path, 401]);
    }
    expect((await client.call('introspect', { token })).body).toEqual({ active: false });
  });

  it('comes again when refreshing: same person and sign-in, without the nonce', async () => {
    const client = await createOidcClient();
    const browser = browse();
    await client.getCode(browser, { scope: 'openid' });
    const authTime = await ageSignIns(api, client, 1000);
    const first = await client.getTokens(browser, { scope: 'openid', nonce: 'first-nonce' });
    const before = await validateIdToken(api, client, first.id_token);
    expect(before.auth_time).toBe(authTime);

    const { body: second } = await client.refresh(first.refresh_token);
    const { iat, exp, nonce, ...after } = await validateIdToken(api, client, second.id_token);
    expect(after).toEqual({
      iss: before.iss,
      sub: before.sub,
      aud: before.aud,
      auth_time: authTime,
      amr: ['pwd'],
      acr: 'urn:identityhub:acr:single-factor',
    });
    expect([nonce, exp - iat]).toEqual([undefined, 300]);
    expect(iat).toBeGreaterThanOrEqual(before.iat);
  });

  it('stops when openid is given up, withdrawn or switched off', async () => {
    const client = await createOidcClient();
    const scope = 'openid orders:read';
    const first = await client.getTokens(browse(), { scope });
    const { body: narrowed } = await client.refresh(first.refresh_token, { scope: 'orders:read' });
    expect(narrowed).not.toHaveProperty('id_token');

    await api.db.oAuthScope.deleteMany({ where: { ...client.context, key: 'openid' } });
    const { body: later } = await client.refresh(narrowed.refresh_token);
    expect(later.scope).toBe('orders:read');
    expect(later).not.toHaveProperty('id_token');
  });

  it('is recorded, and the nonce is forgotten once it was used', async () => {
    const client = await createOidcClient();
    const code = await client.getCode(browse(), { scope: 'openid', nonce: 'my-nonce-1' });
    const findCode = () => api.db.oAuthAuthorizationCode.findFirst({ where: client.context });
    expect((await findCode()).nonce).toBe('my-nonce-1');
    await client.exchange(code);
    expect((await findCode()).nonce).toBeNull();

    const events = await api.auditEvents(client.organization.id, 'oidc.id_token_issued');
    expect(events.map(({ resourceId, metadata }) => ({ resourceId, metadata }))).toEqual([
      {
        resourceId: client.application.id,
        metadata: {
          endUserId: client.endUser.id,
          sessionId: expect.any(String),
          requestId: expect.any(String),
        },
      },
    ]);
  });
});

describe('the nonce', () => {
  it('cannot be replaced at the token endpoint', async () => {
    const client = await createOidcClient();
    const code = await client.getCode(browse(), { scope: 'openid', nonce: 'original-nonce' });
    const { body } = await client.exchange(code, { nonce: 'replaced-nonce' });
    expect((await validateIdToken(api, client, body.id_token)).nonce).toBe('original-nonce');

    const plain = await client.getCode(browse(), { scope: 'openid' });
    const { body: without } = await client.exchange(plain, { nonce: 'added-nonce' });
    expect(await validateIdToken(api, client, without.id_token)).not.toHaveProperty('nonce');
  });

  it('belongs to one code', async () => {
    const client = await createOidcClient();
    const browser = browse();
    const codes = [];
    for (const nonce of ['nonce-a', 'nonce-b']) {
      codes.push([nonce, await client.getCode(browser, { scope: 'openid', nonce })]);
    }
    for (const [nonce, code] of codes.reverse()) {
      const { body } = await client.exchange(code);
      expect((await validateIdToken(api, client, body.id_token)).nonce).toBe(nonce);
    }
  });

  it.each(['a'.repeat(501), 'with\nnewline', 'ünicode'])('is refused: %j', async (nonce) => {
    const client = await createOidcClient();
    const res = await browse().authorize(client.parameters({ scope: 'openid', nonce }));
    expect(answerOf(res.headers.location).error).toBe('invalid_request');
  });

  it('is returned unchanged up to the longest one', async () => {
    const client = await createOidcClient();
    const nonce = `${'~ "\\'.repeat(125)}`;
    const { id_token: token } = await client.getTokens(browse(), { scope: 'openid', nonce });
    expect((await validateIdToken(api, client, token)).nonce).toBe(nonce);
  });
});

describe('the scopes of OpenID Connect', () => {
  it.each(['profile', 'email', 'orders:read email'])('%j needs openid', async (scope) => {
    const client = await createOidcClient();
    const res = await browse().authorize(client.parameters({ scope }));
    expect(answerOf(res.headers.location).error).toBe('invalid_scope');
  });

  it('must be switched on one by one', async () => {
    const client = await createOidcClient({ oidcScopes: ['openid'] });
    const res = await browse().authorize(client.parameters({ scope: 'openid email' }));
    expect(answerOf(res.headers.location).error).toBe('invalid_scope');
  });

  it('are shown to the end user, and need their consent', async () => {
    const client = await createOidcClient();
    const browser = browse();
    const { res } = await client.signIn(browser, { scope: 'openid email' });
    expect(res.body.step).toBe('CONSENT');
    expect(res.body.scopes.map(({ key }) => key)).toEqual(['email', 'openid']);
    // More than was approved needs another question.
    await client.getCode(browser, { scope: 'openid' });
    const silent = client.parameters({ scope: 'openid email', prompt: 'none' });
    expect(answerOf((await browser.authorize(silent)).headers.location).error).toBe(
      'consent_required',
    );
  });
});

describe('max_age', () => {
  const step = async (browser, res) => (await browser.interact(interactionIdOf(res))).body.step;

  it('accepts a sign-in that is recent enough, and asks again after that', async () => {
    const client = await createOidcClient();
    const browser = browse();
    await client.getCode(browser, { scope: 'openid' });
    await ageSignIns(api, client, 100);
    const parameters = (changes) => client.parameters({ scope: 'openid', ...changes });

    const recent = await browser.authorize(parameters({ max_age: '200' }));
    expect(answerOf(recent.headers.location).code).toBeDefined();
    const old = await browser.authorize(parameters({ max_age: '50' }));
    expect(await step(browser, old)).toBe('SIGN_IN');
    const silent = await browser.authorize(parameters({ max_age: '50', prompt: 'none' }));
    expect(answerOf(silent.headers.location).error).toBe('login_required');
    // An empty one counts as left out.
    const empty = await browser.authorize(parameters({ max_age: '' }));
    expect(answerOf(empty.headers.location).code).toBeDefined();
  });

  it('of 0 always asks, and the new sign-in counts', async () => {
    const client = await createOidcClient();
    const browser = browse();
    await client.getCode(browser, { scope: 'openid' });
    const authTime = await ageSignIns(api, client, 100);
    const changes = { scope: 'openid', max_age: '0' };
    expect(await step(browser, await browser.authorize(client.parameters(changes)))).toBe(
      'SIGN_IN',
    );
    const { id_token: token } = await client.getTokens(browser, changes);
    const claims = await validateIdToken(api, client, token);
    expect(claims.auth_time).toBeGreaterThan(authTime + 50);
  });

  it('counts from the password, not from the last use of the session', async () => {
    const client = await createOidcClient();
    const browser = browse();
    await client.getCode(browser, { scope: 'openid' });
    await ageSignIns(api, client, 500);
    await client.getTokens(browser, { scope: 'openid' });
    const res = await browser.authorize(client.parameters({ scope: 'openid', max_age: '300' }));
    expect(await step(browser, res)).toBe('SIGN_IN');
  });

  it('also applies without openid', async () => {
    const client = await createOidcClient();
    const browser = browse();
    await client.getCode(browser);
    await ageSignIns(api, client, 100);
    const res = await browser.authorize(client.parameters({ max_age: '50', prompt: 'none' }));
    expect(answerOf(res.headers.location).error).toBe('login_required');
  });

  it('does not trust a sign-in that did not record its time', async () => {
    const client = await createOidcClient();
    const browser = browse();
    await client.getCode(browser);
    await api.db.endUserSession.updateMany({
      where: { ...client.context, type: 'BROWSER' },
      data: { authenticatedAt: null, authenticationMethods: [] },
    });
    const res = await browser.authorize(client.parameters({ prompt: 'none' }));
    expect(answerOf(res.headers.location).error).toBe('login_required');
  });
});

describe('prompt', () => {
  it('none returns an ID token for the current sign-in, and never a page', async () => {
    const client = await createOidcClient();
    const browser = browse();
    const changes = { scope: 'openid', prompt: 'none' };
    const refused = await browser.authorize(client.parameters(changes));
    expect(answerOf(refused.headers.location).error).toBe('login_required');
    await client.getCode(browser, { scope: 'openid' });
    const { id_token: token } = await client.getTokens(browser, changes);
    expect((await validateIdToken(api, client, token)).sub).toBe(client.endUser.id);
  });

  it('login with consent asks for both', async () => {
    const client = await createOidcClient();
    const browser = browse();
    await client.getCode(browser, { scope: 'openid' });
    const authTime = await ageSignIns(api, client, 100);
    const id = interactionIdOf(
      await browser.authorize(client.parameters({ scope: 'openid', prompt: 'login consent' })),
    );
    expect((await browser.interact(id)).body.step).toBe('SIGN_IN');
    const next = await browser.interact(id, 'sign-in', {
      email: client.endUser.email,
      password: PASSWORD,
    });
    expect(next.body.step).toBe('CONSENT');
    const done = await browser.interact(id, 'approve', {
      endUserId: client.endUser.id,
      scopes: ['openid'],
    });
    const { body } = await client.exchange(answerOf(done.body.redirectTo).code);
    const claims = await validateIdToken(api, client, body.id_token);
    expect(claims.auth_time).toBeGreaterThan(authTime + 50);
  });
});

describe('login_hint and other parameters', () => {
  it('fills in an email address, until someone wants another account', async () => {
    const client = await createOidcClient();
    const browser = browse();
    const parameters = client.parameters({ scope: 'openid', login_hint: ' Ada@Example.com ' });
    const id = interactionIdOf(await browser.authorize(parameters));
    expect((await browser.interact(id)).body.loginHint).toBe('ada@example.com');
    expect((await browser.interact(id, 'sign-out')).body.loginHint).toBeNull();
  });

  it('says nothing about whether the account exists, and leaves out anything else', async () => {
    const client = await createOidcClient();
    const hintFor = async (hint) => {
      const browser = browse();
      const res = await browser.authorize(client.parameters({ login_hint: hint }));
      return (await browser.interact(interactionIdOf(res))).body;
    };
    const [known, unknown] = [
      await hintFor(client.endUser.email),
      await hintFor('nobody@customer.example'),
    ];
    expect({ ...known, loginHint: null }).toEqual({ ...unknown, loginHint: null });
    expect((await hintFor('<script>alert(1)</script>')).loginHint).toBeNull();
  });

  it('accepts requests that ask for optional features, which the metadata denies', async () => {
    const client = await createOidcClient();
    const parameters = client.parameters({
      scope: 'openid',
      display: 'popup',
      ui_locales: 'de fr',
      acr_values: 'urn:mace:incommon:iap:silver',
      claims: JSON.stringify({ id_token: { email: null, acr: null } }),
    });
    const { id_token: token } = await client.getTokens(browse(), parameters);
    const claims = await validateIdToken(api, client, token);
    expect(claims).not.toHaveProperty('email');
    // Not the class that was asked for, but what really happened.
    expect(claims.acr).toBe('urn:identityhub:acr:single-factor');
  });
});

describe('POST /oauth/authorize', () => {
  it('works like GET, and never answers another website directly', async () => {
    const client = await createOidcClient();
    const browser = browse();
    const parameters = client.parameters({ scope: 'openid', state: 'a+b & c=d %20 ~' });
    const first = await browser.authorizeWithForm(parameters);
    expect(new URL(first.headers.location).origin).toBe(TEST_ORIGIN);
    await client.getCode(browser, { scope: 'openid' });
    const second = await browser.authorizeWithForm(parameters);
    expect(answerOf(second.headers.location)).toMatchObject({
      code: expect.any(String),
      state: 'a+b & c=d %20 ~',
    });
  });

  it('keeps repeated parameters, so that they are refused', async () => {
    const client = await createOidcClient();
    const form = new URLSearchParams(client.parameters());
    form.append('scope', 'openid');
    const res = await browse().authorizeWithForm(form.toString());
    expect(answerOf(res.headers.location).error).toBe('invalid_request');
  });

  it.each([
    ['json', { client_id: 'x' }],
    ['form', `state=${'a'.repeat(9000)}`],
  ])('refuses what it cannot use: %s', async (type, body) => {
    const send = (req) => req.set('X-Forwarded-For', randomAddress()).redirects(1);
    const res = await send(request(api.app).post('/oauth/authorize').type(type).send(body));
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
  });
});

it('records which requests were for OpenID Connect', async () => {
  const client = await createOidcClient();
  await browse().authorize(client.parameters({ scope: 'openid', prompt: 'none' }));
  await browse().authorize(client.parameters({ prompt: 'none' }));
  await browse().authorize(client.parameters({ scope: 'openid', max_age: 'x' }));
  const events = await api.auditEvents(client.organization.id, 'oauth.authorization_rejected');
  const rejected = events.map(({ metadata: { error, isOpenId } }) => `${error} ${isOpenId}`);
  expect(rejected.sort()).toEqual([
    'invalid_request true',
    'login_required true',
    'login_required undefined',
  ]);
});
