import { randomUUID } from 'node:crypto';
import {
  memberAccountResponse,
  memberPageResponse,
  memberResponse,
} from '../../../src/modules/memberships/membership.schemas.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const countActiveOwners = (organizationId) =>
  api.db.membership.count({
    where: { organizationId, status: 'ACTIVE', roles: { some: { role: { key: 'owner' } } } },
  });

describe('listing members', () => {
  it('pages through members with their user and roles', async () => {
    const { path, owner, ownerMembershipId, addMember } = await api.createOrganization();
    const { membershipId } = await addMember('viewer');

    const first = await api.as(owner).get(`${path}/members?limit=1`);
    const second = await api
      .as(owner)
      .get(`${path}/members?limit=1&cursor=${first.body.nextCursor}`);

    memberPageResponse.parse(first.body);
    expect(first.body.data).toMatchObject([
      { id: ownerMembershipId, user: { id: owner.id, email: owner.email }, status: 'ACTIVE' },
    ]);
    expect(second.body.data).toMatchObject([{ id: membershipId, roles: [{ key: 'viewer' }] }]);
    expect(second.body.nextCursor).toBeNull();
  });

  it('searches name and email, ignoring case and treating wildcards literally', async () => {
    const { id, path, owner } = await api.createOrganization();
    const people = [
      { name: 'Ada Lovelace', email: `ada-${randomUUID()}@example.com` },
      { name: 'Grace 100% Hopper', email: `grace_${randomUUID()}@navy.example` },
    ];
    for (const person of people) {
      const user = await api.create.user({ ...person, normalizedEmail: person.email });
      await api.create.membership({ userId: user.id, organizationId: id });
    }
    const search = async (term) => {
      const res = await api.as(owner).get(`${path}/members?search=${encodeURIComponent(term)}`);
      return res.body.data.map(({ user }) => user.name);
    };

    expect(await search('LOVE')).toEqual(['Ada Lovelace']);
    expect(await search('navy.example')).toEqual(['Grace 100% Hopper']);
    expect(await search('100%')).toEqual(['Grace 100% Hopper']);
    expect(await search('grace_')).toEqual(['Grace 100% Hopper']);
    expect(await search('a_a')).toEqual([]);
    expect(await search('\\')).toEqual([]);
  });

  it('filters by status', async () => {
    const { path, owner, addMember } = await api.createOrganization();
    const { membershipId } = await addMember('viewer', { status: 'SUSPENDED' });
    const res = await api.as(owner).get(`${path}/members?status=SUSPENDED`);
    expect(res.body.data.map(({ id }) => id)).toEqual([membershipId]);
    expect((await api.as(owner).get(`${path}/members?status=GONE`)).status).toBe(400);
  });
});

describe('getting a member', () => {
  it('returns the member', async () => {
    const { path, addMember } = await api.createOrganization();
    const { user, membershipId } = await addMember('viewer');
    const res = await api.as(user).get(`${path}/members/${membershipId}`);
    expect(res.status).toBe(200);
    memberResponse.parse(res.body);
    expect(res.body.id).toBe(membershipId);
  });
});

describe('getting a member’s account', () => {
  it('shows how they sign in, and nothing about other organizations or their identifiers', async () => {
    const { path, owner, addMember } = await api.createOrganization();
    const { user, membershipId } = await addMember('viewer');
    await api.db.identity.create({
      data: {
        userId: user.id,
        provider: 'github',
        providerSubject: 'subject-1234',
        providerIdentifier: 'their-handle',
      },
    });

    const res = await api.as(owner).get(`${path}/members/${membershipId}/account`);

    expect(res.status).toBe(200);
    memberAccountResponse.parse(res.body);
    expect(res.body).toEqual({
      membershipId,
      user: { id: user.id, name: null, email: user.email },
      status: 'ACTIVE',
      isEmailVerified: true,
      identityProviders: ['github'],
    });
    expect(res.text).not.toMatch(/subject-1234|their-handle/);
  });
});

describe('suspending and reactivating', () => {
  it('blocks the member at once, ends their sessions here, and can be undone', async () => {
    const { id, path, owner, addMember } = await api.createOrganization();
    const { user, membershipId } = await addMember('admin');
    const session = await api.create.session({ userId: user.id, organizationId: id });
    const personal = await api.create.session({ userId: user.id });
    const memberPath = `${path}/members/${membershipId}`;

    const suspended = await api.as(owner).patch(memberPath, { status: 'SUSPENDED' });
    expect(suspended.status).toBe(200);
    expect(suspended.body.status).toBe('SUSPENDED');
    expect((await api.as(user).get(path)).status).toBe(404);
    expect((await api.as(user).patch(memberPath, { status: 'ACTIVE' })).status).toBe(404);
    expect((await api.as(user).patch(path, { name: 'Mine' })).status).toBe(404);
    const sessions = await api.db.session.findMany({ where: { userId: user.id } });
    expect(sessions.find((s) => s.id === session.id).revokedAt).toEqual(expect.any(Date));
    expect(sessions.find((s) => s.id === personal.id).revokedAt).toBeNull();

    const reactivated = await api.as(owner).patch(memberPath, { status: 'ACTIVE' });
    expect(reactivated.body.status).toBe('ACTIVE');
    expect((await api.as(user).get(path)).status).toBe(200);

    for (const event of ['membership.suspended', 'membership.reactivated']) {
      expect(await api.auditEvents(id, event)).toMatchObject([
        { actorUserId: owner.id, resourceId: membershipId, metadata: { userId: user.id } },
      ]);
    }
  });

  it('cannot activate someone who has not joined', async () => {
    const { id, path, owner } = await api.createOrganization();
    const user = await api.create.user();
    const membership = await api.create.membership({
      userId: user.id,
      organizationId: id,
      status: 'INVITED',
      joinedAt: null,
    });
    const res = await api.as(owner).patch(`${path}/members/${membership.id}`, { status: 'ACTIVE' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATUS_CHANGE');
  });
});

describe('changing roles', () => {
  it('replaces the roles and audits the change', async () => {
    const { id, path, owner, roleIds, addMember } = await api.createOrganization();
    const { membershipId } = await addMember('viewer');
    const res = await api
      .as(owner)
      .patch(`${path}/members/${membershipId}`, { roleIds: [roleIds.admin] });

    expect(res.body.roles).toMatchObject([{ key: 'admin' }]);
    expect(await api.auditEvents(id, 'membership.roles_changed')).toMatchObject([
      { metadata: { before: ['viewer'], after: ['admin'] } },
    ]);
  });

  it('does not let administrators create owners, including themselves', async () => {
    const { path, roleIds, addMember } = await api.createOrganization();
    const [admin, viewer] = [await addMember('admin'), await addMember('viewer')];
    for (const { membershipId } of [admin, viewer]) {
      const res = await api
        .as(admin.user)
        .patch(`${path}/members/${membershipId}`, { roleIds: [roleIds.owner] });
      expect(res.status).toBe(403);
    }
  });

  it('does not let administrators act on owners', async () => {
    const { path, ownerMembershipId, roleIds, addMember } = await api.createOrganization();
    await addMember('owner');
    const { user } = await addMember('admin');
    const ownerPath = `${path}/members/${ownerMembershipId}`;

    const responses = [
      await api.as(user).patch(ownerPath, { status: 'SUSPENDED' }),
      await api.as(user).patch(ownerPath, { roleIds: [roleIds.viewer] }),
      await api.as(user).delete(ownerPath),
    ];
    expect(statusesOf(responses)).toEqual([403, 403, 403]);
  });

  it('rejects a role from another organization exactly like a missing one', async () => {
    const [a, b] = await Promise.all([api.createOrganization(), api.createOrganization()]);
    const { membershipId } = await a.addMember('viewer');
    const assign = (roleId) =>
      api.as(a.owner).patch(`${a.path}/members/${membershipId}`, { roleIds: [roleId] });

    const [foreign, missing] = [await assign(b.roleIds.viewer), await assign(randomUUID())];
    expect(foreign.status).toBe(400);
    expect(foreign.body.error.code).toBe('INVALID_ROLES');
    expect(foreign.body.error.message).toBe(missing.body.error.message);
  });
});

describe('removing a member', () => {
  it('deletes the membership and keeps the user', async () => {
    const { id, path, owner, addMember } = await api.createOrganization();
    const { user, membershipId } = await addMember('viewer');
    await api.create.session({ userId: user.id, organizationId: id });

    expect((await api.as(owner).delete(`${path}/members/${membershipId}`)).status).toBe(204);

    expect((await api.as(user).get(path)).status).toBe(404);
    expect(await api.db.user.count({ where: { id: user.id } })).toBe(1);
    expect(await api.db.session.count({ where: { userId: user.id, organizationId: id } })).toBe(0);
    expect(await api.auditEvents(id, 'membership.removed')).toMatchObject([
      { resourceId: membershipId, metadata: { userId: user.id, roles: ['viewer'] } },
    ]);
  });
});

describe('the final owner', () => {
  it('cannot be suspended, demoted or removed', async () => {
    const { id, path, owner, ownerMembershipId, roleIds, addMember } =
      await api.createOrganization();
    // Neither of these counts as an owner who could take over.
    await addMember('owner', { status: 'SUSPENDED' });
    const { user: closedAccount } = await addMember('owner');
    await api.db.user.update({ where: { id: closedAccount.id }, data: { status: 'SUSPENDED' } });
    const ownerPath = `${path}/members/${ownerMembershipId}`;

    const responses = [
      await api.as(owner).patch(ownerPath, { status: 'SUSPENDED' }),
      await api.as(owner).patch(ownerPath, { roleIds: [roleIds.admin] }),
      await api.as(owner).delete(ownerPath),
    ];
    for (const res of responses) {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('LAST_OWNER');
    }
    expect(await api.auditEvents(id, 'membership.removed')).toEqual([]);
  });

  it('can step down once there is another owner', async () => {
    const { path, owner, ownerMembershipId, roleIds, addMember } = await api.createOrganization();
    await addMember('owner');
    const res = await api
      .as(owner)
      .patch(`${path}/members/${ownerMembershipId}`, { roleIds: [roleIds.viewer] });
    expect(res.status).toBe(200);
  });

  // Repeated, because a race that is lost only sometimes is still a bug.
  it.each([1, 2, 3, 4, 5])('survives owners leaving at the same time (%i)', async () => {
    const { id, path, owner, ownerMembershipId, addMember } = await api.createOrganization();
    const second = await addMember('owner');
    const third = await addMember('owner');
    const responses = await Promise.all([
      api.as(owner).delete(`${path}/members/${ownerMembershipId}`),
      api.as(second.user).delete(`${path}/members/${second.membershipId}`),
      api.as(third.user).delete(`${path}/members/${third.membershipId}`),
    ]);
    expect(statusesOf(responses)).toEqual([204, 204, 409]);
    expect(await countActiveOwners(id)).toBe(1);
  });

  it('survives two owners removing each other', async () => {
    const { id, path, owner, ownerMembershipId, addMember } = await api.createOrganization();
    const second = await addMember('owner');
    const responses = await Promise.all([
      api.as(owner).delete(`${path}/members/${second.membershipId}`),
      api.as(second.user).delete(`${path}/members/${ownerMembershipId}`),
    ]);
    // Whoever goes second is no longer a member.
    expect(statusesOf(responses)).toEqual([204, 404]);
    expect(await countActiveOwners(id)).toBe(1);
  });
});
