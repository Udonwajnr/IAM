import { randomUUID } from 'node:crypto';
import {
  endUserIdentityPageResponse,
  endUserIdentityResponse,
  endUserPageResponse,
  endUserResponse,
} from '../../../src/modules/end-users/end-user.schemas.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const newEmail = () => `${randomUUID()}@customer.example`;

/** An organization with one end user, who is signed in to two applications. */
async function createSignedInEndUser(overrides) {
  const organization = await api.createOrganization();
  const organizationId = organization.id;
  const endUser = await api.create.endUser({ organizationId, ...overrides });
  const identity = await api.create.endUserIdentity({ organizationId, endUserId: endUser.id });
  for (let i = 0; i < 2; i += 1) {
    const application = await api.create.application({ organizationId });
    const context = { organizationId, endUserId: endUser.id, applicationId: application.id };
    const session = await api.create.endUserSession(context);
    await api.create.endUserRefreshToken({ organizationId, sessionId: session.id });
    await api.create.authorizationCode(context);
  }
  return {
    ...organization,
    endUser,
    identity,
    endUserPath: `${organization.path}/end-users/${endUser.id}`,
  };
}

/** What the end user could still use. */
async function countAccess({ id: endUserId }) {
  const [sessions, tokens, codes] = await Promise.all([
    api.db.endUserSession.count({ where: { endUserId, revokedAt: null } }),
    api.db.endUserRefreshToken.count({ where: { session: { endUserId }, revokedAt: null } }),
    api.db.oAuthAuthorizationCode.count({ where: { endUserId, consumedAt: null } }),
  ]);
  return { sessions, tokens, codes };
}
const NO_ACCESS = { sessions: 0, tokens: 0, codes: 0 };
const FULL_ACCESS = { sessions: 2, tokens: 2, codes: 2 };

describe('creating', () => {
  it('normalizes the input, and records who did it without personal data', async () => {
    const { id, path, owner } = await api.createOrganization();
    const email = newEmail();
    const res = await api.as(owner).post(`${path}/end-users`, {
      email: ` ${email.toUpperCase()} `,
      username: 'Ada.L',
      name: 'Ada Lovelace',
      phoneNumber: '+41446681800',
      profile: { locale: 'en-GB', zoneinfo: 'Europe/London' },
      metadata: { plan: 'pro' },
    });

    expect(res.status).toBe(201);
    endUserResponse.parse(res.body);
    expect(res.body).toMatchObject({
      email,
      username: 'ada.l',
      status: 'ACTIVE',
      emailVerifiedAt: null,
      phoneNumberVerifiedAt: null,
      profile: { locale: 'en-GB', zoneinfo: 'Europe/London' },
      metadata: { plan: 'pro' },
      identities: [],
    });
    expect(res.headers.location).toBe(`/api/v1${path}/end-users/${res.body.id}`);

    const events = await api.auditEvents(id, 'end_user.created');
    expect(events).toMatchObject([
      { actorUserId: owner.id, resourceType: 'end_user', resourceId: res.body.id },
    ]);
    expect(JSON.stringify(events)).not.toMatch(/lovelace|ada\.l|customer\.example/i);
  });

  it('creates no membership and no administrative user', async () => {
    const { id, path, owner } = await api.createOrganization();
    const email = newEmail();
    await api.as(owner).post(`${path}/end-users`, { email });
    expect(await api.db.membership.count({ where: { organizationId: id } })).toBe(1);
    expect(await api.db.user.count({ where: { normalizedEmail: email } })).toBe(0);
  });

  it('allows an email once in each organization, also in a race', async () => {
    const [a, b] = await Promise.all([api.createOrganization(), api.createOrganization()]);
    const email = newEmail();
    const add = ({ owner, path }, body) =>
      api.as(owner).post(`${path}/end-users`, { email, ...body });

    expect(statusesOf(await Promise.all([add(a), add(a)]))).toEqual([201, 409]);
    const duplicate = await add(a, { email: email.toUpperCase() });
    expect(duplicate.body.error.code).toBe('EMAIL_TAKEN');
    expect((await add(b)).status).toBe(201);
  });

  it('rejects a username that is taken', async () => {
    const { path, owner } = await api.createOrganization();
    const add = (username) =>
      api.as(owner).post(`${path}/end-users`, { email: newEmail(), username });
    expect((await add('grace')).status).toBe(201);
    const res = await add('Grace');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('USERNAME_TAKEN');
  });

  it.each([
    {},
    { email: 'not-an-email' },
    { email: 'a@example.com', emailVerifiedAt: '2026-01-01T00:00:00.000Z' },
    { email: 'a@example.com', status: 'SUSPENDED' },
    { email: 'a@example.com', organizationId: randomUUID() },
    { email: 'a@example.com', password: 'secret' },
    { email: 'a@example.com', username: 'a@example.com' },
    { email: 'a@example.com', phoneNumber: '0446681800' },
    { email: 'a@example.com', profile: { picture: 'javascript:alert(1)' } },
    { email: 'a@example.com', profile: { zoneinfo: 'Mars/Base' } },
    { email: 'a@example.com', profile: { locale: 'not a locale' } },
    { email: 'a@example.com', metadata: { nested: { a: 1 } } },
  ])('rejects %j', async (body) => {
    const { id, path, owner } = await api.createOrganization();
    const res = await api.as(owner).post(`${path}/end-users`, body);
    expect(res.status).toBe(400);
    expect(await api.db.endUser.count({ where: { organizationId: id } })).toBe(0);
  });
});

describe('listing', () => {
  it('pages through this organization’s end users only', async () => {
    const [mine, other] = await Promise.all([api.createOrganization(), api.createOrganization()]);
    await api.create.endUser({ organizationId: other.id });
    await api.create.endUser({ organizationId: mine.id, deletedAt: new Date() });
    const a = await api.create.endUser({ organizationId: mine.id });
    const b = await api.create.endUser({ organizationId: mine.id });

    const list = (query) => api.as(mine.owner).get(`${mine.path}/end-users?${query}`);
    const first = await list('limit=1');
    const second = await list(`limit=1&cursor=${first.body.nextCursor}`);

    endUserPageResponse.parse(first.body);
    expect(first.body.data.map(({ id }) => id)).toEqual([a.id]);
    expect(second.body.data.map(({ id }) => id)).toEqual([b.id]);
    expect(second.body.nextCursor).toBeNull();
  });

  it('searches email, name and username, and filters by status', async () => {
    const { id: organizationId, path, owner } = await api.createOrganization();
    const ada = await api.create.endUser({
      organizationId,
      name: 'Ada 100%',
      username: 'countess',
    });
    const grace = await api.create.endUser({ organizationId, name: 'Grace', status: 'SUSPENDED' });
    const find = async (query) => {
      const res = await api.as(owner).get(`${path}/end-users?${new URLSearchParams(query)}`);
      return res.body.data.map(({ id }) => id);
    };

    expect(await find({ search: 'ADA' })).toContain(ada.id);
    expect(await find({ search: 'COUNT' })).toEqual([ada.id]);
    expect(await find({ search: grace.email })).toEqual([grace.id]);
    expect(await find({ search: '%' })).toEqual([ada.id]);
    expect(await find({ status: 'SUSPENDED' })).toEqual([grace.id]);
    expect(await find({ status: 'ACTIVE', search: 'grace' })).toEqual([]);
  });

  it.each(['status=DELETED', 'limit=0', 'organizationId=x', 'deletedAt='])(
    'rejects ?%s',
    async (query) => {
      const { path, owner } = await api.createOrganization();
      expect((await api.as(owner).get(`${path}/end-users?${query}`)).status).toBe(400);
    },
  );
});

describe('getting', () => {
  it('returns the profile and identities, without provider subjects or session data', async () => {
    const { owner, endUserPath, identity } = await createSignedInEndUser();
    const res = await api.as(owner).get(endUserPath);
    expect(res.status).toBe(200);
    // The schema is strict, so any other property would fail here.
    endUserResponse.parse(res.body);
    expect(res.body.identities).toMatchObject([{ id: identity.id, provider: 'google' }]);
    expect(res.text).not.toContain(identity.providerSubject);
  });
});

describe('updating', () => {
  it('changes only the given fields, and records their names', async () => {
    const { id, owner, endUserPath, endUser } = await createSignedInEndUser({
      name: 'Ada',
      username: 'ada',
      emailVerifiedAt: new Date(),
    });
    const res = await api.as(owner).patch(endUserPath, { name: 'Countess', username: null });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: endUser.id,
      name: 'Countess',
      username: null,
      email: endUser.email,
      emailVerifiedAt: endUser.emailVerifiedAt.toISOString(),
    });
    expect(await api.auditEvents(id, 'end_user.updated')).toMatchObject([
      { actorUserId: owner.id, metadata: { changedFields: ['username', 'name'] } },
    ]);
    expect(await api.auditEvents(id, 'end_user.email_changed')).toEqual([]);
  });

  it('makes a new email unverified, and records the change without the address', async () => {
    const { id, owner, endUserPath, endUser } = await createSignedInEndUser({
      emailVerifiedAt: new Date(),
    });
    const email = newEmail();
    const same = await api.as(owner).patch(endUserPath, { email: endUser.email.toUpperCase() });
    expect(same.body.emailVerifiedAt).not.toBeNull();

    const res = await api.as(owner).patch(endUserPath, { email });
    expect(res.body).toMatchObject({ email, emailVerifiedAt: null });
    const events = await api.auditEvents(id, 'end_user.email_changed');
    expect(events).toMatchObject([{ resourceId: endUser.id, metadata: { wasVerified: true } }]);
    expect(JSON.stringify(events)).not.toContain('customer.example');
  });

  it('makes a new phone number unverified', async () => {
    const { owner, endUserPath } = await createSignedInEndUser({
      phoneNumber: '+41446681800',
      phoneNumberVerifiedAt: new Date(),
    });
    const update = (phoneNumber) => api.as(owner).patch(endUserPath, { phoneNumber });
    expect((await update('+41446681800')).body.phoneNumberVerifiedAt).not.toBeNull();
    expect((await update('+41446681801')).body.phoneNumberVerifiedAt).toBeNull();
    expect((await update(null)).body.phoneNumber).toBeNull();
  });

  it('records nothing when nothing changes', async () => {
    const { id, owner, endUserPath } = await createSignedInEndUser({ metadata: { plan: 'pro' } });
    const res = await api.as(owner).patch(endUserPath, { metadata: { plan: 'pro' } });
    expect(res.status).toBe(200);
    expect(await api.auditEvents(id, 'end_user.updated')).toEqual([]);
  });

  it('refuses an email that another end user has', async () => {
    const { id, owner, endUserPath, endUser } = await createSignedInEndUser();
    const other = await api.create.endUser({ organizationId: id });
    const res = await api.as(owner).patch(endUserPath, { email: other.email });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
    expect(await api.db.endUser.findUnique({ where: { id: endUser.id } })).toMatchObject({
      email: endUser.email,
    });
  });

  it.each([
    {},
    { id: randomUUID() },
    { organizationId: randomUUID() },
    { status: 'SUSPENDED' },
    { emailVerifiedAt: '2026-01-01T00:00:00.000Z' },
    { email: null },
    { createdAt: '2026-01-01T00:00:00.000Z' },
  ])('rejects %j', async (body) => {
    const { owner, endUserPath } = await createSignedInEndUser();
    expect((await api.as(owner).patch(endUserPath, body)).status).toBe(400);
  });
});

describe('suspending and reactivating', () => {
  it('ends access in every application, and does not restore it', async () => {
    const { id, owner, endUser, endUserPath } = await createSignedInEndUser();
    expect(await countAccess(endUser)).toEqual(FULL_ACCESS);

    const suspended = await api.as(owner).post(`${endUserPath}/suspend`);
    expect(suspended.status).toBe(200);
    expect(suspended.body.status).toBe('SUSPENDED');
    expect(await countAccess(endUser)).toEqual(NO_ACCESS);

    const reactivated = await api.as(owner).post(`${endUserPath}/reactivate`);
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.status).toBe('ACTIVE');
    expect(await countAccess(endUser)).toEqual(NO_ACCESS);

    expect(await api.auditEvents(id, 'end_user.suspended')).toMatchObject([
      { actorUserId: owner.id, resourceId: endUser.id, metadata: { revokedSessions: 2 } },
    ]);
    expect(await api.auditEvents(id, 'end_user.reactivated')).toHaveLength(1);
  });

  it('leaves other end users and administrators signed in', async () => {
    const target = await createSignedInEndUser();
    const bystander = await createSignedInEndUser();
    const { id: organizationId, owner, endUserPath } = target;
    const colleague = await api.create.endUser({ organizationId });
    const application = await api.create.application({ organizationId });
    const colleagueSession = await api.create.endUserSession({
      organizationId,
      endUserId: colleague.id,
      applicationId: application.id,
    });
    const adminSession = await api.create.session({ userId: owner.id, organizationId });

    await api.as(owner).post(`${endUserPath}/suspend`);

    expect(await countAccess(bystander.endUser)).toEqual(FULL_ACCESS);
    const notRevoked = { revokedAt: null };
    expect(
      await api.db.endUserSession.findUnique({ where: { id: colleagueSession.id } }),
    ).toMatchObject(notRevoked);
    expect(await api.db.session.findUnique({ where: { id: adminSession.id } })).toMatchObject(
      notRevoked,
    );
  });

  it('leaves an end user signed in when a member with the same email is suspended', async () => {
    const { path, owner, addMember, endUser, endUserPath } = await createSignedInEndUser();
    const { user, membershipId } = await addMember('viewer');
    const renamed = await api.as(owner).patch(endUserPath, { email: user.email });
    expect(renamed.status).toBe(200);

    const res = await api
      .as(owner)
      .patch(`${path}/members/${membershipId}`, { status: 'SUSPENDED' });
    expect(res.status).toBe(200);
    expect(await countAccess(endUser)).toEqual(FULL_ACCESS);
  });

  it('refuses a change that does not apply, also in a race', async () => {
    const { owner, endUserPath } = await createSignedInEndUser();
    const early = await api.as(owner).post(`${endUserPath}/reactivate`);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('INVALID_STATUS_CHANGE');

    const suspend = () => api.as(owner).post(`${endUserPath}/suspend`);
    expect(statusesOf(await Promise.all([suspend(), suspend()]))).toEqual([200, 409]);
  });
});

describe('deleting', () => {
  it('ends access, hides the end user, and keeps the record and its history', async () => {
    const { id, path, owner, endUser, endUserPath, identity } = await createSignedInEndUser();
    expect((await api.as(owner).delete(endUserPath)).status).toBe(204);

    expect(await countAccess(endUser)).toEqual(NO_ACCESS);
    expect((await api.as(owner).get(endUserPath)).status).toBe(404);
    expect((await api.as(owner).post(`${endUserPath}/reactivate`)).status).toBe(404);
    expect((await api.as(owner).delete(endUserPath)).status).toBe(404);
    expect((await api.as(owner).get(`${path}/end-users`)).body.data).toEqual([]);

    expect(await api.db.endUser.findUnique({ where: { id: endUser.id } })).toMatchObject({
      deletedAt: expect.any(Date),
    });
    expect(await api.db.endUserIdentity.count({ where: { id: identity.id } })).toBe(0);
    expect(await api.db.endUserSession.count({ where: { endUserId: endUser.id } })).toBe(2);
    expect(await api.auditEvents(id, 'end_user.deactivated')).toMatchObject([
      {
        actorUserId: owner.id,
        resourceId: endUser.id,
        metadata: { revokedSessions: 2, removedIdentities: 1 },
      },
    ]);
  });

  it('lets the same person be added again as a new end user', async () => {
    const { path, owner, endUser, endUserPath, identity } = await createSignedInEndUser();
    await api.as(owner).delete(endUserPath);
    const added = await api.as(owner).post(`${path}/end-users`, { email: endUser.email });
    expect(added.status).toBe(201);
    expect(added.body.id).not.toBe(endUser.id);
    const { provider, providerSubject } = identity;
    const linked = await api
      .as(owner)
      .post(`${path}/end-users/${added.body.id}/identities`, { provider, providerSubject });
    expect(linked.status).toBe(201);
  });
});

describe('identities', () => {
  it('can be added, listed and removed', async () => {
    const { id, owner, endUser, endUserPath, identity } = await createSignedInEndUser();
    const providerSubject = randomUUID();
    const added = await api.as(owner).post(`${endUserPath}/identities`, {
      provider: 'google',
      providerSubject,
      email: 'Ada@Example.com',
    });
    expect(added.status).toBe(201);
    endUserIdentityResponse.parse(added.body);
    expect(added.body).toMatchObject({ email: 'ada@example.com', emailVerifiedAt: null });

    const list = await api.as(owner).get(`${endUserPath}/identities`);
    endUserIdentityPageResponse.parse(list.body);
    expect(list.body.data.map((item) => item.id)).toEqual([identity.id, added.body.id]);

    const identityPath = `${endUserPath}/identities/${added.body.id}`;
    expect((await api.as(owner).delete(identityPath)).status).toBe(204);
    expect((await api.as(owner).delete(identityPath)).status).toBe(404);
    // Someone may be signed in through the identity that was removed.
    expect(await countAccess(endUser)).toEqual(NO_ACCESS);

    const events = [
      ...(await api.auditEvents(id, 'end_user.identity_added')),
      ...(await api.auditEvents(id, 'end_user.identity_removed')),
    ];
    const metadata = { identityId: added.body.id, provider: 'google' };
    expect(events).toMatchObject([
      { actorUserId: owner.id, resourceId: endUser.id, metadata },
      { actorUserId: owner.id, resourceId: endUser.id, metadata },
    ]);
    expect(JSON.stringify(events)).not.toContain(providerSubject);
  });

  it('belong to one end user in an organization, and are never moved or merged', async () => {
    const [a, b] = await Promise.all([createSignedInEndUser(), createSignedInEndUser()]);
    const other = await api.create.endUser({ organizationId: a.id });
    const { provider, providerSubject } = a.identity;
    const body = { provider, providerSubject, email: a.endUser.email };

    const res = await api.as(a.owner).post(`${a.path}/end-users/${other.id}/identities`, body);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IDENTITY_ALREADY_LINKED');
    expect(await api.db.endUserIdentity.findUnique({ where: { id: a.identity.id } })).toMatchObject(
      { endUserId: a.endUser.id },
    );
    expect((await api.as(b.owner).post(`${b.endUserPath}/identities`, body)).status).toBe(201);
  });

  it('cannot be removed through another end user', async () => {
    const { id, path, owner, endUser, identity } = await createSignedInEndUser();
    const other = await api.create.endUser({ organizationId: id });
    const res = await api
      .as(owner)
      .delete(`${path}/end-users/${other.id}/identities/${identity.id}`);
    expect(res.status).toBe(404);
    expect(await countAccess(endUser)).toEqual(FULL_ACCESS);
  });

  it('are limited to 20, also in a race', async () => {
    const { id: organizationId, owner, endUser, endUserPath } = await createSignedInEndUser();
    for (let i = 0; i < 18; i += 1) {
      await api.create.endUserIdentity({ organizationId, endUserId: endUser.id });
    }
    const add = () =>
      api
        .as(owner)
        .post(`${endUserPath}/identities`, { provider: 'google', providerSubject: randomUUID() });
    expect(statusesOf(await Promise.all([add(), add()]))).toEqual([201, 409]);
    expect((await add()).body.error.code).toBe('IDENTITY_LIMIT_REACHED');
  });

  it.each([
    { provider: 'local', providerSubject: 'x' },
    { provider: 'Google', providerSubject: 'x' },
    { provider: 'google', providerSubject: '' },
    { provider: 'google', providerSubject: 'x', emailVerifiedAt: '2026-01-01T00:00:00.000Z' },
    { provider: 'google' },
  ])('reject %j', async (body) => {
    const { owner, endUserPath } = await createSignedInEndUser();
    expect((await api.as(owner).post(`${endUserPath}/identities`, body)).status).toBe(400);
  });
});

describe('authorization', () => {
  // access-control.test.js covers every endpoint for viewers and other tenants.
  it('lets administrators manage end users, until they are suspended', async () => {
    const { path, owner, addMember, endUserPath } = await createSignedInEndUser();
    const { user: admin, membershipId } = await addMember('admin');
    expect((await api.as(admin).patch(endUserPath, { name: 'New' })).status).toBe(200);

    await api.as(owner).patch(`${path}/members/${membershipId}`, { status: 'SUSPENDED' });

    expect((await api.as(admin).get(endUserPath)).status).toBe(404);
    expect((await api.as(admin).patch(endUserPath, { name: 'Again' })).status).toBe(404);
    expect((await api.as(admin).delete(endUserPath)).status).toBe(404);
  });

  it('refuses an administrator who is suspended while their change waits', async () => {
    const { id, addMember, endUser, endUserPath } = await createSignedInEndUser();
    const { user: admin, membershipId } = await addMember('admin');

    const request = await api.db.$transaction(async (tx) => {
      // The lock that every change to members takes.
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
      await tx.membership.update({ where: { id: membershipId }, data: { status: 'SUSPENDED' } });
      const pending = api
        .as(admin)
        .post(`${endUserPath}/suspend`)
        .then((res) => res);
      await new Promise((resolve) => {
        setTimeout(resolve, 300);
      });
      // Wrapped, so that the transaction does not wait for the request.
      return { pending };
    });

    expect((await request.pending).status).toBe(404);
    expect(await countAccess(endUser)).toEqual(FULL_ACCESS);
  });
});
