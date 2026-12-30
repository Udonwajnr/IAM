import { createPrivateKey } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { configurationResponse } from '../../../src/modules/oidc/oidc.schemas.js';
import { createSigningKeyLog } from '../../../src/modules/oidc/signing-key-log.js';
import { jwksResponse } from '../../../src/modules/oauth/oauth.schemas.js';
import { createClient } from '../support/oauth.js';
import { createTestApi, TEST_ISSUER } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const get = (path) => request(api.app).get(path).set('Origin', 'https://client.example');

describe('metadata', () => {
  it('is public, cacheable, and complete', async () => {
    const res = await get('/.well-known/openid-configuration');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(configurationResponse.parse(res.body)).toEqual(res.body);
    expect(res.body).toMatchObject({
      issuer: TEST_ISSUER,
      authorization_endpoint: `${TEST_ISSUER}/oauth/authorize`,
      token_endpoint: `${TEST_ISSUER}/oauth/token`,
      userinfo_endpoint: `${TEST_ISSUER}/oauth/userinfo`,
      jwks_uri: `${TEST_ISSUER}/.well-known/jwks.json`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      subject_types_supported: ['public', 'pairwise'],
      id_token_signing_alg_values_supported: ['RS256'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['openid', 'profile', 'email'],
      claims_parameter_supported: false,
      request_parameter_supported: false,
      request_uri_parameter_supported: false,
    });
  });

  it('names only endpoints that exist, and no logout', async () => {
    const { body } = await get('/.well-known/openid-configuration');
    const urls = Object.entries(body).filter(([name]) => /_endpoint$|^jwks_uri$/.test(name));
    expect(urls).toHaveLength(6);
    for (const [name, url] of urls) {
      expect(url.startsWith(`${TEST_ISSUER}/`)).toBe(true);
      const path = url.slice(TEST_ISSUER.length);
      const statuses = [(await get(path)).status, (await request(api.app).post(path)).status];
      expect([name, statuses.some((status) => status !== 404)]).toEqual([name, true]);
    }
    expect(body).not.toHaveProperty('end_session_endpoint');
  });

  it('is not changed by the request, such as by its Host header', async () => {
    const res = await get('/.well-known/openid-configuration')
      .set('Host', 'evil.example')
      .set('X-Forwarded-Host', 'evil.example');
    expect(JSON.stringify(res.body)).not.toContain('evil');
  });
});

describe('public keys', () => {
  it('are published for both kinds of tokens, without private members', async () => {
    const res = await get('/.well-known/jwks.json');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(jwksResponse.parse(res.body)).toEqual(res.body);
    expect(res.body.keys.map(({ alg }) => alg)).toEqual(['ES256', 'RS256']);
    for (const jwk of res.body.keys) {
      for (const member of ['d', 'p', 'q', 'dp', 'dq', 'qi', 'k']) {
        expect(jwk).not.toHaveProperty(member);
      }
      expect(() => createPrivateKey({ key: jwk, format: 'jwk' })).toThrow();
    }
    // The address of Phase 8 stays.
    expect((await get('/oauth/jwks')).body).toEqual(res.body);
  });
});

describe('the record of signing keys', () => {
  const logger = pino({ level: 'silent' });
  const purpose = `TEST_${Date.now()}`;
  const createLog = (signingKeyId, store = api.store) =>
    createSigningKeyLog({
      store,
      logger,
      keySets: { [purpose]: { signingKeyId, algorithm: 'RS256' } },
    });
  const findEvents = () =>
    api.db.auditEvent.findMany({
      where: {
        resourceType: 'signing_key',
        metadata: { path: ['purpose'], equals: purpose },
      },
      orderBy: { id: 'asc' },
    });

  it('has one event for each change, however many processes start', async () => {
    await Promise.all([1, 2, 3].map(() => createLog('key-1').record()));
    await createLog('key-1').record();
    await Promise.all([1, 2, 3].map(() => createLog('key-2').record()));
    const events = await findEvents();
    expect(
      events.map(({ eventType, resourceId, metadata }) => ({ eventType, resourceId, metadata })),
    ).toEqual([
      {
        eventType: 'signing_key.activated',
        resourceId: 'key-1',
        metadata: { purpose, algorithm: 'RS256' },
      },
      {
        eventType: 'signing_key.rotated',
        resourceId: 'key-2',
        metadata: { purpose, algorithm: 'RS256', previousKeyId: 'key-1' },
      },
    ]);
  });

  it('does not stop the API from starting without a database', async () => {
    const store = { transaction: () => Promise.reject(new Error('down')) };
    const log = createLog('key-3', store);
    await expect(log.start()).resolves.toBeUndefined();
    await log.close();
  });
});

describe('OpenID Connect settings of an application', () => {
  async function createSetup() {
    const organization = await api.createOrganization();
    const path = `${organization.path}/applications`;
    const owner = api.as(organization.owner);
    const register = (body) =>
      owner.post(path, { name: 'Orders', applicationType: 'WEB', ...body });
    return { organization, path, owner, register };
  }
  const settingsOf = ({ oidcScopes, subjectType, sectorIdentifier }) => ({
    oidcScopes,
    subjectType,
    sectorIdentifier,
  });

  it('are off unless switched on, and can be changed', async () => {
    const { organization, path, owner, register } = await createSetup();
    const { body: created } = await register();
    expect(created.oidcScopes).toEqual([]);

    const url = `${path}/${created.id}/oauth`;
    const on = await owner.patch(url, { oidcScopes: ['email', 'openid'] });
    expect(on.body.oidcScopes).toEqual(['openid', 'email']);
    // Nothing changes, also not when the order does.
    await owner.patch(url, { oidcScopes: ['openid', 'email'] });
    // Other settings do not touch them.
    const other = await owner.patch(url, { grantTypes: ['AUTHORIZATION_CODE', 'REFRESH_TOKEN'] });
    expect(other.body.oidcScopes).toEqual(['openid', 'email']);
    expect((await owner.patch(url, { oidcScopes: [] })).body.oidcScopes).toEqual([]);

    const events = await api.db.auditEvent.findMany({
      where: { organizationId: organization.id, eventType: 'application.oauth_updated' },
      orderBy: { id: 'asc' },
    });
    expect(events.map(({ metadata }) => metadata.values.oidcScopes).filter(Boolean)).toEqual([
      { before: [], after: ['openid', 'email'] },
      { before: ['openid', 'email'], after: [] },
    ]);
  });

  it.each([
    [{ oidcScopes: ['profile'] }, 'oidcScopes'],
    [{ oidcScopes: ['openid', 'openid'] }, 'oidcScopes'],
    [{ oidcScopes: ['openid', 'phone'] }, 'oidcScopes.1'],
    [{ subjectType: 'EPHEMERAL' }, 'subjectType'],
    [{ sectorIdentifier: 'example.com' }, 'sectorIdentifier'],
    [{ subjectType: 'PAIRWISE', sectorIdentifier: 'https://example.com' }, 'sectorIdentifier'],
    [{ subjectType: 'PAIRWISE', sectorIdentifier: 'Example.com' }, 'sectorIdentifier'],
    [{ subjectType: 'PAIRWISE', sectorIdentifier: 'localhost' }, 'sectorIdentifier'],
    [{ subjectType: 'PAIRWISE', sectorIdentifier: `${'a'.repeat(64)}.com` }, 'sectorIdentifier'],
  ])('refuse %j', async (body, field) => {
    const { register } = await createSetup();
    const res = await register(body);
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((detail) => detail.path)).toContain(field);
  });

  it('keep the subject type as it was registered', async () => {
    const { path, owner, register, organization } = await createSetup();
    const { body } = await register({ subjectType: 'PAIRWISE' });
    expect(settingsOf(body)).toEqual({
      oidcScopes: [],
      subjectType: 'PAIRWISE',
      sectorIdentifier: body.clientId,
    });
    for (const change of [{ subjectType: 'PUBLIC' }, { sectorIdentifier: 'example.com' }]) {
      expect((await owner.patch(`${path}/${body.id}/oauth`, change)).status).toBe(400);
    }
    const [event] = await api.auditEvents(organization.id, 'application.registered');
    expect(event.metadata).toMatchObject(settingsOf(body));
  });

  it('share a sector by name, inside one organization only', async () => {
    const [first, second] = [await createSetup(), await createSetup()];
    const body = { subjectType: 'PAIRWISE', sectorIdentifier: 'example.com' };
    const responses = await Promise.all([
      first.register(body),
      first.register(body),
      second.register(body),
    ]);
    expect(responses.map(({ status }) => status)).toEqual([201, 201, 201]);
    const [a, b, c] = await Promise.all(
      responses.map((res) =>
        api.db.application.findUnique({
          where: { id: res.body.id },
          include: { subjectSector: true },
        }),
      ),
    );
    expect(b.subjectSectorId).toBe(a.subjectSectorId);
    expect(c.subjectSectorId).not.toBe(a.subjectSectorId);
    expect(c.subjectSector.secret).not.toBe(a.subjectSector.secret);
    // The key is for the server alone.
    const list = await first.owner.get(first.path);
    expect(JSON.stringify([responses.map((res) => res.body), list.body])).not.toContain(
      a.subjectSector.secret,
    );
  });

  it('need the permission, in the same organization', async () => {
    const { path, register, organization } = await createSetup();
    const { body } = await register();
    const url = `${path}/${body.id}/oauth`;
    const { user: viewer } = await organization.addMember('viewer');
    const other = await api.createOrganization();
    const change = { oidcScopes: ['openid'] };
    expect((await api.as(viewer).patch(url, change)).status).toBe(403);
    expect((await api.as(other.owner).patch(url, change)).status).toBe(404);
    const moved = `${other.path}/applications/${body.id}/oauth`;
    expect((await api.as(other.owner).patch(moved, change)).status).toBe(404);
  });

  it('are the only way to change the standard scopes', async () => {
    const { path, owner, register } = await createSetup();
    const { body } = await register({ oidcScopes: ['openid', 'profile'] });
    const url = `${path}/${body.id}/scopes`;
    const { data } = (await owner.get(url)).body;
    expect(data.map(({ key }) => key).sort()).toEqual(['openid', 'profile']);
    const responses = [
      await owner.patch(`${url}/${data[0].id}`, { description: 'Harmless' }),
      await owner.delete(`${url}/${data[0].id}`),
    ];
    for (const res of responses) {
      expect([res.status, res.body.error.code]).toEqual([409, 'STANDARD_SCOPE_PROTECTED']);
    }
    expect((await owner.post(url, { key: 'email', description: 'Email' })).status).toBe(400);
  });

  it('do not bring back a consent when they are switched on again', async () => {
    const organization = await api.createOrganization();
    const client = await createClient(api, { organization, oidcScopes: ['openid'] });
    await client.getTokens(undefined, { scope: 'openid' });
    const url = `${organization.path}/applications/${client.application.id}/oauth`;
    await api.as(organization.owner).patch(url, { oidcScopes: [] });
    await api.as(organization.owner).patch(url, { oidcScopes: ['openid'] });
    const consent = await api.store.oauthConsents.find(client.owner);
    expect(consent.scopes).toEqual([]);
  });
});

it('limits the description of a scope to what can be stored', async () => {
  const organization = await api.createOrganization();
  const owner = api.as(organization.owner);
  const { body } = await owner.post(`${organization.path}/applications`, {
    name: 'Orders',
    applicationType: 'WEB',
  });
  const url = `${organization.path}/applications/${body.id}/scopes`;
  const create = (length) =>
    owner.post(url, { key: 'orders:read', description: 'a'.repeat(length) });
  expect((await create(201)).status).toBe(400);
  expect((await create(200)).status).toBe(201);
});
