import { Writable } from 'node:stream';
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose';
import request from 'supertest';
import { createLogger } from '../../../src/lib/logger.js';
import { hashToken } from '../../../src/lib/tokens.js';
import { createTestApi, statusesOf, TEST_ISSUER } from '../support/test-api.js';
import {
  createBrowser,
  createClient,
  createPkce,
  PASSWORD,
  REDIRECT_URI,
} from '../support/oauth.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const INVALID_GRANT = { error: 'invalid_grant', error_description: expect.any(String) };
const expectError = (res, status, error) => {
  expect([res.status, res.body.error]).toEqual([status, error]);
  expect(Object.keys(res.body).sort()).toEqual(['error', 'error_description']);
  expect(res.headers['cache-control']).toBe('no-store');
};
const oauthSessions = ({ context }) =>
  api.db.endUserSession.findMany({ where: { ...context, type: 'OAUTH' } });
const isActive = async (client, token) => (await client.call('introspect', { token })).body.active;

describe('exchanging a code', () => {
  it('returns the standard fields and nothing else', async () => {
    const client = await createClient(api);
    const res = await client.exchange(await client.getCode());
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.pragma).toBe('no-cache');
    expect(res.body).toEqual({
      access_token: expect.any(String),
      token_type: 'Bearer',
      expires_in: 900,
      refresh_token: expect.stringMatching(/^ihub_oart_[\w-]{43}$/),
      scope: 'orders:read',
    });
  });

  it('issues a JWT that an API can verify with the public keys alone', async () => {
    const client = await createClient(api);
    const { access_token: token } = await client.getTokens();
    const { body: jwks, headers } = await request(api.app).get('/oauth/jwks');
    expect(Object.keys(jwks.keys[0]).sort()).toEqual(['alg', 'crv', 'kid', 'kty', 'use', 'x', 'y']);
    expect(headers['access-control-allow-origin']).toBe('*');

    const { payload } = await jwtVerify(token, createLocalJWKSet(jwks), {
      issuer: TEST_ISSUER,
      audience: `identityhub:application:${client.application.id}`,
      typ: 'at+jwt',
      algorithms: ['ES256'],
    });
    expect(payload).toEqual({
      iss: TEST_ISSUER,
      aud: `identityhub:application:${client.application.id}`,
      sub: client.endUser.id,
      client_id: client.application.clientId,
      scope: 'orders:read',
      principal_type: 'end_user',
      organization_id: client.organization.id,
      application_id: client.application.id,
      sid: (await oauthSessions(client))[0].id,
      jti: expect.any(String),
      iat: expect.any(Number),
      exp: payload.iat + 900,
    });
    expect(decodeProtectedHeader(token).kid).toBe(jwks.keys[0].kid);
  });

  it('gives no refresh token to a client without that grant', async () => {
    const client = await createClient(api, { grantTypes: ['AUTHORIZATION_CODE'] });
    const tokens = await client.getTokens();
    expect(tokens).not.toHaveProperty('refresh_token');
    expect(await api.db.endUserRefreshToken.count({ where: { session: client.context } })).toBe(0);
    expectError(await client.refresh(`ihub_oart_${'a'.repeat(43)}`), 400, 'unauthorized_client');
  });

  it('stores only digests', async () => {
    const client = await createClient(api);
    const code = await client.getCode();
    const { body } = await client.exchange(code);
    const [codes, tokens] = await Promise.all([
      api.db.oAuthAuthorizationCode.findMany({ where: client.context }),
      api.db.endUserRefreshToken.findMany({ where: { session: client.context } }),
    ]);
    const stored = JSON.stringify([codes, tokens]);
    expect(stored).toContain(hashToken(code));
    for (const secret of [code, body.refresh_token, body.access_token, client.pkce.verifier]) {
      expect(stored).not.toContain(secret);
    }
  });

  it.each([
    ['an unknown code', { code: 'a'.repeat(43) }],
    ['a wrong verifier', { code_verifier: createPkce().verifier }],
    ['a malformed verifier', { code_verifier: 'short' }],
    ['the challenge as verifier', (client) => ({ code_verifier: client.pkce.challenge })],
    ['another redirect URI', { redirect_uri: 'https://client.example/other' }],
    ['a different spelling of the redirect URI', { redirect_uri: `${REDIRECT_URI}?` }],
  ])('refuses %s, and leaves the code usable', async (_case, changes) => {
    const client = await createClient(api);
    const code = await client.getCode();
    const res = await client.exchange(
      code,
      typeof changes === 'function' ? changes(client) : changes,
    );
    expect(res.body).toEqual(INVALID_GRANT);
    expectError(res, 400, 'invalid_grant');
    expect((await client.exchange(code)).status).toBe(200);
  });

  it.each(['code', 'redirect_uri', 'code_verifier', 'grant_type'])('requires %s', async (name) => {
    const client = await createClient(api);
    const code = await client.getCode();
    for (const value of [undefined, '']) {
      expectError(await client.exchange(code, { [name]: value }), 400, 'invalid_request');
    }
  });

  it('refuses a registered redirect URI that the code was not issued for', async () => {
    const second = 'https://client.example/second';
    const client = await createClient(api, { redirectUris: [REDIRECT_URI, second] });
    const code = await client.getCode();
    expectError(await client.exchange(code, { redirect_uri: second }), 400, 'invalid_grant');
  });

  it('refuses a redirect URI that was removed meanwhile', async () => {
    const client = await createClient(api);
    const code = await client.getCode();
    await api.db.application.update({
      where: { id: client.application.id },
      data: { redirectUris: [] },
    });
    expectError(await client.exchange(code), 400, 'invalid_grant');
  });

  it('refuses the code of another client, also in the same organization', async () => {
    const client = await createClient(api);
    const [neighbor, stranger] = await Promise.all([
      createClient(api, { organization: client.organization, endUser: client.endUser }),
      createClient(api),
    ]);
    const code = await client.getCode();
    for (const other of [neighbor, stranger]) {
      const res = await other.exchange(code, { code_verifier: client.pkce.verifier });
      expectError(res, 400, 'invalid_grant');
    }
    expect((await client.exchange(code)).status).toBe(200);
  });

  it('refuses a code after 60 seconds', async () => {
    const client = await createClient(api);
    const code = await client.getCode();
    const where = { codeHash: hashToken(code) };
    const { createdAt, expiresAt } = await api.db.oAuthAuthorizationCode.findUnique({ where });
    expect(expiresAt - createdAt).toBeLessThanOrEqual(60_000);
    const past = new Date(Date.now() - 1);
    await api.db.oAuthAuthorizationCode.update({
      where,
      data: { createdAt: new Date(past - 60_000), expiresAt: past },
    });
    expectError(await client.exchange(code), 400, 'invalid_grant');
    const events = await api.auditEvents(client.organization.id, 'oauth.token_rejected');
    expect(events[0].metadata).toEqual({
      reason: 'CODE_EXPIRED',
      requestId: expect.any(String),
      endUserId: client.endUser.id,
    });
  });

  it('refuses a code once the end user is suspended', async () => {
    const client = await createClient(api);
    const code = await client.getCode();
    await api.db.endUser.update({
      where: { id: client.endUser.id },
      data: { status: 'SUSPENDED' },
    });
    expectError(await client.exchange(code), 400, 'invalid_grant');
    expect(await oauthSessions(client)).toHaveLength(0);
  });

  it('ends what a code gave when it is used again', async () => {
    const client = await createClient(api);
    const code = await client.getCode();
    const { body: tokens } = await client.exchange(code);

    // Someone who only saw the code cannot end anything.
    const { verifier } = createPkce();
    expectError(await client.exchange(code, { code_verifier: verifier }), 400, 'invalid_grant');
    expect(await isActive(client, tokens.access_token)).toBe(true);

    expectError(await client.exchange(code), 400, 'invalid_grant');
    expect(await isActive(client, tokens.access_token)).toBe(false);
    expectError(await client.refresh(tokens.refresh_token), 400, 'invalid_grant');
    const [session] = await oauthSessions(client);
    expect(session.revokedReason).toBe('CODE_REUSED');
    const [event] = await api.auditEvents(client.organization.id, 'oauth.code_reused');
    expect(event.metadata).toEqual({
      endUserId: client.endUser.id,
      sessionId: session.id,
      revokedSessions: 1,
      requestId: expect.any(String),
    });
  });

  it('succeeds for only one of several requests at once', async () => {
    const client = await createClient(api);
    const code = await client.getCode();
    const responses = await Promise.all(Array.from({ length: 6 }, () => client.exchange(code)));
    expect(statusesOf(responses)).toEqual([200, 400, 400, 400, 400, 400]);
    expect(await oauthSessions(client)).toHaveLength(1);
  });
});

describe('client authentication', () => {
  it.each([
    ['a wrong secret', (c) => c.basic(undefined, 'wrong')],
    ['an unknown client', (c) => c.basic('unknown')],
    ['a malformed header', () => 'Basic !!!'],
    ['another scheme', () => 'Bearer abc'],
    ['an empty header', () => 'Basic'],
  ])('answers 401 to %s', async (_case, authorization) => {
    const client = await createClient(api);
    const code = await client.getCode();
    const body = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: client.pkce.verifier,
    };
    const res = await client.call('token', body, { authorization: authorization(client) });
    expectError(res, 401, 'invalid_client');
    expect(res.headers['www-authenticate']).toMatch(/^Basic /);
    // The code was not used up.
    expect((await client.exchange(code)).status).toBe(200);
  });

  const post = (body) => request(api.app).post('/oauth/token').type('form').send(body);

  it('requires the registered method', async () => {
    const [basic, inBody] = await Promise.all([
      createClient(api),
      createClient(api, { tokenEndpointAuthMethod: 'CLIENT_SECRET_POST' }),
    ]);
    const asBody = ({ application, secret }) => ({
      grant_type: 'refresh_token',
      refresh_token: 'x',
      client_id: application.clientId,
      client_secret: secret,
    });
    expectError(await post(asBody(basic)), 400, 'invalid_client');
    expectError(await post(asBody(inBody)), 400, 'invalid_grant');
    expectError(await inBody.refresh('x'), 401, 'invalid_client');
  });

  it('refuses a confidential client without its secret, and one that has none', async () => {
    const client = await createClient(api);
    const without = await createClient(api, {
      clientSecretHash: null,
      clientSecretCreatedAt: null,
    });
    const { clientId } = client.application;
    const body = { grant_type: 'refresh_token', refresh_token: 'x', client_id: clientId };
    expectError(await post(body), 400, 'invalid_client');
    expectError(await without.refresh('x'), 401, 'invalid_client');
  });

  it('refuses two methods at once, and two client IDs', async () => {
    const client = await createClient(api);
    const { clientId } = client.application;
    const both = { client_id: clientId, client_secret: client.secret };
    expectError(await client.refresh('x', both), 400, 'invalid_request');
    expectError(await client.refresh('x', { client_id: 'other' }), 400, 'invalid_request');
  });

  it('lets a public client identify itself, but not send a secret', async () => {
    const client = await createClient(api, { applicationType: 'SPA' });
    expect((await client.exchange(await client.getCode())).status).toBe(200);
    const res = await client.refresh('x', { client_secret: 'made-up' });
    expectError(res, 400, 'invalid_client');
  });

  it('accepts the previous secret only until it expires', async () => {
    const previous = 'the-previous-secret';
    const statusWith = async (previousClientSecretExpiresAt) => {
      const client = await createClient(api, {
        previousClientSecretHash: hashToken(previous),
        previousClientSecretExpiresAt,
      });
      const authorization = client.basic(undefined, previous);
      return (await client.call('introspect', { token: 'x' }, { authorization })).status;
    };
    expect(await statusWith(new Date(Date.now() + 60_000))).toBe(200);
    expect(await statusWith(new Date(Date.now() - 1000))).toBe(401);
  });

  it('refuses a disabled client', async () => {
    const client = await createClient(api);
    const { access_token: token, refresh_token: refreshToken } = await client.getTokens();
    const setStatus = (status) =>
      api.db.application.update({ where: { id: client.application.id }, data: { status } });
    await setStatus('DISABLED');
    expectError(await client.refresh(refreshToken), 401, 'invalid_client');
    expectError(await client.call('introspect', { token }), 401, 'invalid_client');
  });

  it('records failures without what was sent', async () => {
    const client = await createClient(api);
    const authorization = client.basic(undefined, 'wrong-secret-value');
    await client.call('token', { grant_type: 'refresh_token' }, { authorization });
    const type = 'oauth.client_authentication_failed';
    const events = await api.auditEvents(client.organization.id, type);
    expect(events.map(({ metadata }) => metadata)).toEqual([
      { reason: 'WRONG_SECRET', requestId: expect.any(String) },
    ]);
  });
});

describe('the form of a token request', () => {
  it('must be a form, with each parameter once', async () => {
    const client = await createClient(api);
    const start = () => request(api.app).post('/oauth/token').set('Authorization', client.basic());
    expectError(await start().send({ grant_type: 'refresh_token' }), 400, 'invalid_request');
    const repeated = 'grant_type=refresh_token&grant_type=refresh_token';
    expectError(await start().type('form').send(repeated), 400, 'invalid_request');
    expectError(
      await start()
        .type('form')
        .send({ grant_type: 'x'.repeat(30_000) }),
      400,
      'invalid_request',
    );
    expectError(
      await request(api.app).post(`/oauth/token?client_id=${client.application.clientId}`),
      400,
      'invalid_request',
    );
  });

  it.each(['password', 'client_credentials', 'implicit', 'constructor', '__proto__'])(
    'refuses the grant type %s',
    async (grantType) => {
      const client = await createClient(api);
      const res = await client.call('token', {
        grant_type: grantType,
        username: client.endUser.email,
        password: PASSWORD,
      });
      expectError(res, 400, 'unsupported_grant_type');
    },
  );
});

describe('refreshing', () => {
  it('rotates the token and keeps the scopes', async () => {
    const client = await createClient(api);
    const first = await client.getTokens();
    const { status, body: second } = await client.refresh(first.refresh_token);
    expect(status).toBe(200);
    expect(second.scope).toBe('orders:read');
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(await oauthSessions(client)).toHaveLength(1);
  });

  it('ends the authorization when a token is used again', async () => {
    const client = await createClient(api);
    const first = await client.getTokens();
    const { body: second } = await client.refresh(first.refresh_token);
    expectError(await client.refresh(first.refresh_token), 400, 'invalid_grant');
    expectError(await client.refresh(second.refresh_token), 400, 'invalid_grant');
    expect(await isActive(client, second.access_token)).toBe(false);
    expect(
      await api.auditEvents(client.organization.id, 'end_user.refresh_token_reused'),
    ).toHaveLength(1);
  });

  it('succeeds for only one of several requests at once', async () => {
    const client = await createClient(api);
    const { refresh_token: token } = await client.getTokens();
    const responses = await Promise.all(Array.from({ length: 5 }, () => client.refresh(token)));
    expect(statusesOf(responses)).toEqual([200, 400, 400, 400, 400]);
  });

  it('can narrow the scopes, never widen them, and an error uses up nothing', async () => {
    const client = await createClient(api);
    const browser = createBrowser(api.app);
    // The consent covers both scopes, but the second authorization asks for one.
    const both = await client.getTokens(browser, { scope: 'orders:read orders:write' });
    const one = await client.getTokens(browser, { scope: 'orders:read' });

    const wide = { scope: 'orders:read orders:write' };
    expectError(await client.refresh(one.refresh_token, wide), 400, 'invalid_scope');
    expect((await client.refresh(one.refresh_token)).body.scope).toBe('orders:read');

    const narrow = await client.refresh(both.refresh_token, { scope: 'orders:write' });
    expect(narrow.body.scope).toBe('orders:write');
    // RFC 6749 section 6: narrowing applies to one access token.
    const next = await client.refresh(narrow.body.refresh_token);
    expect(next.body.scope).toBe('orders:read orders:write');
  });

  it('does not carry approval over to a scope that was deleted and registered again', async () => {
    const client = await createClient(api);
    const first = await client.getTokens(undefined, { scope: 'orders:read orders:write' });
    const [{ id }] = client.scopes;
    await api.db.oAuthScope.delete({ where: { id } });
    await api.create.oauthScope({
      ...client.context,
      key: 'orders:read',
      description: 'Now something else',
    });
    const live = await client.call('introspect', { token: first.access_token });
    expect(live.body).toMatchObject({ active: true, scope: 'orders:write' });
    expect((await client.refresh(first.refresh_token)).body.scope).toBe('orders:write');
  });

  it('refuses the token of another client', async () => {
    const client = await createClient(api);
    const { organization, endUser } = client;
    const neighbor = await createClient(api, { organization, endUser });
    const { refresh_token: token } = await client.getTokens();
    expectError(await neighbor.refresh(token), 400, 'invalid_grant');
    expect((await client.refresh(token)).status).toBe(200);
  });

  it('refuses an end user who was suspended', async () => {
    const client = await createClient(api);
    const { refresh_token: token } = await client.getTokens();
    await api.db.endUser.update({
      where: { id: client.endUser.id },
      data: { status: 'SUSPENDED' },
    });
    expectError(await client.refresh(token), 400, 'invalid_grant');
  });

  it('drops a scope that was deleted', async () => {
    const client = await createClient(api);
    const tokens = await client.getTokens(undefined, { scope: 'orders:read orders:write' });
    await api.db.oAuthScope.delete({ where: { id: client.scopes[1].id } });
    expect((await client.refresh(tokens.refresh_token)).body.scope).toBe('orders:read');
  });
});

describe('tokens of clients and of direct sign-ins', () => {
  it('are never accepted for each other', async () => {
    const client = await createClient(api);
    const tokens = await client.getTokens();
    const { organizationId, applicationId } = client.context;
    const path = `/organizations/${organizationId}/applications/${applicationId}/auth`;
    const { body: direct } = await api
      .asStranger()
      .post(`${path}/login`, { email: client.endUser.email, password: PASSWORD });

    const asClientToken = api.withToken(tokens.access_token);
    expect((await asClientToken.get(`${path}/me`)).status).toBe(401);
    expect((await asClientToken.get('/me')).status).toBe(401);
    const swapped = await api
      .asStranger()
      .post(`${path}/refresh`, { refreshToken: tokens.refresh_token });
    expect(swapped.status).toBeGreaterThanOrEqual(400);

    expectError(await client.refresh(direct.refreshToken), 400, 'invalid_grant');
    expect(await isActive(client, direct.accessToken)).toBe(false);
    expect(await isActive(client, direct.refreshToken)).toBe(false);
    // Neither attempt counted as reuse.
    expect((await client.refresh(tokens.refresh_token)).status).toBe(200);
    const refreshed = await api
      .asStranger()
      .post(`${path}/refresh`, { refreshToken: direct.refreshToken });
    expect(refreshed.status).toBe(200);
  });

  it('cannot be exchanged by changing the start of a refresh token', async () => {
    const client = await createClient(api);
    const session = await api.create.endUserSession({ ...client.owner, type: 'OAUTH' });
    const token = `ihub_eurt_${'b'.repeat(43)}`;
    await api.db.endUserRefreshToken.create({
      data: {
        organizationId: client.organization.id,
        sessionId: session.id,
        tokenHash: hashToken(token),
        expiresAt: session.idleExpiresAt,
      },
    });
    const { organizationId, applicationId } = client.context;
    const path = `/organizations/${organizationId}/applications/${applicationId}/auth/refresh`;
    const res = await api.asStranger().post(path, { refreshToken: token });
    expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_REFRESH_TOKEN']);
  });

  it('are listed with their type, and end together', async () => {
    const client = await createClient(api);
    const tokens = await client.getTokens();
    const { organizationId, applicationId } = client.context;
    const path = `/organizations/${organizationId}/applications/${applicationId}/auth`;
    const direct = api.withToken(await api.tokenForEndUser(client.owner));
    const { body } = await direct.get(`${path}/sessions`);
    expect(body.data.map(({ type }) => type).sort()).toEqual(['BROWSER', 'DIRECT', 'OAUTH']);
    await direct.post(`${path}/sessions/revoke-all`);
    expectError(await client.refresh(tokens.refresh_token), 400, 'invalid_grant');
  });
});

describe('revoking', () => {
  it.each(['access_token', 'refresh_token'])('ends the authorization with its %s', async (kind) => {
    const client = await createClient(api);
    const tokens = await client.getTokens();
    const res = await client.call('revoke', { token: tokens[kind], token_type_hint: 'nonsense' });
    expect([res.status, res.text]).toEqual([200, '']);
    expect(await isActive(client, tokens.access_token)).toBe(false);
    expect(await isActive(client, tokens.refresh_token)).toBe(false);
    expectError(await client.refresh(tokens.refresh_token), 400, 'invalid_grant');
    // Again changes nothing.
    expect((await client.call('revoke', { token: tokens[kind] })).status).toBe(200);
    const [session] = await oauthSessions(client);
    expect(session.revokedReason).toBe('REVOKED_BY_CLIENT');
    expect(await api.auditEvents(client.organization.id, 'oauth.token_revoked')).toHaveLength(1);
  });

  it('does nothing to the tokens of others, and does not say so', async () => {
    const client = await createClient(api);
    const { organization, endUser } = client;
    const neighbor = await createClient(api, { organization, endUser });
    const tokens = await client.getTokens();
    for (const token of [tokens.access_token, tokens.refresh_token, 'unknown', 'a.b.c']) {
      expect((await neighbor.call('revoke', { token })).status).toBe(200);
    }
    expect(await isActive(client, tokens.access_token)).toBe(true);
    expectError(await client.call('revoke', {}), 400, 'invalid_request');
  });

  it('leaves other authorizations of the same end user alone', async () => {
    const client = await createClient(api);
    const [first, second] = [await client.getTokens(), await client.getTokens()];
    await client.call('revoke', { token: first.refresh_token });
    expect(await isActive(client, second.access_token)).toBe(true);
  });
});

describe('introspection', () => {
  it('describes an active token', async () => {
    const client = await createClient(api);
    const tokens = await client.getTokens();
    const common = {
      active: true,
      scope: 'orders:read',
      client_id: client.application.clientId,
      sub: client.endUser.id,
      iss: TEST_ISSUER,
      organization_id: client.organization.id,
      application_id: client.application.id,
      exp: expect.any(Number),
      acr: 'urn:identityhub:acr:single-factor',
      auth_time: expect.any(Number),
    };
    const access = await client.call('introspect', { token: tokens.access_token });
    expect(access.body).toEqual({
      ...common,
      token_type: 'Bearer',
      aud: `identityhub:application:${client.application.id}`,
      iat: expect.any(Number),
      jti: expect.any(String),
      principal_type: 'end_user',
    });
    const refresh = await client.call('introspect', { token: tokens.refresh_token });
    expect(refresh.body).toEqual(common);
  });

  it('says only that a token is not active', async () => {
    const client = await createClient(api);
    const { organization, endUser } = client;
    const neighbor = await createClient(api, { organization, endUser });
    const tokens = await client.getTokens();
    const [head, payload, signature] = tokens.access_token.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url'));
    const changed = Buffer.from(JSON.stringify({ ...claims, scope: 'all' })).toString('base64url');
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'at+jwt' })).toString('base64url');
    for (const [caller, token] of [
      [neighbor, tokens.access_token],
      [neighbor, tokens.refresh_token],
      [client, 'unknown'],
      [client, `${head}.${changed}.${signature}`],
      [client, `${none}.${changed}.`],
    ]) {
      const res = await caller.call('introspect', { token });
      expect([res.status, res.body]).toEqual([200, { active: false }]);
    }
  });

  it('reports a used refresh token as inactive, without counting it as reuse', async () => {
    const client = await createClient(api);
    const first = await client.getTokens();
    const { body: second } = await client.refresh(first.refresh_token);
    expect(await isActive(client, first.refresh_token)).toBe(false);
    expect(await isActive(client, second.refresh_token)).toBe(true);
  });

  it('is only for clients with a secret', async () => {
    const client = await createClient(api, { applicationType: 'SPA' });
    const { access_token: token } = await client.getTokens();
    expectError(await client.call('introspect', { token }), 400, 'unauthorized_client');
  });
});

describe('consent', () => {
  it('ends everything the client received when an administrator revokes it', async () => {
    const owned = await api.createOrganization();
    const client = await createClient(api, { organization: owned.organization });
    const browser = createBrowser(api.app);
    const tokens = await client.getTokens(browser);
    const unused = await client.getCode(browser);
    const path = `${owned.path}/end-users/${client.endUser.id}/consents`;
    const member = api.as(owned.owner);

    const { body } = await member.get(path);
    expect(body.data).toEqual([
      {
        id: expect.any(String),
        application: { id: client.application.id, name: 'Orders' },
        scopes: [{ key: 'orders:read', description: 'Read your orders' }],
        grantedAt: expect.any(String),
        revokedAt: null,
      },
    ]);
    expect((await member.delete(`${path}/${body.data[0].id}`)).status).toBe(204);

    expect(await isActive(client, tokens.access_token)).toBe(false);
    expectError(await client.refresh(tokens.refresh_token), 400, 'invalid_grant');
    expectError(await client.exchange(unused), 400, 'invalid_grant');
    // Signed in still, but must be asked again.
    const silent = await browser.authorize(client.parameters({ prompt: 'none' }));
    expect(silent.headers.location).toContain('error=consent_required');
    const [event] = await api.auditEvents(owned.id, 'oauth.consent_revoked');
    expect(event).toMatchObject({
      actorUserId: owned.owner.id,
      metadata: { endUserId: client.endUser.id, revokedBy: 'ADMINISTRATOR', revokedSessions: 1 },
    });
  });

  it('does not come back with a later, smaller consent', async () => {
    const client = await createClient(api);
    const browser = createBrowser(api.app);
    await client.getTokens(browser, { scope: 'orders:read orders:write' });
    const { id } = await api.store.oauthConsents.find(client.owner);
    const { organizationId } = client.context;
    await api.store.oauthConsents.revoke({ organizationId, consentId: id });
    await client.getTokens(browser, { scope: 'orders:read' });
    const { scopes, revokedAt } = await api.store.oauthConsents.find(client.owner);
    expect([scopes.map(({ key }) => key), revokedAt]).toEqual([['orders:read'], null]);
  });

  it('can be seen and revoked by the end user, for this application only', async () => {
    const client = await createClient(api);
    const { organization, endUser } = client;
    const neighbor = await createClient(api, { organization, endUser });
    const [tokens, others] = [await client.getTokens(), await neighbor.getTokens()];
    const { organizationId, applicationId } = client.context;
    const path = `/organizations/${organizationId}/applications/${applicationId}/auth/consent`;
    const accessToken = await api.tokenForEndUser(client.owner);
    const caller = api.withToken(accessToken);

    expect((await caller.get(path)).body.application.id).toBe(applicationId);
    expect((await caller.delete(path)).status).toBe(204);
    expect((await caller.get(path)).status).toBe(404);
    expect((await caller.delete(path)).status).toBe(404);
    expect(await isActive(client, tokens.access_token)).toBe(false);
    expect(await isActive(neighbor, others.access_token)).toBe(true);
    // Not a session of the client, so it goes on.
    expect((await caller.get(path.replace('consent', 'me'))).status).toBe(200);
  });

  it('meets an exchange at the same moment without leaving a usable token', async () => {
    const owned = await api.createOrganization();
    for (let round = 0; round < 5; round += 1) {
      const client = await createClient(api, { organization: owned.organization });
      const code = await client.getCode();
      const { id } = await api.store.oauthConsents.find(client.owner);
      const path = `${owned.path}/end-users/${client.endUser.id}/consents/${id}`;
      const [exchanged, revoked] = await Promise.all([
        client.exchange(code),
        api.as(owned.owner).delete(path),
      ]);
      expect(revoked.status).toBe(204);
      expect([200, 400]).toContain(exchanged.status);
      if (exchanged.status === 200) {
        expect(await isActive(client, exchanged.body.access_token)).toBe(false);
      }
    }
  });
});

describe('other websites', () => {
  const preflight = (path, origin) =>
    request(api.app)
      .options(path)
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST');

  it('may call the token endpoint, without cookies', async () => {
    const res = await preflight('/oauth/token', 'https://client.example');
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('may not read the authorization endpoint or a sign-in', async () => {
    const page = await request(api.app)
      .get('/oauth/authorize')
      .set('Origin', 'https://evil.example');
    expect(page.headers['access-control-allow-origin']).toBeUndefined();
    const path = `/oauth/interactions/${'a'.repeat(43)}`;
    const res = await preflight(path, 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).not.toBe('https://evil.example');
    expect(res.headers['access-control-allow-origin']).not.toBe('*');
  });
});

it('keeps codes, tokens, secrets and request IDs out of logs and audit events', async () => {
  let output = '';
  const destination = new Writable({
    write(chunk, _encoding, done) {
      output += chunk;
      done();
    },
  });
  const logged = await createTestApi({ logger: createLogger({ level: 'trace' }, destination) });
  try {
    const client = await createClient(logged);
    const browser = createBrowser(logged.app);
    const { id } = await client.signIn(browser, { state: 'a-secret-state' });
    const code = await client.getCode(browser);
    const { body: first } = await client.exchange(code);
    const { body: second } = await client.refresh(first.refresh_token);
    await client.exchange(code);
    await client.refresh(first.refresh_token);
    await client.call('introspect', { token: second.access_token });
    await client.call('revoke', { token: second.refresh_token });

    const events = JSON.stringify(await logged.auditEvents(client.organization.id));
    expect(output).toContain('/oauth/interactions/[redacted]');
    const secrets = [
      id,
      code,
      client.secret,
      client.pkce.verifier,
      client.pkce.challenge,
      PASSWORD,
      'a-secret-state',
      ...browser.jar.values(),
      ...[first, second].flatMap((tokens) => [tokens.access_token, tokens.refresh_token]),
    ];
    for (const secret of secrets) {
      expect(output).not.toContain(secret);
      expect(events).not.toContain(secret);
      expect(events).not.toContain(hashToken(secret));
    }
  } finally {
    await logged.close();
  }
});

it('records each step of an authorization', async () => {
  const client = await createClient(api);
  const { refresh_token: token } = await client.getTokens();
  await client.refresh(token);
  const events = await api.db.auditEvent.findMany({
    where: { organizationId: client.organization.id },
    orderBy: { id: 'asc' },
  });
  expect(events.map(({ eventType }) => eventType)).toEqual([
    'end_user.registered',
    'oauth.authorization_requested',
    'end_user.session_created',
    'end_user.login_succeeded',
    'oauth.consent_granted',
    'oauth.code_issued',
    'end_user.session_created',
    'oauth.token_issued',
    'end_user.refresh_token_rotated',
  ]);
  // End users are never recorded as an administrative actor.
  expect(events.every(({ actorUserId }) => actorUserId === null)).toBe(true);
});
