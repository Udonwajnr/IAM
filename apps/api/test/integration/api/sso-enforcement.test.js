import { randomUUID } from 'node:crypto';
import { createOidcIdp } from '../../support/oidc-idp.js';
import { createBrowser, createClient, interactionIdOf, PASSWORD } from '../support/oauth.js';
import { createSsoClient } from '../support/sso.js';
import { createTestApi } from '../support/test-api.js';

let api;
let idp;
beforeAll(async () => {
  [api, idp] = await Promise.all([createTestApi(), createOidcIdp()]);
});
afterAll(() => Promise.all([api.close(), idp.close()]));
const setUp = (options) => createSsoClient(api, { idp, ...options });
const codeOf = ({ body }) => body.error?.code;
const newDomain = () => `${randomUUID()}.example`;

describe('domains', () => {
  async function setUpDomains() {
    const organization = await api.createOrganization();
    const admin = api.as(organization.owner);
    const path = `${organization.path}/domains`;
    return {
      organization,
      admin,
      path,
      add: async (domain) => (await admin.post(path, { domain })).body,
      verify: (id) => admin.post(`${path}/${id}/verify`),
    };
  }
  const publish = ({ verificationRecord: { name, value } }) => api.dns.set(name, [[value]]);

  it('are verified with a TXT record', async () => {
    const { add, verify, organization } = await setUpDomains();
    const domain = newDomain();
    const added = await add(domain);
    expect(added).toMatchObject({
      status: 'PENDING',
      verificationRecord: { type: 'TXT', name: `_identityhub-challenge.${domain}` },
    });
    expect(codeOf(await verify(added.id))).toBe('DOMAIN_VERIFICATION_FAILED');
    // Long values arrive in parts, next to records of others.
    const { name, value } = added.verificationRecord;
    api.dns.set(name, [['other'], [value.slice(0, 20), value.slice(20)]]);
    expect((await verify(added.id)).body.status).toBe('VERIFIED');
    api.dns.delete(name);
    expect((await verify(added.id)).body.status).toBe('VERIFIED');
    const events = await api.auditEvents(organization.id);
    expect(events.map(({ eventType }) => eventType).slice(-3)).toEqual([
      'domain.added',
      'domain.verification_failed',
      'domain.verified',
    ]);
  });

  it('are not verified with the record of another organization', async () => {
    const [a, b] = [await setUpDomains(), await setUpDomains()];
    const domain = newDomain();
    const [mine, theirs] = [await a.add(domain), await b.add(domain)];
    publish(theirs);
    expect(codeOf(await a.verify(mine.id))).toBe('DOMAIN_VERIFICATION_FAILED');
  });

  it('belong to one organization at a time', async () => {
    const [a, b] = [await setUpDomains(), await setUpDomains()];
    const domain = newDomain();
    const first = await a.add(domain);
    publish(first);
    await a.verify(first.id);
    const second = await b.add(domain);
    publish(second);
    expect(codeOf(await b.verify(second.id))).toBe('DOMAIN_TAKEN');
    await a.admin.delete(`${a.path}/${first.id}`);
    expect((await b.verify(second.id)).status).toBe(200);
  });

  it('are verified by one of two organizations at the same moment', async () => {
    const all = [await setUpDomains(), await setUpDomains()];
    const domain = newDomain();
    const added = [await all[0].add(domain), await all[1].add(domain)];
    api.dns.set(
      `_identityhub-challenge.${domain}`,
      added.map(({ verificationRecord }) => [verificationRecord.value]),
    );
    const answers = await Promise.all(all.map(({ verify }, i) => verify(added[i].id)));
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it.each([
    [' Example-Corp.COM. ', 'example-corp.com'],
    ['bücher.example', 'xn--bcher-kva.example'],
  ])('are written in one way: %j', async (input, expected) => {
    const { add, admin, path } = await setUpDomains();
    expect((await add(input)).domain).toBe(expected);
    expect(codeOf(await admin.post(path, { domain: expected }))).toBe('DOMAIN_ALREADY_ADDED');
  });

  it.each(['localhost', '10.0.0.1', 'a b.example', '*.example.com', 'ada@example.com', '-a.com'])(
    'are refused when they are not one: %j',
    async (domain) => {
      const { admin, path } = await setUpDomains();
      expect((await admin.post(path, { domain })).status).toBe(400);
    },
  );

  it('lead to a connection only once they are verified, and only to an own one', async () => {
    const sso = await setUp();
    const other = await setUp();
    const { body } = await sso.admin.post(`${sso.path}/domains`, { domain: newDomain() });
    const lead = (id, ssoConnectionId) =>
      sso.admin.patch(`${sso.path}/domains/${id}`, { ssoConnectionId });
    expect(codeOf(await lead(body.id, sso.connection.id))).toBe('DOMAIN_NOT_VERIFIED');
    const id = await sso.addDomain(newDomain(), null);
    expect(codeOf(await lead(id, other.connection.id))).toBe('INVALID_SSO_CONNECTION');
    expect((await lead(id, sso.connection.id)).status).toBe(200);
  });
});

describe('where people sign in', () => {
  it('follows the verified domain, and otherwise the default', async () => {
    const other = await createOidcIdp();
    try {
      const sso = await setUp();
      const { admin, path } = sso;
      const { body } = await admin.post(`${path}/sso-connections`, {
        name: 'Subsidiary',
        oidc: {
          issuer: other.issuer,
          clientId: other.clientId,
          clientSecret: other.clientSecret,
        },
      });
      await admin.post(`${path}/sso-connections/${body.id}/activate`);
      const domain = newDomain();
      await sso.addDomain(domain, body.id);
      const pending = newDomain();
      await admin.post(`${path}/domains`, { domain: pending });

      const providerFor = async (email) => new URL((await sso.begin({ email })).url).origin;
      expect(await providerFor(`ada@${domain.toUpperCase()}`)).toBe(other.issuer);
      expect(await providerFor(`ada@sub.${domain}`)).toBe(idp.issuer);
      expect(await providerFor(`ada@${pending}`)).toBe(idp.issuer);
      expect(await providerFor(undefined)).toBe(idp.issuer);
      await admin.post(`${path}/sso-connections/${body.id}/disable`);
      expect(await providerFor(`ada@${domain}`)).toBe(idp.issuer);
    } finally {
      await other.close();
    }
  });

  it('never follows the domain of another organization', async () => {
    const sso = await setUp();
    const domain = newDomain();
    await sso.addDomain(domain);
    const client = await createClient(api);
    const browser = createBrowser(api.app);
    const id = interactionIdOf(await browser.authorize(client.parameters()));
    const res = await browser.interact(id, 'sso', { email: `ada@${domain}` });
    expect(codeOf(res)).toBe('SSO_NOT_AVAILABLE');
  });
});

describe('requiring single sign-on', () => {
  const require = (sso) => sso.admin.patch(`${sso.path}/sso-policy`, { enforcement: 'REQUIRED' });
  const authPath = ({ client: { context } }) =>
    `/organizations/${context.organizationId}/applications/${context.applicationId}/auth`;
  const credentials = ({ client }) => ({ email: client.endUser.email, password: PASSWORD });

  it('needs a way to sign in', async () => {
    const organization = await api.createOrganization();
    const admin = api.as(organization.owner);
    const path = `${organization.path}/sso-policy`;
    expect((await admin.get(path)).body).toEqual({
      enforcement: 'OPTIONAL',
      defaultConnectionId: null,
      updatedAt: null,
    });
    expect(codeOf(await admin.patch(path, { enforcement: 'REQUIRED' }))).toBe(
      'SSO_CONNECTION_NOT_USABLE',
    );
    const { id } = await api.create.ssoConnection({
      organizationId: organization.id,
      userId: organization.owner.id,
    });
    const body = { enforcement: 'REQUIRED', defaultConnectionId: id };
    expect(codeOf(await admin.patch(path, body))).toBe('SSO_CONNECTION_NOT_USABLE');
    expect((await admin.get(path)).body.enforcement).toBe('OPTIONAL');
    const unknown = { defaultConnectionId: randomUUID() };
    expect(codeOf(await admin.patch(path, unknown))).toBe('INVALID_SSO_CONNECTION');
  });

  it('refuses passwords everywhere', async () => {
    const sso = await setUp();
    await sso.link();
    const second = await createClient(api, {
      organization: { id: sso.organizationId },
      endUser: sso.client.endUser,
    });
    expect((await require(sso)).status).toBe(200);

    const stranger = api.asStranger();
    for (const { context } of [sso.client, second]) {
      const path = authPath({ client: { context } });
      expect(codeOf(await stranger.post(`${path}/login`, credentials(sso)))).toBe('SSO_REQUIRED');
      const newcomer = { email: `${randomUUID()}@customer.example`, password: PASSWORD };
      expect(codeOf(await stranger.post(`${path}/register`, newcomer))).toBe('SSO_REQUIRED');
    }
    const browser = createBrowser(api.app);
    const id = interactionIdOf(await browser.authorize(sso.client.parameters()));
    expect((await browser.interact(id)).body.isPasswordAllowed).toBe(false);
    const res = await browser.interact(id, 'sign-in', credentials(sso));
    expect(res.status).toBe(403);
    expect(codeOf(res)).toBe('SSO_REQUIRED');
    expect((await sso.signInToStep()).step.step).toBe('CONSENT');
  });

  it('ends what began with a password, here only, and nothing else', async () => {
    const sso = await setUp();
    const other = await setUp();
    await sso.link();
    const browser = createBrowser(api.app);
    const byPassword = await sso.client.getTokens(browser);
    const { body: direct } = await api
      .asStranger()
      .post(`${authPath(sso)}/login`, credentials(sso));
    const { tokens: bySso } = await sso.getTokens({ parameters: { prompt: 'consent' } });
    const elsewhere = await other.client.getTokens();
    const unusedCode = await sso.client.getCode(browser);

    const res = await require(sso);
    expect(res.status).toBe(200);

    expect((await sso.client.refresh(byPassword.refresh_token)).status).toBe(400);
    expect((await api.withToken(direct.accessToken).get(`${authPath(sso)}/me`)).status).toBe(401);
    expect((await sso.client.exchange(unusedCode)).status).toBe(400);
    const again = await browser.authorize(sso.client.parameters({ prompt: 'none' }));
    expect(again.headers.location).toContain('error=login_required');

    expect((await sso.client.refresh(bySso.refresh_token)).status).toBe(200);
    expect((await other.client.refresh(elsewhere.refresh_token)).status).toBe(200);
    const event = (await api.auditEvents(sso.organizationId)).findLast(
      ({ eventType }) => eventType === 'sso_policy.updated',
    );
    expect(event.metadata).toMatchObject({
      values: { enforcement: { before: 'OPTIONAL', after: 'REQUIRED' } },
      revokedSessions: 3,
    });
  });

  it('leaves no session behind when someone signs in at the same moment', async () => {
    const sso = await setUp();
    const attempts = Array.from({ length: 5 }, () =>
      api.asStranger().post(`${authPath(sso)}/login`, credentials(sso)),
    );
    await Promise.all([require(sso), ...attempts]);
    const { organizationId } = sso;
    expect(
      await api.db.endUserSession.count({
        where: { organizationId, ssoConnectionId: null, revokedAt: null },
      }),
    ).toBe(0);
  });

  it('keeps refusing passwords when the last connection is disabled', async () => {
    const sso = await setUp();
    await require(sso);
    await sso.admin.post(`${sso.connectionPath}/disable`);
    const res = await api.asStranger().post(`${authPath(sso)}/login`, credentials(sso));
    expect(codeOf(res)).toBe('SSO_REQUIRED');
    await sso.admin.patch(`${sso.path}/sso-policy`, { enforcement: 'OPTIONAL' });
    const allowed = await api.asStranger().post(`${authPath(sso)}/login`, credentials(sso));
    expect(allowed.status).toBe(200);
  });

  it('has no effect on administrative users or other organizations', async () => {
    const sso = await setUp();
    const other = await createClient(api);
    await require(sso);
    expect((await sso.admin.get('/me')).status).toBe(200);
    const res = await api
      .asStranger()
      .post(`${authPath({ client: other })}/login`, credentials({ client: other }));
    expect(res.status).toBe(200);
  });
});
