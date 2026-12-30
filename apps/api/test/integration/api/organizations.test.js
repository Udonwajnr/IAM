import { randomUUID } from 'node:crypto';
import {
  organizationPageResponse,
  organizationResponse,
} from '../../../src/modules/organizations/organization.schemas.js';
import { rolePageResponse } from '../../../src/modules/roles/role.schemas.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const uniqueSlug = () => `slug-${randomUUID()}`;

describe('POST /organizations', () => {
  it('creates the organization and makes the caller its active owner', async () => {
    const user = await api.create.user();
    const slug = uniqueSlug();
    const res = await api
      .as(user)
      .post('/organizations', { name: '  Acme  ', slug, metadata: { region: 'eu', seats: 5 } });

    expect(res.status).toBe(201);
    expect(res.headers.location).toBe(`/api/v1/organizations/${res.body.id}`);
    organizationResponse.parse(res.body);
    expect(res.body).toMatchObject({
      name: 'Acme',
      slug,
      metadata: { region: 'eu', seats: 5 },
      membership: { status: 'ACTIVE', roles: [{ key: 'owner' }] },
    });
    expect(await api.auditEvents(res.body.id, 'organization.created')).toMatchObject([
      { actorUserId: user.id, resourceId: res.body.id, resourceType: 'organization' },
    ]);
  });

  it('gives the owner role every permission in the catalog', async () => {
    const { roleIds } = await api.createOrganization();
    const [granted, catalog] = await Promise.all([
      api.db.rolePermission.count({ where: { roleId: roleIds.owner } }),
      // Other test files add throwaway permissions named "users:...".
      api.db.permission.count({ where: { NOT: { key: { startsWith: 'users:' } } } }),
    ]);
    expect(granted).toBe(catalog);
  });

  it('generates a slug from the name, and a different one when it is taken', async () => {
    const user = await api.create.user();
    const unique = randomUUID().slice(0, 8);
    const name = `Café Zürich ${unique}`;
    const first = await api.as(user).post('/organizations', { name });
    const second = await api.as(user).post('/organizations', { name });

    expect(first.body.slug).toBe(`cafe-zurich-${unique}`);
    expect(second.status).toBe(201);
    expect(second.body.slug).toMatch(new RegExp(`^cafe-zurich-${unique}-[0-9a-f]{8}$`));
  });

  it('creates nothing at all when the slug is taken', async () => {
    const { organization } = await api.createOrganization();
    const user = await api.create.user();
    const res = await api.as(user).post('/organizations', { name: 'B', slug: organization.slug });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLUG_TAKEN');
    expect(await api.db.membership.count({ where: { userId: user.id } })).toBe(0);
  });

  it('gives a contested slug to exactly one of two concurrent requests', async () => {
    const [a, b] = await Promise.all([api.create.user(), api.create.user()]);
    const body = { name: 'Race', slug: uniqueSlug() };
    const responses = await Promise.all([a, b].map((u) => api.as(u).post('/organizations', body)));
    expect(statusesOf(responses)).toEqual([201, 409]);
  });

  it.each([
    ['a missing name', {}, 'name'],
    ['a blank name', { name: '   ' }, 'name'],
    ['a NUL character', { name: 'a\u0000b' }, 'name'],
    ['an invalid slug', { name: 'A', slug: 'Not A Slug' }, 'slug'],
    ['nested metadata', { name: 'A', metadata: { a: { b: 1 } } }, 'metadata.a'],
    ['an unknown field', { name: 'A', status: 'SUSPENDED' }, ''],
    ['a user ID', { name: 'A', userId: randomUUID() }, ''],
  ])('rejects %s', async (_case, body, path) => {
    const user = await api.create.user();
    const res = await api.as(user).post('/organizations', body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details.map((detail) => detail.path)).toContain(path);
  });

  it('is rate limited for each user', async () => {
    const [user, other] = await Promise.all([api.create.user(), api.create.user()]);
    // Invalid bodies count as well, and are quick.
    for (let i = 0; i < 10; i += 1) await api.as(user).post('/organizations', {});

    const res = await api.as(user).post('/organizations', { name: 'One more' });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect((await api.as(other).post('/organizations', { name: 'Other' })).status).toBe(201);
  });
});

describe('GET /organizations', () => {
  it('returns only organizations the user can act in, page by page', async () => {
    const mine = await Promise.all([1, 2, 3].map(() => api.createOrganization()));
    const [suspendedIn, deactivated] = await Promise.all([
      api.createOrganization(),
      api.createOrganization(),
    ]);
    const user = await api.create.user();
    const join = (organizationId, overrides) =>
      api.create.membership({ userId: user.id, organizationId, ...overrides });
    for (const { id } of mine) await join(id);
    await join(suspendedIn.id, { status: 'SUSPENDED' });
    await join(deactivated.id);
    await api.as(deactivated.owner).delete(deactivated.path);

    const first = await api.as(user).get('/organizations?limit=2');
    organizationPageResponse.parse(first.body);
    const second = await api.as(user).get(`/organizations?limit=2&cursor=${first.body.nextCursor}`);

    expect(first.body.data).toHaveLength(2);
    expect(second.body.nextCursor).toBeNull();
    expect([...first.body.data, ...second.body.data].map(({ id }) => id)).toEqual(
      mine.map(({ id }) => id),
    );
    expect(first.body.data[0].membership.status).toBe('ACTIVE');
  });

  it.each(['limit=0', 'limit=101', 'limit=x', 'cursor=nonsense', 'userId=1'])(
    'rejects ?%s',
    async (query) => {
      const res = await api.as(await api.create.user()).get(`/organizations?${query}`);
      expect(res.status).toBe(400);
    },
  );
});

describe('GET /organizations/:organizationId', () => {
  it('returns the organization with the caller’s membership and roles', async () => {
    const { path, addMember, id } = await api.createOrganization();
    const { user, membershipId } = await addMember('viewer');
    const res = await api.as(user).get(path);

    expect(res.status).toBe(200);
    organizationResponse.parse(res.body);
    expect(res.body).toMatchObject({
      id,
      membership: { id: membershipId, roles: [{ key: 'viewer' }] },
    });
  });

  it('answers the same for another tenant’s organization as for a missing one', async () => {
    const [{ owner }, other] = await Promise.all([
      api.createOrganization(),
      api.createOrganization(),
    ]);
    const existing = await api.as(owner).get(other.path);
    const missing = await api.as(owner).get(`/organizations/${randomUUID()}`);

    expect(existing.status).toBe(404);
    expect(missing.status).toBe(404);
    expect({ ...existing.body.error, requestId: 0 }).toEqual({
      ...missing.body.error,
      requestId: 0,
    });
  });
});

describe('PATCH /organizations/:organizationId', () => {
  it('lets an administrator update it, and audits the change', async () => {
    const { id, path, organization, addMember } = await api.createOrganization();
    const { user } = await addMember('admin');
    const slug = uniqueSlug();
    const res = await api
      .as(user)
      .patch(path, { name: organization.name, slug, metadata: { note: 'private' } });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ slug, metadata: { note: 'private' } });
    const [event] = await api.auditEvents(id, 'organization.updated');
    expect(event.metadata).toMatchObject({
      changedFields: ['slug', 'metadata'],
      values: { slug: { before: organization.slug, after: slug } },
    });
    expect(JSON.stringify(event.metadata)).not.toContain('private');
  });

  it('records nothing when nothing changes', async () => {
    const { id, path, owner, organization } = await api.createOrganization();
    const res = await api.as(owner).patch(path, { name: organization.name });
    expect(res.status).toBe(200);
    expect(await api.auditEvents(id, 'organization.updated')).toEqual([]);
  });

  it('refuses a slug that is taken', async () => {
    const [a, b] = await Promise.all([api.createOrganization(), api.createOrganization()]);
    const res = await api.as(a.owner).patch(a.path, { slug: b.organization.slug });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLUG_TAKEN');
  });

  it.each([{}, { status: 'SUSPENDED' }, { deletedAt: null }, { id: randomUUID() }])(
    'rejects %j',
    async (body) => {
      const { path, owner } = await api.createOrganization();
      expect((await api.as(owner).patch(path, body)).status).toBe(400);
    },
  );
});

describe('DELETE /organizations/:organizationId', () => {
  it('ends all access and keeps the data and audit history', async () => {
    const { id, path, owner, roleIds, addMember } = await api.createOrganization();
    const { user } = await addMember('viewer');
    const session = await api.create.session({ userId: user.id, organizationId: id });
    const personal = await api.create.session({ userId: user.id });
    const token = await api.create.refreshToken({ sessionId: session.id });
    const email = `${randomUUID()}@example.com`;
    await api.as(owner).post(`${path}/invitations`, { email, roleIds: [roleIds.viewer] });
    const invitee = await api.create.user({
      email,
      normalizedEmail: email,
      emailVerifiedAt: new Date(),
    });

    const [endUser, application] = await Promise.all([
      api.create.endUser({ organizationId: id }),
      api.create.application({ organizationId: id, status: 'DISABLED' }),
    ]);
    const endUserSession = await api.create.endUserSession({
      organizationId: id,
      endUserId: endUser.id,
      applicationId: application.id,
    });

    expect((await api.as(owner).delete(path)).status).toBe(204);

    for (const member of [owner, user]) {
      expect((await api.as(member).get(path)).status).toBe(404);
    }
    expect((await api.as(owner).patch(path, { name: 'New' })).status).toBe(404);
    expect((await api.as(owner).delete(path)).status).toBe(404);
    const accept = await api
      .as(invitee)
      .post(`/invitations/${api.outbox.lastTokenFor(email)}/accept`);
    expect(accept.status).toBe(404);

    const revokedAt = expect.any(Date);
    expect(await api.db.session.findUnique({ where: { id: session.id } })).toMatchObject({
      revokedAt,
    });
    expect(await api.db.refreshToken.findUnique({ where: { id: token.id } })).toMatchObject({
      revokedAt,
    });
    expect(
      await api.db.endUserSession.findUnique({ where: { id: endUserSession.id } }),
    ).toMatchObject({ revokedAt });
    expect(await api.db.session.findUnique({ where: { id: personal.id } })).toMatchObject({
      revokedAt: null,
    });
    expect(await api.db.membership.count({ where: { organizationId: id } })).toBe(2);
    expect(await api.auditEvents(id, 'organization.created')).toHaveLength(1);
    expect(await api.auditEvents(id, 'organization.deactivated')).toMatchObject([
      { actorUserId: owner.id, metadata: { revokedInvitations: 1 } },
    ]);
  });

  it('is refused while an application is active', async () => {
    const { id, path, owner } = await api.createOrganization();
    const application = await api.create.application({ organizationId: id });
    const blocked = await api.as(owner).delete(path);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('ORGANIZATION_HAS_ACTIVE_APPLICATIONS');

    await api.db.application.update({
      where: { id: application.id },
      data: { status: 'DISABLED' },
    });
    expect((await api.as(owner).delete(path)).status).toBe(204);
  });

  it('is refused to administrators', async () => {
    const { path, addMember } = await api.createOrganization();
    const { user } = await addMember('admin');
    expect((await api.as(user).delete(path)).status).toBe(403);
  });
});

describe('GET /organizations/:organizationId/roles', () => {
  it('lists the organization’s own roles with their permissions', async () => {
    const { path, owner, roleIds } = await api.createOrganization();
    const res = await api.as(owner).get(`${path}/roles`);
    rolePageResponse.parse(res.body);
    expect(res.body.data.map(({ id }) => id).sort()).toEqual(Object.values(roleIds).sort());
    expect(res.body.data.find(({ key }) => key === 'viewer').permissions).toEqual([
      'members:read',
      'organizations:read',
      'roles:read',
    ]);
  });
});
