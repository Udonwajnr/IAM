import { randomUUID } from 'node:crypto';
import { createCertificate } from '../../support/certificates.js';
import { createOidcIdp } from '../../support/oidc-idp.js';
import { createSamlIdp } from '../../support/saml-idp.js';
import { createSsoClient } from '../support/sso.js';
import { createTestApi, TEST_ISSUER } from '../support/test-api.js';

let api;
let idp;
let samlIdp;
beforeAll(async () => {
  [api, idp] = await Promise.all([createTestApi(), createOidcIdp()]);
  samlIdp = createSamlIdp();
});
afterAll(() => Promise.all([api.close(), idp.close()]));

const secret = () => `secret-${randomUUID()}`;
async function setUp() {
  const organization = await api.createOrganization();
  const admin = api.as(organization.owner);
  const path = `${organization.path}/sso-connections`;
  const create = async (body) => {
    const res = await admin.post(path, { name: `Corp ${randomUUID()}`, ...body });
    if (res.status !== 201) throw new Error(res.text);
    return res.body;
  };
  return {
    organization,
    admin,
    path,
    create,
    createOidc: (oidc) =>
      create({
        oidc: {
          issuer: idp.issuer,
          clientId: idp.clientId,
          clientSecret: idp.clientSecret,
          ...oidc,
        },
      }),
    createSaml: (saml) => create({ saml: { metadataXml: samlIdp.metadata(), ...saml } }),
    events: async () =>
      (await api.auditEvents(organization.id)).filter(({ eventType }) =>
        eventType.startsWith('sso_'),
      ),
  };
}
const codeOf = ({ body }) => body.error?.code;

describe('creating', () => {
  it('starts with a draft that has the addresses for the provider', async () => {
    const { create } = await setUp();
    const { id, status, oidc, saml } = await create({ oidc: {} });
    expect(status).toBe('DRAFT');
    expect(saml).toBeNull();
    expect(oidc).toMatchObject({
      issuer: null,
      redirectUri: `${TEST_ISSUER}/sso/oidc/${id}/callback`,
      scopes: ['openid', 'email', 'profile'],
      hasClientSecret: false,
    });
    const other = await create({ saml: {} });
    expect(other.saml).toMatchObject({
      entityId: `${TEST_ISSUER}/sso/saml/${other.id}`,
      acsUrl: `${TEST_ISSUER}/sso/saml/${other.id}/acs`,
    });
  });

  it('never returns or records the client secret, and stores it encrypted', async () => {
    const { admin, path, create, organization } = await setUp();
    const clientSecret = secret();
    const created = await create({ oidc: { clientSecret } });
    const responses = [
      created,
      (await admin.get(path)).body,
      (await admin.get(`${path}/${created.id}`)).body,
      (await admin.patch(`${path}/${created.id}`, { oidc: { clientSecret: secret() } })).body,
      await api.auditEvents(organization.id),
    ];
    expect(JSON.stringify(responses)).not.toMatch(/secret-|v1\./);
    expect(created.oidc.hasClientSecret).toBe(true);
    const { clientSecretEncrypted } = await api.db.ssoConnection.findUnique({
      where: { id: created.id },
    });
    expect(clientSecretEncrypted).toMatch(/^v1\./);
    // Worthless when it is copied to another connection.
    expect(() => api.secretBox.decrypt(clientSecretEncrypted, 'other')).toThrow();
  });

  it('reads the metadata of a SAML provider', async () => {
    const { createSaml } = await setUp();
    const { saml } = await createSaml();
    expect(saml).toMatchObject({ issuer: samlIdp.entityId, ssoUrl: samlIdp.ssoUrl });
    expect(saml.signingCertificates).toEqual([
      expect.objectContaining({
        fingerprint256: expect.stringMatching(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/),
        subject: 'CN=Test identity provider',
      }),
    ]);
  });

  it.each([
    ['both protocols', { oidc: {}, saml: {} }],
    ['no protocol', {}],
    ['an unknown field', { oidc: { status: 'ACTIVE' } }],
    ['no openid scope', { oidc: { scopes: ['email'] } }],
    ['an issuer with a query', { oidc: { issuer: 'https://idp.example/?a=b' } }],
    ['a file as the issuer', { oidc: { issuer: 'file:///etc/passwd' } }],
    ['credentials in the issuer', { oidc: { issuer: 'https://a:b@idp.example' } }],
    ['a script as the sign-on address', { saml: { ssoUrl: 'javascript:alert(1)' } }],
    ['something that is no certificate', { saml: { signingCertificates: ['x'] } }],
    ['broken metadata', { saml: { metadataXml: '<a' } }],
    ['metadata with a document type', { saml: { metadataXml: '<!DOCTYPE a><a/>' } }],
    ['a mapping for a field that is not allowed', { oidc: {}, attributeMapping: { roles: 'r' } }],
    ['a mapping to the status', { oidc: {}, attributeMapping: { status: 's' } }],
  ])('refuses %s', async (_name, body) => {
    const { admin, path } = await setUp();
    const res = await admin.post(path, { name: 'Corp', ...body });
    expect(res.status).toBe(400);
    expect(codeOf(res)).toBe('VALIDATION_FAILED');
  });

  it('refuses a name that is taken, until its connection is deleted', async () => {
    const { admin, path } = await setUp();
    const body = { name: 'Corp', oidc: {} };
    const { body: first } = await admin.post(path, body);
    expect(codeOf(await admin.post(path, body))).toBe('SSO_NAME_TAKEN');
    expect((await admin.delete(`${path}/${first.id}`)).status).toBe(204);
    expect((await admin.post(path, body)).status).toBe(201);
    expect((await admin.get(`${path}/${first.id}`)).status).toBe(404);
  });
});

describe('testing and activating', () => {
  const statusOf = (body) => Object.fromEntries(body.checks.map((c) => [c.name, c.status]));

  it('asks an OpenID Connect provider about everything it can', async () => {
    const { admin, path, createOidc, events } = await setUp();
    const { id } = await createOidc();
    const { status, body } = await admin.post(`${path}/${id}/test`);
    expect(status).toBe(200);
    expect(body.isUsable).toBe(true);
    expect(statusOf(body)).toEqual({
      CONFIGURATION: 'PASSED',
      METADATA: 'PASSED',
      CODE_FLOW: 'PASSED',
      PKCE: 'PASSED',
      SIGNING_KEYS: 'PASSED',
      CLIENT: 'PASSED',
    });
    expect((await admin.get(`${path}/${id}`)).body.status).toBe('DRAFT');
    expect((await events()).at(-1)).toMatchObject({
      eventType: 'sso_connection.tested',
      metadata: { isUsable: true, failed: [] },
    });
  });

  it.each([
    ['a wrong secret', { clientSecret: 'wrong' }, {}, 'CLIENT'],
    ['a wrong client ID', { clientId: 'wrong' }, {}, 'CLIENT'],
    ['no secret', { clientSecret: undefined }, {}, 'CONFIGURATION'],
    ['an issuer that does not answer', { issuer: 'http://127.0.0.1:1' }, {}, 'METADATA'],
    ['another issuer in the metadata', {}, { issuer: 'https://evil.example' }, 'METADATA'],
    ['no authorization code flow', {}, { response_types_supported: ['id_token'] }, 'CODE_FLOW'],
    ['no secure PKCE', {}, { code_challenge_methods_supported: ['plain'] }, 'PKCE'],
    ['keys that cannot be read', {}, { jwks_uri: 'http://127.0.0.1:1/' }, 'SIGNING_KEYS'],
    ['no UserInfo endpoint', { usesUserInfo: true }, { userinfo_endpoint: undefined }, 'USERINFO'],
  ])('finds %s, and does not activate it', async (_name, oidc, metadata, check) => {
    const { admin, path, createOidc } = await setUp();
    const { id } = await createOidc(oidc);
    idp.metadata = metadata;
    try {
      const { body } = await admin.post(`${path}/${id}/test`);
      expect(body.isUsable).toBe(false);
      expect(statusOf(body)[check]).toBe('FAILED');
      const res = await admin.post(`${path}/${id}/activate`);
      expect(res.status).toBe(409);
      expect(codeOf(res)).toBe('SSO_CONNECTION_NOT_USABLE');
      expect(res.body.error.details.map((detail) => detail.path)).toContain(check);
      expect((await admin.get(`${path}/${id}`)).body.status).toBe('DRAFT');
    } finally {
      idp.metadata = {};
    }
  });

  it('does not claim what it cannot find out', async () => {
    const { admin, path, createOidc, createSaml } = await setUp();
    idp.metadata = { code_challenge_methods_supported: undefined };
    const { id } = await createOidc();
    const { body } = await admin.post(`${path}/${id}/test`);
    idp.metadata = {};
    expect(statusOf(body).PKCE).toBe('UNKNOWN');
    expect(body.isUsable).toBe(true);

    const saml = await createSaml({
      metadataXml: undefined,
      issuer: 'https://idp.example',
      ssoUrl: 'http://127.0.0.1:1/',
      signingCertificates: [samlIdp.certificate],
    });
    const { body: result } = await admin.post(`${path}/${saml.id}/test`);
    expect(statusOf(result)).toEqual({
      CONFIGURATION: 'PASSED',
      CERTIFICATES: 'PASSED',
      SIGN_ON_ADDRESS: 'UNKNOWN',
    });
  });

  it('does not activate a SAML connection whose certificates have all expired', async () => {
    const { admin, path, createSaml } = await setUp();
    const { certificate } = createCertificate({
      validFrom: new Date('2020-01-01'),
      validTo: new Date('2021-01-01'),
    });
    const { id } = await createSaml({
      metadataXml: undefined,
      issuer: 'https://idp.example',
      ssoUrl: 'http://127.0.0.1:1/',
      signingCertificates: [certificate],
    });
    const res = await admin.post(`${path}/${id}/activate`);
    expect(res.body.error.details.map((detail) => detail.path)).toEqual(['CERTIFICATES']);
  });

  it('does not activate what was changed while it was checked', async () => {
    const { admin, path, createOidc } = await setUp();
    const { id } = await createOidc();
    idp.beforeAnswer = async (pathname) => {
      if (pathname === '/jwks') await admin.patch(`${path}/${id}`, { oidc: { clientId: 'other' } });
    };
    try {
      const res = await admin.post(`${path}/${id}/activate`);
      expect(codeOf(res)).toBe('SSO_CONNECTION_CHANGED');
    } finally {
      idp.beforeAnswer = async () => {};
    }
    expect((await admin.get(`${path}/${id}`)).body.status).toBe('DRAFT');
  });

  it('activates and disables, and records both', async () => {
    const { admin, path, createOidc, events } = await setUp();
    const { id } = await createOidc();
    const post = async (action) => (await admin.post(`${path}/${id}/${action}`)).body.status;
    expect(await post('activate')).toBe('ACTIVE');
    expect(await post('activate')).toBe('ACTIVE');
    expect(await post('disable')).toBe('DISABLED');
    expect(await post('disable')).toBe('DISABLED');
    expect((await events()).map(({ eventType }) => eventType)).toEqual([
      'sso_connection.created',
      'sso_connection.activated',
      'sso_connection.disabled',
    ]);
  });
});

describe('changing', () => {
  it('replaces the secret of an active connection, which works at once', async () => {
    const sso = await createSsoClient(api, { idp });
    await sso.link();
    await sso.admin.patch(sso.connectionPath, { oidc: { clientSecret: 'wrong' } });
    await sso.signIn();
    expect(await sso.failures()).toEqual(['CODE_REFUSED_BY_PROVIDER']);
    await sso.admin.patch(sso.connectionPath, { oidc: { clientSecret: idp.clientSecret } });
    expect((await sso.signInToStep()).step.step).toBe('CONSENT');
  });

  it('keeps what decides who vouches for people while it is active', async () => {
    const { admin, path, createOidc } = await setUp();
    const { id } = await createOidc();
    await admin.post(`${path}/${id}/activate`);
    const patch = (oidc) => admin.patch(`${path}/${id}`, { oidc });
    for (const oidc of [
      { issuer: 'https://other.example' },
      { clientId: 'other' },
      { clientAuthMethod: 'NONE' },
      { clientSecret: null },
    ]) {
      expect(codeOf(await patch(oidc))).toBe('SSO_CONNECTION_ACTIVE');
    }
    expect((await patch({ scopes: ['openid'] })).status).toBe(200);
  });

  it('keeps the issuer while end users are linked', async () => {
    const sso = await createSsoClient(api, { idp });
    await sso.link();
    await sso.admin.post(`${sso.connectionPath}/disable`);
    const change = { oidc: { issuer: 'https://other.example' } };
    expect(codeOf(await sso.admin.patch(sso.connectionPath, change))).toBe('SSO_CONNECTION_IN_USE');
  });

  it('forgets the secret with the issuer, so it is never sent to another one', async () => {
    const { admin, path, createOidc, events } = await setUp();
    const { id } = await createOidc();
    const patch = async (oidc) => (await admin.patch(`${path}/${id}`, { oidc })).body.oidc;
    expect(await patch({ issuer: 'https://evil.example' })).toMatchObject({
      hasClientSecret: false,
    });
    expect((await events()).at(-1).metadata.changedFields).toEqual(['issuer', 'clientSecret']);
    const both = { issuer: idp.issuer, clientSecret: 'new' };
    expect(await patch(both)).toMatchObject({ hasClientSecret: true });
  });

  it('refuses the other protocol, and certificates that would lock everyone out', async () => {
    const { admin, path, createSaml } = await setUp();
    const { id } = await createSaml({
      metadataXml: undefined,
      issuer: 'https://idp.example',
      ssoUrl: 'http://127.0.0.1:1/',
      signingCertificates: [samlIdp.certificate],
    });
    await admin.post(`${path}/${id}/activate`);
    const patch = (body) => admin.patch(`${path}/${id}`, body);
    expect(codeOf(await patch({ oidc: { clientId: 'x' } }))).toBe('SSO_PROTOCOL_MISMATCH');
    const { certificate } = createCertificate({
      validFrom: new Date('2020-01-01'),
      validTo: new Date('2021-01-01'),
    });
    expect((await patch({ saml: { signingCertificates: [certificate] } })).status).toBe(400);
  });

  it('names the fields that changed, and leaves an unchanged connection alone', async () => {
    const { admin, path, createOidc, events } = await setUp();
    const { id, updatedAt } = await createOidc();
    const res = await admin.patch(`${path}/${id}`, { updatesProfiles: false });
    expect(res.body.updatedAt).toBe(updatedAt);
    await admin.patch(`${path}/${id}`, { createsEndUsers: true, name: 'New name' });
    expect((await events()).slice(1).map(({ metadata }) => metadata)).toEqual([
      expect.objectContaining({
        changedFields: ['name', 'createsEndUsers'],
        createsEndUsers: true,
      }),
    ]);
  });

  it('obeys a policy that protects one connection', async () => {
    const { admin, path, createOidc, organization } = await setUp();
    const [a, b] = [await createOidc(), await createOidc()];
    await api.create.policy({
      organizationId: organization.id,
      userId: organization.owner.id,
      action: 'sso-connections:manage',
      effect: 'DENY',
      condition: { attribute: 'resource.id', operator: 'eq', value: a.id },
    });
    for (const send of [
      (id) => admin.patch(`${path}/${id}`, { name: `N ${id}` }),
      (id) => admin.post(`${path}/${id}/test`),
      (id) => admin.post(`${path}/${id}/activate`),
      (id) => admin.post(`${path}/${id}/disable`),
      (id) => admin.delete(`${path}/${id}`),
    ]) {
      expect((await send(a.id)).status).toBe(403);
      expect((await send(b.id)).status).toBeLessThan(300);
    }
  });
});

describe('disabling and deleting', () => {
  it('ends the sessions that began through it, and no others', async () => {
    const [sso, other] = [await createSsoClient(api, { idp }), await createSsoClient(api, { idp })];
    await Promise.all([sso.link(), other.link()]);
    const { tokens } = await sso.getTokens();
    const { tokens: password } = { tokens: await sso.client.getTokens() };
    const { tokens: elsewhere } = await other.getTokens();

    await sso.admin.post(`${sso.connectionPath}/disable`);
    expect((await sso.client.refresh(tokens.refresh_token)).status).toBe(400);
    expect((await sso.client.refresh(password.refresh_token)).status).toBe(200);
    expect((await other.client.refresh(elsewhere.refresh_token)).status).toBe(200);
    const revoked = await api.db.endUserSession.findMany({
      where: { ssoConnectionId: sso.connection.id },
    });
    expect(revoked.every((s) => s.revokedReason === 'SSO_CONNECTION_DISABLED')).toBe(true);
  });

  it('also ends codes that were not used yet', async () => {
    const sso = await createSsoClient(api, { idp });
    await sso.link();
    await sso.getTokens();
    const { res } = await sso.signIn();
    const code = new URL(res.headers.location).searchParams.get('code');
    await sso.admin.post(`${sso.connectionPath}/disable`);
    expect((await sso.client.exchange(code)).body.error).toBe('invalid_grant');
  });

  it('deletes only what is not active, with its links and its secret', async () => {
    const sso = await createSsoClient(api, { idp });
    await sso.link();
    const domainId = await sso.addDomain(`${randomUUID()}.example`);
    expect(codeOf(await sso.admin.delete(sso.connectionPath))).toBe('SSO_CONNECTION_ACTIVE');
    await sso.admin.post(`${sso.connectionPath}/disable`);
    expect((await sso.admin.delete(sso.connectionPath)).status).toBe(204);

    const stored = await api.db.ssoConnection.findUnique({ where: { id: sso.connection.id } });
    expect(stored.clientSecretEncrypted).toBeNull();
    const where = { ssoConnectionId: sso.connection.id };
    expect(await api.db.endUserIdentity.count({ where })).toBe(0);
    expect(
      (await sso.admin.get(`${sso.path}/domains/${domainId}`)).body.ssoConnectionId,
    ).toBeNull();
    expect((await sso.admin.get(`${sso.path}/sso-policy`)).body.defaultConnectionId).toBeNull();
    const endUser = await sso.admin.get(`${sso.path}/end-users/${sso.client.endUser.id}`);
    expect(endUser.status).toBe(200);
  });
});

describe('metadata', () => {
  it('describes IdentityHub to a SAML provider', async () => {
    const { admin, path, createSaml, createOidc } = await setUp();
    const { id, saml } = await createSaml();
    const res = await admin.get(`${path}/${id}/metadata`);
    expect(res.status).toBe(200);
    expect(res.type).toBe('application/samlmetadata+xml');
    const xml = res.text ?? res.body.toString();
    expect(xml).toContain(`entityID="${saml.entityId}"`);
    expect(xml).toContain(`Location="${saml.acsUrl}"`);
    const { id: oidcId } = await createOidc();
    expect(codeOf(await admin.get(`${path}/${oidcId}/metadata`))).toBe('SSO_PROTOCOL_MISMATCH');
  });
});

describe('linking end users', () => {
  it('uses only connections of the organization', async () => {
    const [mine, other] = [await setUp(), await setUp()];
    const foreign = await other.createOidc();
    const own = await mine.createOidc();
    const { id } = await api.create.endUser({ organizationId: mine.organization.id });
    const add = (body) =>
      mine.admin.post(`${mine.organization.path}/end-users/${id}/identities`, {
        providerSubject: 'subject-1',
        ...body,
      });
    expect(codeOf(await add({ ssoConnectionId: foreign.id }))).toBe('INVALID_SSO_CONNECTION');
    expect((await add({ provider: `sso:${foreign.id}` })).status).toBe(400);
    expect((await add({})).status).toBe(400);
    expect((await add({ provider: 'google', ssoConnectionId: own.id })).status).toBe(400);
    expect((await add({ ssoConnectionId: own.id })).body).toMatchObject({
      provider: `sso:${own.id}`,
      ssoConnectionId: own.id,
      lastAuthenticatedAt: null,
    });
  });

  it('gives an external account to one end user only', async () => {
    const sso = await createSsoClient(api, { idp });
    await sso.link();
    const { id } = await api.create.endUser({ organizationId: sso.organizationId });
    const res = await sso.admin.post(`${sso.path}/end-users/${id}/identities`, {
      ssoConnectionId: sso.connection.id,
      providerSubject: 'subject-1',
    });
    expect(codeOf(res)).toBe('IDENTITY_ALREADY_LINKED');
  });

  it('is not possible for an end user themselves', async () => {
    const sso = await createSsoClient(api, { idp });
    const token = await api.tokenForEndUser(sso.client.owner);
    const res = await api
      .withToken(token)
      .post(`${sso.path}/end-users/${sso.client.endUser.id}/identities`, {
        ssoConnectionId: sso.connection.id,
        providerSubject: 'subject-1',
      });
    expect(res.status).toBe(401);
  });
});
