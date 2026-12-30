import { randomUUID } from 'node:crypto';
import { createOidcIdp } from '../../support/oidc-idp.js';
import {
  ageSignIns,
  answerOf,
  createBrowser,
  createClient,
  interactionIdOf,
  PASSWORD,
  validateIdToken,
} from '../support/oauth.js';
import { createSsoClient } from '../support/sso.js';
import { createTestApi, TEST_ISSUER, TEST_ORIGIN } from '../support/test-api.js';

let api;
let idp;
beforeAll(async () => {
  [api, idp] = await Promise.all([createTestApi(), createOidcIdp()]);
});
afterAll(() => Promise.all([api.close(), idp.close()]));
const setUp = (options) => createSsoClient(api, { idp, ...options });
const now = () => Math.floor(Date.now() / 1000);

describe('signing in with an existing identity', () => {
  it('gives the client a code and tokens of IdentityHub, and nothing of the provider', async () => {
    const sso = await setUp();
    await sso.link();
    const authTime = now() - 100;
    const { tokens, endUserId } = await sso.getTokens(
      { parameters: { nonce: 'client-nonce' } },
      { claims: { auth_time: authTime, amr: ['pwd', 'otp'], acr: 'high' } },
    );

    expect(endUserId).toBe(sso.client.endUser.id);
    const claims = await validateIdToken(api, sso.client, tokens.id_token);
    expect(claims).toMatchObject({
      iss: TEST_ISSUER,
      sub: endUserId,
      nonce: 'client-nonce',
      auth_time: authTime,
      amr: ['pwd', 'otp'],
    });
    // Its meaning belongs to the provider.
    expect(claims.acr).toBe('urn:identityhub:acr:single-factor');
    expect(JSON.stringify(tokens)).not.toContain('upstream');

    const sessions = await api.db.endUserSession.findMany({ where: { endUserId } });
    expect(sessions.map(({ type, ssoConnectionId }) => [type, ssoConnectionId]).sort()).toEqual([
      ['BROWSER', sso.connection.id],
      ['OAUTH', sso.connection.id],
    ]);
    const { lastAuthenticatedAt } = await api.db.endUserIdentity.findFirst({
      where: { ssoConnectionId: sso.connection.id },
    });
    expect(Date.now() - lastAuthenticatedAt.getTime()).toBeLessThan(10_000);
    expect(await api.db.membership.count({ where: { organizationId: sso.organizationId } })).toBe(
      1,
    );
  });

  it('keeps the state and nonce of the client apart from its own', async () => {
    const sso = await setUp();
    await sso.link();
    const { url, browser, id } = await sso.begin({ parameters: { nonce: 'client-nonce' } });
    const sent = new URL(url).searchParams;
    expect(sent.get('state')).not.toBe('state-123456');
    expect(sent.get('nonce')).not.toBe('client-nonce');
    const res = await sso.finish({ browser, url });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(`${TEST_ORIGIN}/authorize?request=${id}`);
    const { body } = await browser.interact(id);
    const approved = await browser.interact(id, 'approve', {
      endUserId: body.account.id,
      scopes: body.scopes.map(({ key }) => key),
    });
    expect(answerOf(approved.body.redirectTo)).toMatchObject({
      state: 'state-123456',
      iss: TEST_ISSUER,
    });
  });

  it('goes straight back to the client when consent was given before', async () => {
    const sso = await setUp();
    await sso.link();
    await sso.getTokens();
    const { res } = await sso.signIn();
    expect(res.headers.location).toMatch(/^https:\/\/client\.example\/callback\?code=/);
  });

  it('is remembered for the next request of the same browser', async () => {
    const sso = await setUp();
    await sso.link();
    const { browser } = await sso.getTokens();
    const parameters = sso.client.parameters({ scope: 'openid', prompt: 'none' });
    expect(answerOf((await browser.authorize(parameters)).headers.location)).toHaveProperty('code');
  });

  it('refreshes without asking the provider again', async () => {
    const sso = await setUp();
    await sso.link();
    const { tokens } = await sso.getTokens();
    const calls = idp.calls.length;
    const res = await sso.client.refresh(tokens.refresh_token);
    expect(res.status).toBe(200);
    expect(idp.calls).toHaveLength(calls);
    // Nothing is made up about a sign-in that the provider said nothing about.
    const claims = await validateIdToken(api, sso.client, res.body.id_token);
    expect(claims).not.toHaveProperty('auth_time');
    expect(claims).not.toHaveProperty('amr');
  });

  it('still needs the PKCE verifier of the client', async () => {
    const sso = await setUp();
    await sso.link();
    await sso.getTokens();
    const { res } = await sso.signIn();
    const { code } = answerOf(res.headers.location);
    expect((await sso.client.exchange(code, { code_verifier: 'x'.repeat(43) })).body.error).toBe(
      'invalid_grant',
    );
  });

  it('ends the sign-in of another account in this browser', async () => {
    const sso = await setUp();
    const other = await api.create.endUser({ organizationId: sso.organizationId });
    await sso.link('subject-2', other.id);
    const browser = createBrowser(api.app);
    await sso.client.signIn(browser);
    await sso.signIn(
      { browser, parameters: { prompt: 'login' } },
      {
        claims: { sub: 'subject-2', auth_time: now() },
      },
    );
    const sessions = await api.db.endUserSession.findMany({
      where: { organizationId: sso.organizationId, type: 'BROWSER', revokedAt: null },
    });
    expect(sessions.map(({ endUserId }) => endUserId)).toEqual([other.id]);
  });
});

describe('answers that are not valid', () => {
  it.each([
    ['another issuer', { iss: 'https://evil.example' }, 'INVALID_ISSUER'],
    ['another audience', { aud: 'other' }, 'INVALID_AUDIENCE'],
    ['an expired token', { exp: now() - 3600 }, 'EXPIRED'],
    ['another nonce', { nonce: 'other' }, 'INVALID_NONCE'],
    ['no signature', { alg: 'none' }, 'INVALID_SIGNATURE'],
    ['an error', { callback: { code: null, error: 'access_denied' } }, 'REFUSED_BY_PROVIDER'],
  ])('%s signs nobody in', async (_name, answer, reason) => {
    const sso = await setUp();
    await sso.link();
    const { step } = await sso.signInToStep({}, answer);
    expect(step).toMatchObject({ step: 'SIGN_IN', sso: { problem: 'FAILED' } });
    expect(await sso.failures()).toEqual([reason]);
    const { organizationId } = sso;
    expect(await api.db.endUserSession.count({ where: { organizationId } })).toBe(0);
  });

  it('a key that is not published signs nobody in', async () => {
    const sso = await setUp();
    await sso.link();
    const { step } = await sso.signInToStep({}, { key: idp.createKey() });
    expect(step.sso.problem).toBe('FAILED');
    expect(await sso.failures()).toEqual(['INVALID_SIGNATURE']);
  });

  it('works again on the next attempt', async () => {
    const sso = await setUp();
    await sso.link();
    const { browser, id } = await sso.signIn({}, { nonce: 'other' });
    const { body } = await browser.interact(id, 'sso', {});
    await sso.finish({ browser, url: body.redirectTo });
    expect((await browser.interact(id)).body.step).toBe('CONSENT');
  });
});

describe('the transaction', () => {
  const expectPage = (res) => {
    expect(res.status).toBe(400);
    expect(res.type).toBe('text/html');
    expect(res.headers.location).toBeUndefined();
    expect(res.text).toContain('cannot be continued');
  };

  it('can be used once', async () => {
    const sso = await setUp();
    await sso.link();
    const { browser, url } = await sso.begin();
    const callback = idp.signIn(url);
    expect((await browser.visit(callback)).status).toBe(303);
    expectPage(await browser.visit(callback));
  });

  it('works once for two requests at the same time', async () => {
    const sso = await setUp();
    await sso.link();
    const { browser, url } = await sso.begin();
    const callback = idp.signIn(url);
    const all = await Promise.all([browser.visit(callback), browser.visit(callback)]);
    expect(all.map(({ status }) => status).sort()).toEqual([303, 400]);
  });

  it.each([
    ['unknown', { state: 'A'.repeat(43) }],
    ['missing', { state: null }],
    ['malformed', { state: '../x' }],
  ])('is refused when its state is %s', async (_name, callback) => {
    const sso = await setUp();
    const started = await sso.begin();
    expectPage(await sso.finish(started, { callback }));
  });

  it('is refused in another browser, and does not use the code', async () => {
    const sso = await setUp();
    await sso.link();
    const { url } = await sso.begin();
    const victim = createBrowser(api.app);
    await victim.authorize(sso.client.parameters());
    const calls = idp.calls.length;
    expectPage(await victim.visit(idp.signIn(url)));
    expect(idp.calls).toHaveLength(calls);
    expect(await sso.failures()).toEqual(['BROWSER_OR_REQUEST_UNKNOWN']);
    expect([...victim.jar.keys()].some((name) => name.includes('signin'))).toBe(false);
  });

  it('is refused at the address of another connection', async () => {
    const [sso, other] = [await setUp(), await setUp()];
    const { browser, url } = await sso.begin();
    const callback = idp.signIn(url);
    callback.pathname = callback.pathname.replace(sso.connection.id, other.connection.id);
    expectPage(await browser.visit(callback));
  });

  it('is stored without anything that can be read', async () => {
    const sso = await setUp();
    const { url } = await sso.begin();
    const keys = await api.redis.keys('sso:transaction:*');
    const values = await Promise.all(keys.map((key) => api.redis.get(key)));
    const state = new URL(url).searchParams.get('state');
    expect(keys.join()).not.toContain(state);
    expect(values.filter(Boolean).every((value) => value.startsWith('v1.'))).toBe(true);
    const ttl = await Promise.all(keys.map((key) => api.redis.ttl(key)));
    expect(Math.max(...ttl)).toBeLessThanOrEqual(600);
  });

  it('is refused after the connection was disabled', async () => {
    const sso = await setUp();
    await sso.link();
    const started = await sso.begin();
    await sso.admin.post(`${sso.connectionPath}/disable`);
    await sso.finish(started);
    expect(await sso.failures()).toEqual(['CONNECTION_NOT_ACTIVE']);
  });

  it('cannot start while Redis is down', async () => {
    const down = async () => {
      throw new Error('down');
    };
    const broken = await createTestApi({ ssoRedis: { set: down, getDel: down } });
    try {
      const sso = await createSsoClient(broken, { idp });
      await expect(sso.begin()).rejects.toMatchObject({ res: { status: 503 } });
    } finally {
      await broken.close();
    }
  });
});

describe('who someone is', () => {
  it('is refused without an account, when the connection creates none', async () => {
    const sso = await setUp();
    const { step } = await sso.signInToStep(
      {},
      {
        claims: { email: sso.client.endUser.email, email_verified: true },
      },
    );
    expect(step.sso.problem).toBe('NO_ACCESS');
    expect(await sso.failures()).toEqual(['NO_ACCOUNT']);
    // Not linked, although the email address is the same.
    expect(
      await api.db.endUserIdentity.count({ where: { ssoConnectionId: sso.connection.id } }),
    ).toBe(0);
  });

  it('creates an account when the connection may, with nothing but allowed fields', async () => {
    const sso = await setUp({ connection: { createsEndUsers: true } });
    const email = `${randomUUID()}@corp.example`;
    const { endUserId } = await sso.getTokens(
      {},
      {
        claims: {
          email: email.toUpperCase(),
          email_verified: true,
          name: 'Ada Lovelace',
          given_name: 'Ada',
          picture: 'javascript:alert(1)',
          roles: ['admin'],
          groups: ['owners'],
          metadata: { isAdmin: true },
          status: 'SUSPENDED',
        },
      },
    );
    const endUser = await api.db.endUser.findUnique({
      where: { id: endUserId },
      include: { identities: true, applicationRoles: true },
    });
    expect(endUser).toMatchObject({
      organizationId: sso.organizationId,
      email,
      // Nobody has shown that this domain is the organization's.
      emailVerifiedAt: null,
      name: 'Ada Lovelace',
      givenName: 'Ada',
      status: 'ACTIVE',
      profile: {},
      metadata: {},
      applicationRoles: [],
    });
    expect(endUser.identities).toEqual([
      expect.objectContaining({
        provider: `sso:${sso.connection.id}`,
        issuer: idp.issuer,
        providerSubject: 'subject-1',
      }),
    ]);
    const events = await api.auditEvents(sso.organizationId);
    expect(JSON.stringify(events)).not.toContain(email);
    expect(events.map(({ eventType }) => eventType)).toEqual(
      expect.arrayContaining(['end_user.provisioned', 'end_user.login_succeeded']),
    );
    // The next time it is the same account.
    await sso.signIn({}, { claims: { email } });
    const { organizationId } = sso;
    expect(await api.db.endUser.count({ where: { organizationId } })).toBe(2);
  });

  it('trusts a verified address only in a domain that leads to this connection', async () => {
    const sso = await setUp({ connection: { createsEndUsers: true } });
    const domain = `${randomUUID()}.example`;
    await sso.addDomain(domain);
    const create = async (sub, claims) => {
      await sso.signIn({}, { claims: { sub, ...claims } });
      const { endUser } = await api.db.endUserIdentity.findFirst({
        where: { ssoConnectionId: sso.connection.id, providerSubject: sub },
        include: { endUser: true },
      });
      return endUser.emailVerifiedAt;
    };
    expect(await create('a', { email: `a@${domain}`, email_verified: true })).toBeInstanceOf(Date);
    expect(await create('b', { email: `b@${domain}` })).toBeNull();
    expect(await create('c', { email: `c@${domain}`, email_verified: 'true' })).toBeNull();
    expect(await create('d', { email: `d@sub.${domain}`, email_verified: true })).toBeNull();
  });

  it('never takes over an account with the same email address', async () => {
    const sso = await setUp({ connection: { createsEndUsers: true } });
    const { step } = await sso.signInToStep(
      {},
      {
        claims: { email: sso.client.endUser.email, email_verified: true },
      },
    );
    expect(step.sso.problem).toBe('NO_ACCESS');
    expect(await sso.failures()).toEqual(['EMAIL_IN_USE']);
  });

  it('needs an email address for a new account', async () => {
    const sso = await setUp({ connection: { createsEndUsers: true } });
    await sso.signIn({}, { claims: { email: 'not an address' } });
    await sso.signIn({}, {});
    expect(await sso.failures()).toEqual(['EMAIL_MISSING', 'EMAIL_MISSING']);
  });

  it('leaves out a username that is taken', async () => {
    const sso = await setUp({ connection: { createsEndUsers: true } });
    const { organizationId } = sso;
    await api.create.endUser({ organizationId, username: 'ada' });
    await sso.signIn(
      {},
      {
        claims: { email: `${randomUUID()}@corp.example`, preferred_username: 'ada' },
      },
    );
    const { endUser } = await api.db.endUserIdentity.findFirst({
      where: { ssoConnectionId: sso.connection.id },
      include: { endUser: true },
    });
    expect(endUser.username).toBeNull();
  });

  it('creates one account for two first sign-ins at once', async () => {
    const sso = await setUp({ connection: { createsEndUsers: true } });
    const claims = { email: `${randomUUID()}@corp.example` };
    const all = await Promise.all([1, 2, 3].map(() => sso.begin()));
    const answers = await Promise.all(
      all.map(({ browser, url }) => browser.visit(idp.signIn(url, claims))),
    );
    expect(answers.map(({ status }) => status)).toEqual([303, 303, 303]);
    expect(await sso.failures()).toEqual([]);
    const { organizationId } = sso;
    expect(await api.db.endUser.count({ where: { organizationId } })).toBe(2);
  });

  it('keeps the same subject and address apart between organizations', async () => {
    const [a, b] = await Promise.all(
      [1, 2].map(() => setUp({ connection: { createsEndUsers: true } })),
    );
    const claims = { email: `${randomUUID()}@corp.example` };
    const first = await a.getTokens({}, { claims });
    const second = await b.getTokens({}, { claims });
    expect(first.endUserId).not.toBe(second.endUserId);
  });

  it('keeps the same subject of two providers apart', async () => {
    const other = await createOidcIdp();
    try {
      const sso = await setUp({ connection: { createsEndUsers: true } });
      const { admin, path } = sso;
      await sso.link();
      const { body } = await admin.post(`${path}/sso-connections`, {
        name: 'Other',
        oidc: {
          issuer: other.issuer,
          clientId: other.clientId,
          clientSecret: other.clientSecret,
        },
      });
      await admin.post(`${path}/sso-connections/${body.id}/activate`);
      await admin.patch(`${path}/sso-policy`, { defaultConnectionId: body.id });
      const { browser, url } = await sso.begin();
      await browser.visit(other.signIn(url));
      expect(await sso.failures()).toEqual(['NO_ACCOUNT']);
    } finally {
      await other.close();
    }
  });

  it.each([
    ['suspended', 'suspend', 'ACCOUNT_SUSPENDED'],
    ['deleted', null, 'ACCOUNT_DELETED'],
  ])('refuses an account that is %s, and creates no other', async (_name, action, reason) => {
    const sso = await setUp({ connection: { createsEndUsers: true } });
    await sso.link();
    const path = `${sso.path}/end-users/${sso.client.endUser.id}`;
    const res = action ? await sso.admin.post(`${path}/${action}`) : await sso.admin.delete(path);
    expect(res.status).toBeLessThan(300);
    const claims = { email: `${randomUUID()}@corp.example` };
    const { step } = await sso.signInToStep({}, { claims });
    expect(step.sso.problem).toBe('NO_ACCESS');
    expect(await sso.failures()).toEqual([reason]);
  });

  it('can be given to a new account after the old one was deleted', async () => {
    const sso = await setUp();
    await sso.link();
    await sso.admin.delete(`${sso.path}/end-users/${sso.client.endUser.id}`);
    const { id } = await api.create.endUser({ organizationId: sso.organizationId });
    await sso.link('subject-1', id);
    expect((await sso.getTokens()).endUserId).toBe(id);
  });

  it('updates names only when the connection may, and never the email address', async () => {
    const sso = await setUp();
    await sso.link();
    const read = () => api.db.endUser.findUnique({ where: { id: sso.client.endUser.id } });
    const before = await read();
    const claims = {
      name: 'New Name',
      email: `${randomUUID()}@corp.example`,
      preferred_username: 'new',
      picture: 'https://cdn.example/a.png',
    };
    await sso.signIn({}, { claims });
    expect(await read()).toEqual(before);
    await sso.admin.patch(sso.connectionPath, { updatesProfiles: true });
    await sso.signIn({}, { claims });
    expect(await read()).toMatchObject({
      name: 'New Name',
      profile: { picture: 'https://cdn.example/a.png' },
      email: before.email,
      username: before.username,
    });
  });
});

describe('when the client needs a new sign-in', () => {
  const login = { parameters: { prompt: 'login' } };

  it('asks the provider, and accepts proof', async () => {
    const sso = await setUp();
    await sso.link();
    const started = await sso.begin(login);
    expect(new URL(started.url).searchParams.get('prompt')).toBe('login');
    expect(new URL(started.url).searchParams.has('max_age')).toBe(true);
    await sso.finish(started, { claims: { auth_time: now() } });
    expect((await started.browser.interact(started.id)).body.step).toBe('CONSENT');
  });

  it.each([
    ['says nothing about when', {}],
    ['used an old sign-in', { auth_time: now() - 3600 }],
  ])('is refused when the provider %s', async (_name, claims) => {
    const sso = await setUp();
    await sso.link();
    const { step } = await sso.signInToStep(login, { claims });
    expect(step.sso.problem).toBe('NOT_RECENT');
    expect(await sso.failures()).toEqual(['NOT_RECENT']);
  });

  it('does not count an unknown time as recent later', async () => {
    const sso = await setUp();
    await sso.link();
    const { browser } = await sso.getTokens();
    const parameters = { scope: 'openid', prompt: 'none', max_age: '86400' };
    const res = await browser.authorize(sso.client.parameters(parameters));
    expect(answerOf(res.headers.location).error).toBe('login_required');
  });

  it('counts the time at the provider, not the time of coming back', async () => {
    const sso = await setUp();
    await sso.link();
    const { browser } = await sso.getTokens({}, { claims: { auth_time: now() - 500 } });
    const ask = async (maxAge) => {
      const parameters = { scope: 'openid', prompt: 'none', max_age: maxAge };
      return answerOf(
        (await browser.authorize(sso.client.parameters(parameters))).headers.location,
      );
    };
    expect(await ask('100')).toMatchObject({ error: 'login_required' });
    expect(await ask('1000')).toHaveProperty('code');
    await ageSignIns(api, sso.client, 5000);
    expect(await ask('1000')).toMatchObject({ error: 'login_required' });
  });
});

it.each([
  ['too long', 'x'.repeat(256)],
  ['with control characters', 'a\u0000b'],
])('refuses a subject that is %s', async (_name, sub) => {
  const sso = await setUp({ connection: { createsEndUsers: true } });
  await sso.signIn({}, { claims: { sub, email: `${randomUUID()}@corp.example` } });
  expect(await sso.failures()).toEqual(['SUBJECT_INVALID']);
});

describe('the sign-in page', () => {
  it('learns only what it needs', async () => {
    const sso = await setUp();
    const browser = createBrowser(api.app);
    const { headers } = await browser.authorize(sso.client.parameters());
    const { body } = await browser.interact(interactionIdOf({ headers }));
    expect(body).toMatchObject({
      isPasswordAllowed: true,
      sso: { providerName: sso.connection.name, isByEmail: false, problem: null },
    });
    expect(JSON.stringify(body)).not.toContain(sso.connection.id);
    expect(JSON.stringify(body)).not.toContain(idp.issuer);
  });

  it('starts nothing for a request without the browser or from another site', async () => {
    const sso = await setUp();
    const { browser, id } = await sso.begin();
    expect((await browser.interact(id, 'sso', {}, 'https://evil.example')).status).toBe(403);
    expect((await createBrowser(api.app).interact(id, 'sso', {})).status).toBe(404);
  });

  it('says that the provider does not answer', async () => {
    const down = await createOidcIdp();
    const sso = await setUp({ idp: down });
    await down.close();
    const browser = createBrowser(api.app);
    const id = interactionIdOf(await browser.authorize(sso.client.parameters()));
    const res = await browser.interact(id, 'sso', {});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SSO_PROVIDER_UNREACHABLE');
    expect((await browser.interact(id)).body.sso.problem).toBe('FAILED');
  });

  it('says that there is nothing, in an organization without a connection', async () => {
    const client = await createClient(api);
    const browser = createBrowser(api.app);
    const id = interactionIdOf(await browser.authorize(client.parameters()));
    expect((await browser.interact(id)).body.sso).toEqual({
      providerName: null,
      isByEmail: false,
      problem: null,
    });
    const res = await browser.interact(id, 'sso', { email: 'a@corp.example' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SSO_NOT_AVAILABLE');
    const signedIn = await browser.interact(id, 'sign-in', {
      email: client.endUser.email,
      password: PASSWORD,
    });
    expect(signedIn.body.step).toBe('CONSENT');
  });
});
