import { hashToken } from '../../../src/lib/tokens.js';
import { createTestApi, statusesOf } from '../support/test-api.js';
import { createBrowser, createClient, REDIRECT_URI } from '../support/oauth.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

async function createSetup() {
  const organization = await api.createOrganization();
  const path = `${organization.path}/applications`;
  const owner = api.as(organization.owner);
  return {
    organization,
    path,
    owner,
    register: async (body = {}) => {
      const res = await owner.post(path, { name: 'Orders', applicationType: 'WEB', ...body });
      if (res.status !== 201) throw new Error(res.text);
      return res.body;
    },
    eventsOf: async (type) =>
      (await api.auditEvents(organization.id, type)).map(({ metadata }) =>
        Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== 'requestId')),
      ),
  };
}

describe('registering', () => {
  it('creates a confidential client without a secret yet', async () => {
    const { register, owner, path, eventsOf } = await createSetup();
    const application = await register({ redirectUris: [REDIRECT_URI] });
    expect(application).toEqual({
      id: expect.any(String),
      name: 'Orders',
      clientId: expect.stringMatching(/^[\w-]{36}$/),
      applicationType: 'WEB',
      status: 'ACTIVE',
      redirectUris: [REDIRECT_URI],
      grantTypes: ['AUTHORIZATION_CODE'],
      responseTypes: ['code'],
      tokenEndpointAuthMethod: 'CLIENT_SECRET_BASIC',
      oidcScopes: [],
      subjectType: 'PUBLIC',
      sectorIdentifier: null,
      hasClientSecret: false,
      clientSecretCreatedAt: null,
      previousClientSecretExpiresAt: null,
      clientSecretLastUsedAt: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect((await owner.get(`${path}/${application.id}`)).body).toEqual(application);
    expect((await owner.get(path)).body).toEqual({ data: [application], nextCursor: null });
    expect(await eventsOf('application.registered')).toEqual([
      {
        name: 'Orders',
        applicationType: 'WEB',
        redirectUris: [REDIRECT_URI],
        grantTypes: ['AUTHORIZATION_CODE'],
        tokenEndpointAuthMethod: 'CLIENT_SECRET_BASIC',
        oidcScopes: [],
        subjectType: 'PUBLIC',
        sectorIdentifier: null,
      },
    ]);
  });

  it.each(['SPA', 'NATIVE'])('creates a public client: %s', async (applicationType) => {
    const { register, owner, path } = await createSetup();
    const application = await register({ applicationType });
    expect(application.tokenEndpointAuthMethod).toBe('NONE');
    const res = await owner.post(`${path}/${application.id}/client-secret`, {});
    expect([res.status, res.body.error.code]).toEqual([409, 'UNSUPPORTED_APPLICATION_TYPE']);
  });

  it.each([
    [{ applicationType: 'MACHINE_TO_MACHINE' }, 'applicationType'],
    [
      { applicationType: 'SPA', tokenEndpointAuthMethod: 'CLIENT_SECRET_POST' },
      'tokenEndpointAuthMethod',
    ],
    [{ tokenEndpointAuthMethod: 'NONE' }, 'tokenEndpointAuthMethod'],
    [{ grantTypes: ['REFRESH_TOKEN'] }, 'grantTypes'],
    [{ grantTypes: ['PASSWORD'] }, 'grantTypes.0'],
    [{ redirectUris: ['https://*.example/cb'] }, 'redirectUris.0'],
    [{ redirectUris: [REDIRECT_URI, 'http://client.example/cb'] }, 'redirectUris.1'],
    [{ redirectUris: [REDIRECT_URI, REDIRECT_URI] }, 'redirectUris'],
    [{ clientId: 'chosen' }, ''],
    [{ organizationId: 'other' }, ''],
  ])('refuses %j', async (body, field) => {
    const { owner, path } = await createSetup();
    const res = await owner.post(path, { name: 'Orders', applicationType: 'WEB', ...body });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((detail) => detail.path)).toContain(field);
  });
});

describe('OAuth settings', () => {
  it('can be changed, and records what changed', async () => {
    const { register, owner, path, eventsOf } = await createSetup();
    const { id } = await register();
    const change = { redirectUris: [REDIRECT_URI], tokenEndpointAuthMethod: 'CLIENT_SECRET_POST' };
    const res = await owner.patch(`${path}/${id}/oauth`, change);
    expect(res.body).toMatchObject({ ...change, grantTypes: ['AUTHORIZATION_CODE'] });
    await owner.patch(`${path}/${id}/oauth`, change);
    expect(await eventsOf('application.oauth_updated')).toEqual([
      {
        values: {
          redirectUris: { before: [], after: [REDIRECT_URI] },
          tokenEndpointAuthMethod: { before: 'CLIENT_SECRET_BASIC', after: 'CLIENT_SECRET_POST' },
        },
      },
    ]);
  });

  it('follow the type of the application', async () => {
    const { register, owner, path } = await createSetup();
    const { id } = await register({ applicationType: 'SPA' });
    const url = `${path}/${id}/oauth`;
    const refused = { tokenEndpointAuthMethod: 'CLIENT_SECRET_BASIC' };
    expect((await owner.patch(url, refused)).status).toBe(400);
    expect((await owner.patch(url, { redirectUris: ['com.example.app:/cb'] })).status).toBe(400);
    expect((await owner.patch(url, { applicationType: 'WEB' })).status).toBe(400);
  });

  it('are not for machine-to-machine applications', async () => {
    const { organization, owner, path } = await createSetup();
    const { id } = await api.create.application({
      organizationId: organization.id,
      applicationType: 'MACHINE_TO_MACHINE',
    });
    const change = { grantTypes: ['AUTHORIZATION_CODE'] };
    expect((await owner.patch(`${path}/${id}/oauth`, change)).status).toBe(409);
    expect((await owner.post(`${path}/${id}/client-secret`, {})).status).toBe(409);
  });
});

describe('client secrets', () => {
  const rowOf = (id) => api.db.application.findUnique({ where: { id } });

  it('are returned once, and stored as a digest', async () => {
    const { register, owner, path, eventsOf } = await createSetup();
    const { id } = await register();
    const res = await owner.post(`${path}/${id}/client-secret`, {});
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const { clientSecret, application } = res.body;
    expect(clientSecret).toMatch(/^ihub_cs_[\w-]{43}$/);
    expect(application.hasClientSecret).toBe(true);

    const row = await rowOf(id);
    expect(row.clientSecretHash).toBe(hashToken(clientSecret));
    expect(JSON.stringify(row)).not.toContain(clientSecret);
    const later = await Promise.all([owner.get(`${path}/${id}`), owner.get(path)]);
    for (const { text } of later) {
      expect(text).not.toContain(clientSecret);
      expect(text).not.toContain(row.clientSecretHash);
    }
    expect(await eventsOf('application.secret_generated')).toEqual([{}]);
  });

  it('can be rotated, with or without time for the old one', async () => {
    const { register, owner, path, eventsOf } = await createSetup();
    const { id } = await register();
    const rotate = async (body) => (await owner.post(`${path}/${id}/client-secret`, body)).body;
    const first = await rotate({});
    const second = await rotate({ previousExpiresInSeconds: 3600 });
    expect(second.application.previousClientSecretExpiresAt).not.toBeNull();
    expect((await rowOf(id)).previousClientSecretHash).toBe(hashToken(first.clientSecret));
    const third = await rotate({});
    expect(third.application.previousClientSecretExpiresAt).toBeNull();
    expect((await rowOf(id)).previousClientSecretHash).toBeNull();
    expect(await eventsOf('application.secret_rotated')).toEqual(
      expect.arrayContaining([{ previousExpiresInSeconds: 3600 }, { previousExpiresInSeconds: 0 }]),
    );
    expect(
      (await owner.post(`${path}/${id}/client-secret`, { previousExpiresInSeconds: 604_801 }))
        .status,
    ).toBe(400);
  });

  it('can be revoked, together with the previous one', async () => {
    const { register, owner, path, eventsOf } = await createSetup();
    const { id } = await register();
    const url = `${path}/${id}/client-secret`;
    await owner.post(url, {});
    await owner.post(url, { previousExpiresInSeconds: 3600 });
    expect((await owner.delete(url)).status).toBe(204);
    expect((await owner.delete(url)).status).toBe(204);
    expect(await rowOf(id)).toMatchObject({
      clientSecretHash: null,
      previousClientSecretHash: null,
      clientSecretCreatedAt: null,
    });
    expect(await eventsOf('application.secret_revoked')).toHaveLength(1);
  });

  it('leave one valid secret after two rotations at once', async () => {
    const { register, owner, path } = await createSetup();
    const { id } = await register();
    const url = `${path}/${id}/client-secret`;
    const responses = await Promise.all([owner.post(url, {}), owner.post(url, {})]);
    expect(statusesOf(responses)).toEqual([201, 201]);
    const hashes = responses.map(({ body }) => hashToken(body.clientSecret));
    const row = await rowOf(id);
    expect(hashes).toContain(row.clientSecretHash);
    expect(row.previousClientSecretHash).toBeNull();
  });
});

describe('disabling', () => {
  it('ends all sessions, and stops sign-in until it is enabled again', async () => {
    const { organization, owner, path, eventsOf } = await createSetup();
    const client = await createClient(api, { organization: organization.organization });
    const browser = createBrowser(api.app);
    const tokens = await client.getTokens(browser);
    const unusedCode = await client.getCode(browser);
    const direct = api.withToken(await api.tokenForEndUser(client.owner));
    const url = `${path}/${client.application.id}`;
    expect((await owner.post(`${url}/disable`)).body.status).toBe('DISABLED');
    await owner.post(`${url}/disable`);
    expect((await createBrowser(api.app).authorize(client.parameters())).status).toBe(400);
    expect((await client.refresh(tokens.refresh_token)).status).toBe(401);
    // Settings can be corrected meanwhile.
    const change = {
      tokenEndpointAuthMethod: 'CLIENT_SECRET_BASIC',
      grantTypes: ['AUTHORIZATION_CODE', 'REFRESH_TOKEN'],
    };
    expect((await owner.patch(`${url}/oauth`, change)).status).toBe(200);

    expect((await owner.post(`${url}/enable`)).body.status).toBe('ACTIVE');
    // Nothing from before works again.
    expect((await client.refresh(tokens.refresh_token)).body.error).toBe('invalid_grant');
    expect((await client.exchange(unusedCode)).body.error).toBe('invalid_grant');
    const profile = `/organizations/${organization.id}/applications/${client.application.id}/auth/me`;
    expect((await direct.get(profile)).status).toBe(401);
    expect(await eventsOf('application.disabled')).toEqual([{ revokedSessions: 3 }]);
    expect(await eventsOf('application.enabled')).toHaveLength(1);
  });
});

describe('scopes', () => {
  it('can be added, changed and deleted', async () => {
    const { register, owner, path, organization, eventsOf } = await createSetup();
    const { id: applicationId } = await register();
    const url = `${path}/${applicationId}/scopes`;
    const permission = await api.create.applicationPermission({
      organizationId: organization.id,
      applicationId,
      key: 'orders:write',
    });
    const body = { key: 'orders:write', description: 'Change your orders' };
    const created = await owner.post(url, { ...body, permissionId: permission.id });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      ...body,
      permission: { id: permission.id, key: 'orders:write' },
    });
    expect((await owner.post(url, body)).body.error.code).toBe('KEY_TAKEN');
    expect((await owner.get(url)).body.data).toEqual([created.body]);

    // A permission that a scope depends on cannot disappear.
    const removed = await owner.delete(`${path}/${applicationId}/permissions/${permission.id}`);
    expect(removed.body.error.code).toBe('PERMISSION_IN_USE');

    const scopeUrl = `${url}/${created.body.id}`;
    const updated = await owner.patch(scopeUrl, { permissionId: null });
    expect(updated.body).toMatchObject({ ...body, permission: null });
    expect((await owner.patch(scopeUrl, { key: 'other:key' })).status).toBe(400);
    expect((await owner.delete(scopeUrl)).status).toBe(204);
    expect((await owner.get(url)).body.data).toEqual([]);
    expect(await eventsOf('oauth.scope_updated')).toEqual([
      {
        applicationId,
        key: 'orders:write',
        values: { permissionId: { before: permission.id, after: null } },
      },
    ]);
  });

  it.each(['openid', 'orders', 'Orders:read', 'orders:*', 'orders:read write'])(
    'refuse the key %j',
    async (key) => {
      const { register, owner, path } = await createSetup();
      const { id } = await register();
      const res = await owner.post(`${path}/${id}/scopes`, { key, description: 'x' });
      expect(res.status).toBe(400);
    },
  );

  it('refuse the permission of another application', async () => {
    const { register, owner, path, organization } = await createSetup();
    const [{ id }, other] = [await register(), await register()];
    const { id: permissionId } = await api.create.applicationPermission({
      organizationId: organization.id,
      applicationId: other.id,
    });
    const body = { key: 'orders:read', description: 'Read', permissionId };
    const res = await owner.post(`${path}/${id}/scopes`, body);
    expect([res.status, res.body.error.code]).toEqual([400, 'INVALID_PERMISSIONS']);
  });
});

describe('policies', () => {
  it('can keep the settings of an application from being changed', async () => {
    const { organization, register, owner, path } = await createSetup();
    const [protectedOne, other] = [await register({ name: 'Protected' }), await register()];
    const actions = [
      'applications:manage-oauth',
      'applications:manage-secrets',
      'applications:disable',
    ];
    for (const action of actions) {
      await api.create.policy({
        organizationId: organization.id,
        userId: organization.owner.id,
        action,
        effect: 'DENY',
        condition: { attribute: 'resource.name', operator: 'eq', value: 'Protected' },
      });
    }
    const requests = (id) => [
      owner.patch(`${path}/${id}/oauth`, { redirectUris: [REDIRECT_URI] }),
      owner.post(`${path}/${id}/scopes`, { key: 'orders:read', description: 'Read' }),
      owner.post(`${path}/${id}/client-secret`, {}),
      owner.delete(`${path}/${id}/client-secret`),
      owner.post(`${path}/${id}/disable`),
    ];
    expect(statusesOf(await Promise.all(requests(protectedOne.id)))).toEqual([
      403, 403, 403, 403, 403,
    ]);
    const allowed = await Promise.all(requests(other.id));
    expect(allowed.every(({ status }) => status < 300)).toBe(true);
  });
});
