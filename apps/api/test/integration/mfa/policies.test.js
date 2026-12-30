import { randomUUID } from 'node:crypto';
import { createPasswordPolicy } from '../../../src/modules/authentication/password-policy.js';
import { createUserAccountService } from '../../../src/modules/users/user-account.service.js';
import { setupCodeFor } from '../support/mfa.js';
import { createBrowser, createClient, PASSWORD } from '../support/oauth.js';
import { createTestApi } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const OPTIONAL = { requirement: 'OPTIONAL' };
const REQUIRED = { requirement: 'REQUIRED' };
const inMinutes = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
const codeOf = ({ status, body }) => [status, body.error?.code];

/** An organization with a client, its end user, and an owner who can change policies. */
async function setUp() {
  const organization = await api.createOrganization();
  const client = await createClient(api, {
    organization: { id: organization.id },
    oidcScopes: ['openid'],
  });
  const admin = api.as(organization.owner);
  const { path } = organization;
  const applicationPath = `${path}/applications/${client.application.id}`;
  const authPath = `${applicationPath}/auth`;
  return {
    organization,
    client,
    admin,
    put: (body, as = admin) =>
      as.put(`${path}/mfa-policy`, { members: OPTIONAL, endUsers: OPTIONAL, ...body }),
    get: () => admin.get(`${path}/mfa-policy`),
    putForApplication: (endUsers) => admin.put(`${applicationPath}/mfa-policy`, { endUsers }),
    getForApplication: () => admin.get(`${applicationPath}/mfa-policy`),
    authPath,
    login: () =>
      api.asStranger().post(`${authPath}/login`, {
        email: client.endUser.email,
        password: PASSWORD,
      }),
    me: ({ accessToken }) => api.withToken(accessToken).get(`${authPath}/me`),
    refresh: ({ refreshToken }) => api.asStranger().post(`${authPath}/refresh`, { refreshToken }),
  };
}

/** Gives a user a second factor through the API, and returns that session. */
async function enroll(user) {
  const accessToken = await api.tokenForUser(user);
  const session = api.withToken(accessToken);
  const { secret } = (await session.post('/auth/mfa/enroll/totp')).body;
  const res = await session.post('/auth/mfa/enroll/totp/verify', {
    totpCode: setupCodeFor(secret),
  });
  if (res.status !== 200) throw new Error(`Setup failed: ${res.text}`);
  return session;
}

describe('the policy of an organization', () => {
  it('requires nothing by default, and is replaced as a whole', async () => {
    const { get, put, organization } = await setUp();
    const none = { requirement: 'OPTIONAL', graceEndsAt: null };
    expect((await get()).body).toEqual({ members: none, endUsers: none, updatedAt: null });

    const res = await put({ endUsers: REQUIRED });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ members: none, endUsers: { requirement: 'REQUIRED' } });
    expect((await get()).body).toEqual(res.body);
    const events = await api.auditEvents(organization.id, 'mfa_policy.updated');
    expect(events).toHaveLength(1);
    expect(events[0].actorUserId).toBe(organization.owner.id);
    // The same again changes nothing, and is not recorded.
    await put({ endUsers: REQUIRED });
    expect(await api.auditEvents(organization.id, 'mfa_policy.updated')).toHaveLength(1);
  });

  it.each([
    ['without a part', { members: undefined }],
    ['with an unknown requirement', { endUsers: { requirement: 'SOMETIMES' } }],
    ['with a grace period for nothing', { endUsers: { ...OPTIONAL, graceEndsAt: inMinutes(5) } }],
    [
      'with an endless grace period',
      { endUsers: { ...REQUIRED, graceEndsAt: inMinutes(144_000) } },
    ],
  ])('is refused %s', async (_name, body) => {
    const { put } = await setUp();
    expect((await put(body)).status).toBe(400);
  });

  it('ends the sessions of end users at once, and codes that were not used yet', async () => {
    const { put, login, me, refresh, client } = await setUp();
    const { body: tokens } = await login();
    const code = await client.getCode();
    const other = await setUp();
    const { body: untouched } = await other.login();
    expect((await me(tokens)).status).toBe(200);

    await put({ endUsers: REQUIRED });
    expect((await me(tokens)).status).toBe(401);
    expect((await refresh(tokens)).status).toBe(401);
    expect((await client.exchange(code)).status).toBe(400);
    expect((await login()).body).toMatchObject({ mfa: { step: 'ENROLL' } });
    expect((await other.me(untouched)).status).toBe(200);
  });

  it('waits for the grace period, and then stops sessions when they are refreshed', async () => {
    const { put, login, me, refresh, organization } = await setUp();
    await put({ endUsers: { ...REQUIRED, graceEndsAt: inMinutes(5) } });
    const { body: tokens } = await login();
    expect(tokens).toHaveProperty('accessToken');
    const refreshed = (await refresh(tokens)).body;
    expect((await me(refreshed)).status).toBe(200);

    await api.db.organizationMfaPolicy.update({
      where: { organizationId: organization.id },
      data: { endUserGraceEndsAt: new Date(Date.now() - 1000) },
    });
    expect((await refresh(refreshed)).status).toBe(401);
    expect((await me(refreshed)).status).toBe(401);
    const session = await api.db.endUserSession.findUnique({ where: { id: tokens.sessionId } });
    expect(session.revokedReason).toBe('MFA_REQUIRED');
  });

  it('can only be asked of members by someone who has a second factor', async () => {
    const { put, organization } = await setUp();
    const members = { requirement: 'ADMINISTRATORS' };
    expect(codeOf(await put({ members }))).toEqual([409, 'MFA_NOT_SET_UP']);

    const [admin, viewer] = [
      await organization.addMember('admin'),
      await organization.addMember('viewer'),
    ];
    const [asAdmin, asViewer] = await Promise.all(
      [admin, viewer].map(async ({ user }) => api.withToken(await api.tokenForUser(user))),
    );
    const owner = await enroll(organization.owner);
    expect((await put({ members }, owner)).status).toBe(200);
    // Whoever only reads is not an administrator, and the owner just used theirs.
    expect((await asAdmin.get('/me')).status).toBe(401);
    expect((await asViewer.get('/me')).status).toBe(200);
    expect((await owner.get('/me')).status).toBe(200);

    expect((await put({ members: { requirement: 'EVERYONE' } }, owner)).status).toBe(200);
    expect((await asViewer.get('/me')).status).toBe(401);
  });

  it('reaches a member who becomes an administrator, when they refresh', async () => {
    const accounts = createUserAccountService({
      store: api.store,
      passwordHasher: api.passwordHasher,
      passwordPolicy: createPasswordPolicy({ minLength: 15 }),
    });
    const { put, organization } = await setUp();
    await put({ members: { requirement: 'ADMINISTRATORS' } }, await enroll(organization.owner));
    const email = `${randomUUID()}@example.com`;
    const { userId } = await accounts.create({ email, password: PASSWORD });
    const { id: membershipId } = await api.create.membership({
      userId,
      organizationId: organization.id,
    });
    const { body } = await api
      .asStranger()
      .post('/auth/login', { email, password: PASSWORD, tokenTransport: 'body' });
    const refresh = (refreshToken) => api.asStranger().post('/auth/refresh', { refreshToken });
    const { status, body: refreshed } = await refresh(body.refreshToken);
    expect(status).toBe(200);
    await api.db.membershipRole.create({
      data: {
        organizationId: organization.id,
        membershipId,
        roleId: organization.roleIds.admin,
      },
    });
    expect((await refresh(refreshed.refreshToken)).status).toBe(401);
  });
});

describe('the policy of an application', () => {
  it('adds to that of the organization, and cannot weaken it', async () => {
    const { put, putForApplication, getForApplication, login } = await setUp();
    const added = await putForApplication(REQUIRED);
    expect(added.body.effective).toEqual({ requirement: 'REQUIRED', graceEndsAt: null });
    expect((await login()).body).toHaveProperty('mfa');

    await put({ endUsers: REQUIRED });
    const weaker = await putForApplication(OPTIONAL);
    expect(weaker.body).toMatchObject({
      endUsers: OPTIONAL,
      effective: { requirement: 'REQUIRED', graceEndsAt: null },
    });
    expect((await login()).body).toHaveProperty('mfa');
    expect((await getForApplication()).body).toEqual(weaker.body);
  });

  it('uses the earlier of two dates', async () => {
    const { put, putForApplication } = await setUp();
    const [soon, later] = [inMinutes(5), inMinutes(50)];
    await put({ endUsers: { ...REQUIRED, graceEndsAt: soon } });
    const { body } = await putForApplication({ ...REQUIRED, graceEndsAt: later });
    expect(body.effective).toEqual({ requirement: 'REQUIRED', graceEndsAt: soon });
  });

  it('ends only the sessions of that application', async () => {
    const one = await setUp();
    const sibling = await createClient(api, {
      organization: one.client.organization,
      endUser: one.client.endUser,
    });
    const siblingPath = `${one.organization.path}/applications/${sibling.application.id}/auth`;
    const { email } = one.client.endUser;
    const { body: there } = await api
      .asStranger()
      .post(`${siblingPath}/login`, { email, password: PASSWORD });
    const { body: here } = await one.login();
    await one.putForApplication(REQUIRED);
    expect((await one.me(here)).status).toBe(401);
    expect((await api.withToken(there.accessToken).get(`${siblingPath}/me`)).status).toBe(200);
  });

  it('stops a client that refreshes, and asks for the code when it starts again', async () => {
    const { client, organization } = await setUp();
    const browser = createBrowser(api.app);
    const tokens = await client.getTokens(browser, { scope: 'openid orders:read' });
    // As when a grace period ends: nothing was revoked.
    await api.store.mfaPolicies.saveForOrganization({
      organizationId: organization.id,
      changes: { endUserRequirement: 'REQUIRED' },
    });
    const refreshed = await client.refresh(tokens.refresh_token);
    expect([refreshed.status, refreshed.body.error]).toEqual([400, 'invalid_grant']);
    const { res } = await client.signIn(browser);
    expect(res.body.step).toBe('SECOND_FACTOR');
  });
});

describe('losing a second factor', () => {
  const setUpLost = async () => {
    const target = await setUp();
    await target.put({ endUsers: REQUIRED });
    const { challengeToken } = (await target.login()).body.mfa;
    const challenge = (step, body) =>
      api
        .asStranger()
        .post(`${target.authPath}/mfa/challenge/${step}`, { challengeToken, ...body });
    const { secret } = (await challenge('setup')).body;
    const { body: tokens } = await challenge('setup/verify', { totpCode: setupCodeFor(secret) });
    const resetPath = `${target.organization.path}/end-users/${target.client.endUser.id}/reset-mfa`;
    return { ...target, tokens, resetPath };
  };

  it('an administrator can remove that of an end user, who then sets up a new one', async () => {
    const { admin, organization, tokens, me, login, resetPath, client } = await setUpLost();
    expect((await login()).body.mfa.step).toBe('VERIFY');
    expect((await admin.post(resetPath)).status).toBe(204);
    expect((await me(tokens)).status).toBe(401);
    // It is no way around the policy.
    expect((await login()).body.mfa.step).toBe('ENROLL');
    const events = await api.auditEvents(organization.id, 'end_user.mfa_reset');
    expect(events).toEqual([
      expect.objectContaining({
        actorUserId: organization.owner.id,
        resourceId: client.endUser.id,
      }),
    ]);
    // Again, there is nothing left to do.
    expect((await admin.post(resetPath)).status).toBe(204);
    expect(await api.auditEvents(organization.id, 'end_user.mfa_reset')).toHaveLength(1);
  });

  it('needs its own permission, and can be denied by a policy', async () => {
    const { organization, login, resetPath, admin } = await setUpLost();
    const { user } = await organization.addMember('security-admin');
    expect((await api.as(user).post(resetPath)).status).toBe(403);
    await api.create.policy({
      organizationId: organization.id,
      userId: organization.owner.id,
      action: 'end-users:reset-mfa',
      effect: 'DENY',
    });
    expect((await admin.post(resetPath)).status).toBe(403);
    expect((await login()).body.mfa.step).toBe('VERIFY');
  });

  it('an operator can remove that of an administrator', async () => {
    const accounts = createUserAccountService({ store: api.store });
    const user = await api.create.user();
    await expect(accounts.resetMfa({ email: user.email })).rejects.toMatchObject({
      code: 'MFA_NOT_SET_UP',
    });
    const session = await enroll(user);
    await accounts.resetMfa({ email: user.email });
    expect((await session.get('/me')).status).toBe(401);
    expect(await api.store.userMfa.hasActive({ userId: user.id })).toBe(false);
    const event = await api.db.auditEvent.findFirst({
      where: { resourceId: user.id, eventType: 'user.mfa_reset' },
    });
    expect(event.metadata).toMatchObject({ source: 'command-line' });
  });
});
