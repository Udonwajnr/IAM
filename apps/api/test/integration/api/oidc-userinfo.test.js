import { Writable } from 'node:stream';
import { decodeJwt, SignJWT } from 'jose';
import request from 'supertest';
import { createLogger } from '../../../src/lib/logger.js';
import { hashToken } from '../../../src/lib/tokens.js';
import { createBrowser, createClient, PASSWORD, validateIdToken } from '../support/oauth.js';
import { createTestApi, randomAddress, TEST_ISSUER } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const ALL = ['openid', 'profile', 'email'];
const createOidcClient = (options) => createClient(api, { oidcScopes: ALL, ...options });
const getTokens = (client, scope = ALL.join(' ')) =>
  client.getTokens(createBrowser(api.app), { scope });

function getUserInfo(token, { method = 'get', authorization = `Bearer ${token}` } = {}) {
  const req = request(api.app)[method]('/oauth/userinfo').set('X-Forwarded-For', randomAddress());
  return authorization === null ? req : req.set('Authorization', authorization);
}
const expectInvalidToken = (res) => {
  expect([res.status, res.body.error]).toEqual([401, 'invalid_token']);
  expect(res.headers['www-authenticate']).toMatch(/^Bearer error="invalid_token"/);
  expect(res.headers['cache-control']).toBe('no-store');
};

describe('the claims', () => {
  it('are those that the scopes allow, for the person in the ID token', async () => {
    const client = await createOidcClient();
    await api.db.endUser.update({
      where: { id: client.endUser.id },
      data: {
        givenName: 'Ada',
        username: `ada-${client.endUser.id}`,
        phoneNumber: '+15550100',
        profile: { locale: 'en-GB', picture: 'https://img.example/ada.png' },
        metadata: { plan: 'secret-plan' },
      },
    });
    const tokens = await getTokens(client);
    const { sub } = await validateIdToken(api, client, tokens.id_token);
    for (const method of ['get', 'post']) {
      const res = await getUserInfo(tokens.access_token, { method });
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        sub,
        name: 'Ada',
        given_name: 'Ada',
        preferred_username: `ada-${client.endUser.id}`,
        picture: 'https://img.example/ada.png',
        locale: 'en-GB',
        updated_at: expect.any(Number),
        email: client.endUser.email,
        email_verified: false,
      });
    }
  });

  it.each([
    ['openid', ['sub']],
    ['openid email', ['email', 'email_verified', 'sub']],
    ['openid profile', ['name', 'sub', 'updated_at']],
    ['openid orders:read', ['sub']],
  ])('for %j', async (scope, expected) => {
    const client = await createOidcClient();
    const { access_token: token } = await getTokens(client, scope);
    expect(Object.keys((await getUserInfo(token)).body).sort()).toEqual(expected);
  });

  it('follow the record: a changed email is not verified any more', async () => {
    const client = await createOidcClient();
    const { access_token: token } = await getTokens(client, 'openid email');
    const where = { id: client.endUser.id };
    await api.db.endUser.update({ where, data: { emailVerifiedAt: new Date() } });
    expect((await getUserInfo(token)).body.email_verified).toBe(true);

    const organization = await api.db.organization.findUnique({
      where: { id: client.organization.id },
    });
    const email = `new-${client.endUser.email}`;
    const { user } = await addOwner(organization);
    const path = `/organizations/${organization.id}/end-users/${client.endUser.id}`;
    expect((await api.as(user).patch(path, { email })).status).toBe(200);
    expect((await getUserInfo(token)).body).toMatchObject({ email, email_verified: false });
  });

  async function addOwner({ id: organizationId }) {
    const user = await api.create.user({ emailVerifiedAt: new Date() });
    const membership = await api.create.membership({ userId: user.id, organizationId });
    const role = await api.db.role.create({
      data: { organizationId, key: 'editor', name: 'Editor' },
    });
    const permissions = await api.db.permission.findMany();
    await api.db.rolePermission.createMany({
      data: permissions.map(({ id }) => ({ roleId: role.id, permissionId: id })),
    });
    await api.db.membershipRole.create({
      data: { organizationId, membershipId: membership.id, roleId: role.id },
    });
    return { user };
  }

  it('shrink at once when consent to a scope is withdrawn', async () => {
    const client = await createOidcClient();
    const { access_token: token } = await getTokens(client);
    const remove = (key) => api.db.oAuthScope.deleteMany({ where: { ...client.context, key } });
    await remove('email');
    expect((await getUserInfo(token)).body).not.toHaveProperty('email');
    await remove('openid');
    const res = await getUserInfo(token);
    expect([res.status, res.body.error]).toEqual([403, 'insufficient_scope']);
    expect(res.headers['www-authenticate']).toMatch(/^Bearer error="insufficient_scope"/);
  });
});

describe('pairwise subject identifiers', () => {
  const createSector = (organizationId, identifier) =>
    api.store.subjectSectors.findOrCreate({
      organizationId,
      identifier,
      secret: hashToken(identifier + organizationId).slice(0, 43),
    });

  it('are the same everywhere for one client, and stay when the profile changes', async () => {
    const organization = await api.create.organization();
    const { id: subjectSectorId } = await createSector(organization.id, 'a.example');
    const client = await createOidcClient({ organization, subjectSectorId });
    const tokens = await getTokens(client);
    const { sub } = await validateIdToken(api, client, tokens.id_token);
    expect(sub).toMatch(/^[\w-]{43}$/);

    const subjects = async ({ access_token: access, refresh_token: refresh }) => [
      decodeJwt(access).sub,
      (await getUserInfo(access)).body.sub,
      (await client.call('introspect', { token: access })).body.sub,
      (await client.call('introspect', { token: refresh })).body.sub,
    ];
    expect(await subjects(tokens)).toEqual([sub, sub, sub, sub]);
    await api.db.endUser.update({
      where: { id: client.endUser.id },
      data: { name: 'Someone Else', emailVerifiedAt: new Date() },
    });
    const { body: refreshed } = await client.refresh(tokens.refresh_token);
    expect(await subjects(refreshed)).toEqual([sub, sub, sub, sub]);
    expect((await validateIdToken(api, client, refreshed.id_token)).sub).toBe(sub);

    // Nothing the client receives has the ID that others know.
    const visible = JSON.stringify([
      decodeJwt(tokens.access_token),
      decodeJwt(tokens.id_token),
      (await getUserInfo(refreshed.access_token)).body,
    ]);
    expect(visible).not.toContain(client.endUser.id);
  });

  it('are shared in a sector, and different between sectors', async () => {
    const organization = await api.create.organization();
    const [a, b] = [
      await createSector(organization.id, 'a.example'),
      await createSector(organization.id, 'b.example'),
    ];
    const first = await createOidcClient({ organization, subjectSectorId: a.id });
    const { endUser } = first;
    const others = [
      await createOidcClient({ organization, endUser, subjectSectorId: a.id }),
      await createOidcClient({ organization, endUser, subjectSectorId: b.id }),
      await createOidcClient({ organization, endUser }),
    ];
    const subjectOf = async (client) => decodeJwt((await getTokens(client)).id_token).sub;
    const subject = await subjectOf(first);
    const [same, different, open] = [
      await subjectOf(others[0]),
      await subjectOf(others[1]),
      await subjectOf(others[2]),
    ];
    expect(same).toBe(subject);
    expect(different).not.toBe(subject);
    expect(open).toBe(endUser.id);
  });
});

describe('a token that is not for this', () => {
  it('is refused: none, a malformed one, or one in the wrong place', async () => {
    const missing = await getUserInfo(null, { authorization: null });
    expect([missing.status, missing.headers['www-authenticate']]).toEqual([401, 'Bearer']);
    expectInvalidToken(await getUserInfo('not.a.token'));
    const client = await createOidcClient();
    const { access_token: token } = await getTokens(client);
    const inQuery = await request(api.app).get(`/oauth/userinfo?access_token=${token}`);
    expect(inQuery.status).toBe(401);
  });

  it('is refused: of an administrative user, or a direct sign-in', async () => {
    const client = await createOidcClient();
    const user = await api.create.user();
    expectInvalidToken(await getUserInfo(await api.tokenForUser(user)));
    expectInvalidToken(await getUserInfo(await api.tokenForEndUser(client.owner)));
  });

  it('is refused: from an authorization without openid', async () => {
    const client = await createOidcClient();
    expectInvalidToken(await getUserInfo((await getTokens(client, 'orders:read')).access_token));
  });

  it('is refused: expired, altered, or signed by someone else', async () => {
    const client = await createOidcClient();
    const { access_token: token } = await getTokens(client);
    const claims = decodeJwt(token);
    const { privateKey } = api.tokenOptions;
    const sign = (changes, key = privateKey, header = {}) =>
      new SignJWT({ ...claims, ...changes })
        .setProtectedHeader({
          alg: 'ES256',
          typ: 'at+jwt',
          kid: api.accessTokens.keySet.signingKeyId,
          ...header,
        })
        .sign(key);
    // The copy is good, so what follows fails for the reason it names.
    expect((await getUserInfo(await sign({}))).status).toBe(200);
    const past = Math.floor(Date.now() / 1000) - 3600;
    const { privateKey: idTokenKey } = api.idTokenOptions;
    const { signingKeyId: kid, algorithm: alg } = api.idTokens.keySet;
    const refused = [
      await sign({ exp: past }),
      await sign({ iss: 'https://other.example' }),
      await sign({ aud: `identityhub:application:${client.application.id}` }),
      await sign({ aud: client.application.clientId }),
      await sign({ principal_type: 'user' }),
      await sign({ sub: (await createOidcClient()).endUser.id }),
      await sign({}, privateKey, { kid: 'unknown' }),
      await sign({}, privateKey, { typ: 'JWT' }),
      await sign({}, idTokenKey, { alg, kid }),
      token.slice(0, -4),
    ];
    for (const value of refused) expectInvalidToken(await getUserInfo(value));
  });

  it('is refused: with the session or application of someone else', async () => {
    const [client, other] = [await createOidcClient(), await createOidcClient()];
    const claims = decodeJwt((await getTokens(client)).access_token);
    const theirs = decodeJwt((await getTokens(other)).access_token);
    const issue = (changes) =>
      new SignJWT({ ...claims, ...changes })
        .setProtectedHeader({
          alg: 'ES256',
          typ: 'at+jwt',
          kid: api.accessTokens.keySet.signingKeyId,
        })
        .sign(api.tokenOptions.privateKey);
    const { sid, client_id, sub } = theirs;
    for (const changes of [{ sid }, { client_id }, { sid, sub }]) {
      expectInvalidToken(await getUserInfo(await issue(changes)));
    }
  });

  it.each([
    [
      'the client revoked it',
      async (client, { refresh_token: token }) => client.call('revoke', { token }),
    ],
    [
      'the end user was suspended',
      (client) =>
        api.db.endUser.update({
          where: { id: client.endUser.id },
          data: { status: 'SUSPENDED' },
        }),
    ],
    [
      'the client was disabled',
      (client) =>
        api.db.application.update({
          where: { id: client.application.id },
          data: { status: 'DISABLED' },
        }),
    ],
    [
      'the organization was suspended',
      (client) =>
        api.db.organization.update({
          where: { id: client.organization.id },
          data: { status: 'SUSPENDED' },
        }),
    ],
  ])('is refused once %s', async (_case, change) => {
    const client = await createOidcClient();
    const tokens = await getTokens(client);
    expect((await getUserInfo(tokens.access_token)).status).toBe(200);
    await change(client, tokens);
    expectInvalidToken(await getUserInfo(tokens.access_token));
    const events = await api.auditEvents(client.organization.id, 'oidc.userinfo_rejected');
    expect(events).toHaveLength(1);
    expect(events[0].metadata.reason).toMatch(/^(CLIENT_INACTIVE|SESSION_ENDED)$/);
  });
});

it('gives access tokens for UserInfo no other power', async () => {
  const client = await createOidcClient();
  const { access_token: token } = await getTokens(client);
  expect(decodeJwt(token).aud).toEqual([
    `identityhub:application:${client.application.id}`,
    `${TEST_ISSUER}/oauth/userinfo`,
  ]);
  const { organizationId, applicationId } = client.context;
  const paths = ['/me', `/organizations/${organizationId}/applications/${applicationId}/auth/me`];
  for (const path of paths) expect((await api.withToken(token).get(path)).status).toBe(401);
});

it('can be called by any website', async () => {
  const res = await request(api.app)
    .options('/oauth/userinfo')
    .set('Origin', 'https://client.example')
    .set('Access-Control-Request-Method', 'GET')
    .set('Access-Control-Request-Headers', 'authorization');
  expect(res.headers['access-control-allow-origin']).toBe('*');
  expect(res.headers['access-control-allow-headers']).toBe('authorization');
  expect(res.headers).not.toHaveProperty('access-control-allow-credentials');
});

it('keeps tokens, nonces, hints and claims out of logs and audit events', async () => {
  let output = '';
  const destination = new Writable({
    write(chunk, _encoding, done) {
      output += chunk;
      done();
    },
  });
  const logged = await createTestApi({ logger: createLogger({ level: 'trace' }, destination) });
  try {
    const client = await createClient(logged, { oidcScopes: ALL });
    const browser = createBrowser(logged.app);
    const tokens = await client.getTokens(browser, {
      scope: ALL.join(' '),
      nonce: 'a-secret-nonce',
      login_hint: 'hinted@customer.example',
    });
    const form = client.parameters({ scope: 'openid', nonce: 'a-secret-form-nonce' });
    await browser.authorizeWithForm(form);
    await browser.authorizeWithForm({ ...form, max_age: 'x' });
    const send = (token) =>
      request(logged.app).get('/oauth/userinfo').set('Authorization', `Bearer ${token}`);
    expect((await send(tokens.access_token)).body.email).toBe(client.endUser.email);
    await send(tokens.id_token);
    await request(logged.app).get(`/oauth/userinfo?access_token=${tokens.access_token}`);

    const events = JSON.stringify(await logged.auditEvents(client.organization.id));
    expect(output).toContain('/oauth/userinfo');
    expect(events).toContain('oidc.userinfo_returned');
    const secrets = [
      ...[tokens.access_token, tokens.refresh_token, tokens.id_token],
      ...[client.secret, client.pkce.verifier, PASSWORD, client.endUser.email],
      ...['a-secret-nonce', 'a-secret-form-nonce', 'hinted', 'BEGIN PRIVATE'],
    ];
    for (const secret of secrets) {
      expect(output).not.toContain(secret);
      expect(events).not.toContain(secret);
    }
  } finally {
    await logged.close();
  }
});
