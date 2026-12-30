import { randomUUID } from 'node:crypto';
import {
  endUserLoginResponse,
  endUserProfileResponse,
} from '../../../src/modules/end-user-authentication/end-user-authentication.schemas.js';
import { createTestApi, randomAddress, statusesOf } from '../support/test-api.js';

const PASSWORD = 'correct horse battery staple';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const newEmail = () => `${randomUUID()}@customer.example`;

/** An organization with an application that people can register with. */
async function createTenant(applicationFields) {
  const organization = await api.createOrganization();
  const organizationId = organization.id;
  const application = await api.create.application({ organizationId, ...applicationFields });
  return {
    ...organization,
    application,
    authPath: `${organization.path}/applications/${application.id}/auth`,
  };
}

const register = ({ authPath }, body) =>
  api.asStranger().post(`${authPath}/register`, { password: PASSWORD, ...body });
const login = ({ authPath }, body, address) =>
  api.asStranger(address).post(`${authPath}/login`, { password: PASSWORD, ...body });
const getMe = ({ authPath }, token) => api.withToken(token).get(`${authPath}/me`);

/** A tenant with one end user who has registered and signed in. */
async function createSignedIn() {
  const tenant = await createTenant();
  const email = newEmail();
  const registered = await register(tenant, { email });
  const { body } = await login(tenant, { email });
  return { ...tenant, email, endUserId: registered.body.id, token: body.accessToken };
}

describe('registration', () => {
  it('creates an end user with a hashed password, and no administrative access', async () => {
    const tenant = await createTenant();
    const email = newEmail();

    const res = await register(tenant, { email: email.toUpperCase(), name: 'Grace Hopper' });

    expect(res.status).toBe(201);
    endUserProfileResponse.parse(res.body);
    expect(res.body).toMatchObject({ email, name: 'Grace Hopper', isEmailVerified: false });
    expect(res.text).not.toMatch(/argon2|password/i);

    const stored = await api.db.endUser.findUnique({
      where: { id: res.body.id },
      include: { identities: { include: { passwordCredential: true } } },
    });
    expect(stored).toMatchObject({ organizationId: tenant.id, status: 'ACTIVE' });
    expect(stored.identities).toMatchObject([{ provider: 'local', providerSubject: stored.id }]);
    expect(stored.identities[0].passwordCredential.passwordHash).toMatch(/^\$argon2id\$/);
    expect(JSON.stringify(stored)).not.toContain(PASSWORD);

    expect(await api.db.user.count({ where: { normalizedEmail: email } })).toBe(0);

    // Only the owner.
    expect(await api.db.membership.count({ where: { organizationId: tenant.id } })).toBe(1);

    const events = await api.auditEvents(tenant.id, 'end_user.registered');
    expect(events).toMatchObject([
      {
        actorUserId: null,
        resourceId: stored.id,
        metadata: { applicationId: tenant.application.id },
      },
    ]);
    expect(JSON.stringify(events)).not.toMatch(/customer\.example|Grace/);
  });

  it('allows an email once in an organization, and separately in another', async () => {
    const [a, b] = await Promise.all([createTenant(), createTenant()]);
    const email = newEmail();
    const race = await Promise.all([register(a, { email }), register(a, { email })]);
    expect(statusesOf(race)).toEqual([201, 409]);
    expect(await api.db.endUser.count({ where: { organizationId: a.id } })).toBe(1);
    expect(await api.db.endUserPasswordCredential.count({ where: { organizationId: a.id } })).toBe(
      1,
    );

    const duplicate = await register(a, { email: email.toUpperCase() });
    expect(duplicate.body.error.code).toBe('EMAIL_TAKEN');
    const password = 'an entirely other phrase';
    expect((await register(b, { email, password })).status).toBe(201);
    // The two accounts have nothing to do with each other.
    expect((await login(a, { email })).status).toBe(200);
    expect((await login(b, { email })).status).toBe(401);
    expect((await login(b, { email, password })).status).toBe(200);
    expect((await login(a, { email, password })).status).toBe(401);
  });

  it('does not let anyone take over an end user who has no password', async () => {
    const tenant = await createTenant();
    const existing = await api.create.endUser({ organizationId: tenant.id });
    expect((await register(tenant, { email: existing.email })).status).toBe(409);
    expect(await api.db.endUserIdentity.count({ where: { endUserId: existing.id } })).toBe(0);
    expect((await login(tenant, { email: existing.email })).status).toBe(401);
  });

  it('is unaffected by an administrative user with the same email', async () => {
    const tenant = await createTenant();
    const { email, id } = tenant.owner;
    const res = await register(tenant, { email });
    expect(res.status).toBe(201);
    expect(res.body.id).not.toBe(id);
    expect(await api.db.identity.count({ where: { userId: id } })).toBe(0);
  });

  it.each([
    { password: 'too short' },
    { password: 'aaaaaaaaaaaaaaaaaaaa' },
    { password: 'x'.repeat(257) },
    { password: 'with a \u0000 character' },
    { password: null },
    { email: 'nonsense' },
    { status: 'ACTIVE' },
    { emailVerifiedAt: '2026-01-01T00:00:00.000Z' },
    { organizationId: randomUUID() },
    { metadata: { plan: 'pro' } },
  ])('rejects %j', async (body) => {
    const tenant = await createTenant();
    const res = await register(tenant, { email: newEmail(), ...body });
    expect(res.status).toBe(400);
    if (typeof body.password === 'string') expect(res.text).not.toContain(body.password);
    expect(await api.db.endUser.count({ where: { organizationId: tenant.id } })).toBe(0);
  });

  it('is limited for each client', async () => {
    const tenant = await createTenant();
    const stranger = api.asStranger(randomAddress());
    const statuses = [];
    for (let i = 0; i < 31; i += 1) {
      // Refused for its password, which is after the limit and costs no hash.
      const body = { email: newEmail(), password: 'too short' };
      statuses.push((await stranger.post(`${tenant.authPath}/register`, body)).status);
    }
    expect(statuses.slice(0, 30)).toEqual(Array(30).fill(400));
    expect(statuses[30]).toBe(429);
  });
});

describe('login', () => {
  it('returns a token for this application, and records it', async () => {
    const tenant = await createTenant();
    const email = newEmail();
    const { body: registered } = await register(tenant, { email });
    await api.db.endUser.update({
      where: { id: registered.id },
      data: { metadata: { note: 'internal remark' } },
    });
    const res = await login(tenant, { email: ` ${email.toUpperCase()}` });

    expect(res.status).toBe(200);
    endUserLoginResponse.parse(res.body);
    expect(res.body.endUser.id).toBe(registered.id);
    expect(res.text).not.toMatch(/argon2|internal remark/);

    const me = await getMe(tenant, res.body.accessToken);
    expect(me.status).toBe(200);
    expect(me.body).toEqual(res.body.endUser);
    expect(await api.auditEvents(tenant.id, 'end_user.login_succeeded')).toMatchObject([
      { actorUserId: null, resourceId: registered.id },
    ]);
  });

  it('answers every failure in the same way, and records the reason', async () => {
    const tenant = await createTenant();
    const [active, suspended] = [newEmail(), newEmail()];
    await register(tenant, { email: active });
    const { body } = await register(tenant, { email: suspended });
    await api.as(tenant.owner).post(`${tenant.path}/end-users/${body.id}/suspend`);

    const responses = [
      await login(tenant, { email: newEmail() }),
      await login(tenant, { email: active, password: 'wrong password here' }),
      await login(tenant, { email: suspended }),
    ];
    const comparable = responses.map((res) => ({
      status: res.status,
      error: { ...res.body.error, requestId: null },
    }));
    expect(comparable[0]).toMatchObject({ status: 401, error: { code: 'INVALID_CREDENTIALS' } });
    expect(comparable[1]).toEqual(comparable[0]);
    expect(comparable[2]).toEqual(comparable[0]);

    const events = await api.auditEvents(tenant.id, 'end_user.login_failed');
    expect(events.map(({ metadata }) => metadata.reason).sort()).toEqual([
      'ACCOUNT_INACTIVE',
      'UNKNOWN_ACCOUNT',
      'WRONG_PASSWORD',
    ]);
    expect(JSON.stringify(events)).not.toContain('customer.example');
  });

  it('counts attempts for an account across the applications of an organization', async () => {
    const tenant = await createTenant();
    const second = await api.create.application({ organizationId: tenant.id });
    const secondTenant = { authPath: `${tenant.path}/applications/${second.id}/auth` };
    const [email, address] = [newEmail(), randomAddress()];
    const attempt = (target) => login(target, { email }, address);
    for (let i = 0; i < 5; i += 1) {
      expect((await attempt(tenant)).status).toBe(401);
      expect((await attempt(secondTenant)).status).toBe(401);
    }
    expect((await attempt(secondTenant)).status).toBe(429);
  });

  it('ends when an administrator removes the password or deletes the end user', async () => {
    const [a, b] = await Promise.all([createSignedIn(), createSignedIn()]);
    const endUserPath = `${a.path}/end-users/${a.endUserId}`;
    const { body } = await api.as(a.owner).get(endUserPath);
    expect(body.identities).toMatchObject([{ provider: 'local' }]);
    const removed = await api
      .as(a.owner)
      .delete(`${endUserPath}/identities/${body.identities[0].id}`);
    expect(removed.status).toBe(204);
    expect((await login(a, { email: a.email })).status).toBe(401);

    await api.as(b.owner).delete(`${b.path}/end-users/${b.endUserId}`);
    expect((await login(b, { email: b.email })).status).toBe(401);
    expect((await getMe(b, b.token)).status).toBe(401);
    expect(await api.db.endUserPasswordCredential.count({ where: { organizationId: b.id } })).toBe(
      0,
    );
    expect((await register(b, { email: b.email })).status).toBe(201);
  });
});

describe('organization and application context', () => {
  const attempts = (context, email) =>
    Promise.all([register(context, { email: newEmail() }), login(context, { email })]);

  it('must be a pair that belongs together', async () => {
    const [a, b] = await Promise.all([createSignedIn(), createSignedIn()]);
    for (const authPath of [
      `${a.path}/applications/${b.application.id}/auth`,
      `${b.path}/applications/${a.application.id}/auth`,
      `${a.path}/applications/${randomUUID()}/auth`,
      `/organizations/${randomUUID()}/applications/${a.application.id}/auth`,
    ]) {
      const context = { authPath };
      expect(statusesOf(await attempts(context, a.email))).toEqual([404, 404]);
      expect((await getMe(context, a.token)).status).toBe(401);
    }
    // With a valid pair, the end user of the other organization is unknown.
    expect((await login(b, { email: a.email })).status).toBe(401);
    expect(await api.auditEvents(b.id, 'end_user.login_failed')).toMatchObject([
      { resourceId: null, metadata: { reason: 'UNKNOWN_ACCOUNT' } },
    ]);
  });

  it.each([
    [
      'disabled application',
      ({ application }) =>
        api.db.application.update({ where: { id: application.id }, data: { status: 'DISABLED' } }),
    ],
    [
      'suspended organization',
      ({ id }) => api.db.organization.update({ where: { id }, data: { status: 'SUSPENDED' } }),
    ],
    [
      'deactivated organization',
      ({ id }) => api.db.organization.update({ where: { id }, data: { deletedAt: new Date() } }),
    ],
    [
      'machine-to-machine application',
      ({ application }) =>
        api.db.application.update({
          where: { id: application.id },
          data: { applicationType: 'MACHINE_TO_MACHINE' },
        }),
    ],
  ])('blocks a %s, also for tokens already issued', async (_case, change) => {
    const context = await createSignedIn();
    expect((await getMe(context, context.token)).status).toBe(200);
    await change(context);
    expect(statusesOf(await attempts(context, context.email))).toEqual([404, 404]);
    expect((await getMe(context, context.token)).status).toBe(401);
  });

  it('rejects malformed IDs', async () => {
    const context = { authPath: '/organizations/x/applications/y/auth' };
    expect(statusesOf(await attempts(context, newEmail()))).toEqual([400, 400]);
    expect((await getMe(context, null)).status).toBe(401);
  });
});

describe('the token of an end user', () => {
  it('works only for the application it was issued for', async () => {
    const [a, b] = await Promise.all([createSignedIn(), createSignedIn()]);
    const second = await api.create.application({ organizationId: a.id });
    const secondPath = { authPath: `${a.path}/applications/${second.id}/auth` };

    expect((await getMe(secondPath, a.token)).status).toBe(401);
    expect((await getMe(b, a.token)).status).toBe(401);
    // Signing in to the second application, with the same account, does.
    const signedIn = await login(secondPath, { email: a.email });
    expect(signedIn.body.endUser.id).toBe(a.endUserId);
    expect((await getMe(secondPath, signedIn.body.accessToken)).status).toBe(200);
  });

  it('gives no access to the administrative API', async () => {
    const { token, path, endUserId } = await createSignedIn();
    const endUser = api.withToken(token);
    for (const url of ['/auth/me', '/me', '/organizations', path, `${path}/end-users`]) {
      expect((await endUser.get(url)).status).toBe(401);
    }
    expect((await endUser.patch(`${path}/end-users/${endUserId}`, { name: 'X' })).status).toBe(401);
  });

  it('is not replaceable by the token of an administrative user', async () => {
    const context = await createSignedIn();
    const accessToken = await api.tokenForUser(context.owner);
    expect((await getMe(context, accessToken)).status).toBe(401);
    expect((await getMe(context, null)).status).toBe(401);
  });

  it('stops working when the end user is suspended', async () => {
    const context = await createSignedIn();
    await api.as(context.owner).post(`${context.path}/end-users/${context.endUserId}/suspend`);
    expect((await getMe(context, context.token)).status).toBe(401);
  });
});
