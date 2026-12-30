import { randomUUID } from 'node:crypto';
import { PERMISSIONS } from '../../../src/modules/authorization/permissions.js';
import { permissionPageResponse, roleResponse } from '../../../src/modules/roles/role.schemas.js';
import { SYSTEM_ROLES } from '../../../src/modules/roles/system-roles.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
let permissionIds;
beforeAll(async () => {
  api = await createTestApi();
  const catalog = await api.db.permission.findMany();
  permissionIds = Object.fromEntries(catalog.map(({ key, id }) => [key, id]));
});
afterAll(() => api.close());

const P = PERMISSIONS;
const idsOf = (...keys) => keys.map((key) => permissionIds[key]);
const expectError = (res, status, code) => {
  expect(res.body.error?.code).toBe(code);
  expect(res.status).toBe(status);
};

describe('system roles', () => {
  it('are created with the organization, as defined', async () => {
    const { path, owner } = await api.createOrganization();
    const { body } = await api.as(owner).get(`${path}/roles`);
    const summarize = ({ key, name, description, permissions }) => ({
      key,
      name,
      description,
      permissions: [...permissions].sort(),
    });
    const byKey = (a, b) => a.key.localeCompare(b.key);
    expect(body.data.map(summarize).sort(byKey)).toEqual(SYSTEM_ROLES.map(summarize).sort(byKey));
    expect(body.data.every(({ isSystem }) => isSystem)).toBe(true);
  });

  it.each(SYSTEM_ROLES.map(({ key }) => key))(
    '%s cannot be changed, even by owners',
    async (key) => {
      const { path, owner, roleIds } = await api.createOrganization();
      const as = api.as(owner);
      const role = `${path}/roles/${roleIds[key]}`;
      const before = (await as.get(role)).body;
      for (const res of [
        await as.patch(role, { name: 'Mine' }),
        await as.put(`${role}/permissions`, { permissionIds: [] }),
        await as.delete(role),
      ]) {
        expectError(res, 409, 'SYSTEM_ROLE_PROTECTED');
      }
      expect((await as.get(role)).body).toEqual(before);
    },
  );
});

describe('custom roles', () => {
  it('can be created, read, changed and deleted, with an audit trail', async () => {
    const { id, path, owner } = await api.createOrganization();
    const as = api.as(owner);
    const created = await as.post(`${path}/roles`, {
      key: 'support',
      name: 'Support',
      permissionIds: idsOf(P.END_USERS_READ),
    });
    expect(created.status).toBe(201);
    const role = roleResponse.parse(created.body);
    expect(role).toMatchObject({ isSystem: false, description: null });
    expect(role.permissions).toEqual([P.END_USERS_READ]);
    expect(created.headers.location).toBe(`/api/v1${path}/roles/${role.id}`);
    const url = `${path}/roles/${role.id}`;
    expect((await as.get(url)).body).toEqual(created.body);

    const updated = await as.patch(url, { name: 'Help desk', description: 'Helps' });
    expect(updated.body).toMatchObject({ key: 'support', name: 'Help desk', description: 'Helps' });

    const replaced = await as.put(`${url}/permissions`, {
      permissionIds: idsOf(P.MEMBERS_READ, P.ROLES_READ),
    });
    permissionPageResponse.parse(replaced.body);
    expect(replaced.body.data.map(({ key }) => key)).toEqual([P.MEMBERS_READ, P.ROLES_READ]);
    expect((await as.get(`${url}/permissions`)).body).toEqual(replaced.body);

    expect((await as.delete(url)).status).toBe(204);
    expect((await as.get(url)).status).toBe(404);

    const events = await api.db.auditEvent.findMany({
      where: { organizationId: id, resourceType: 'role', resourceId: role.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(events.every(({ actorUserId }) => actorUserId === owner.id)).toBe(true);
    expect(
      events.map(({ eventType, metadata: { requestId, ...metadata } }) => {
        expect(requestId).toEqual(expect.any(String));
        return [eventType, metadata];
      }),
    ).toEqual([
      ['role.created', { key: 'support', name: 'Support', permissions: [P.END_USERS_READ] }],
      [
        'role.updated',
        {
          key: 'support',
          values: {
            name: { before: 'Support', after: 'Help desk' },
            description: { before: null, after: 'Helps' },
          },
        },
      ],
      [
        'role.permissions_changed',
        {
          key: 'support',
          added: [P.MEMBERS_READ, P.ROLES_READ],
          removed: [P.END_USERS_READ],
        },
      ],
      [
        'role.deleted',
        { key: 'support', name: 'Help desk', permissions: [P.MEMBERS_READ, P.ROLES_READ] },
      ],
    ]);
  });

  it('records nothing when nothing changes', async () => {
    const { id, path, owner, createRole } = await api.createOrganization();
    const roleId = await createRole([P.MEMBERS_READ]);
    const before = await api.auditEvents(id);
    const as = api.as(owner);
    await as.patch(`${path}/roles/${roleId}`, { name: 'Custom' });
    await as.put(`${path}/roles/${roleId}/permissions`, { permissionIds: idsOf(P.MEMBERS_READ) });
    expect(await api.auditEvents(id)).toHaveLength(before.length);
  });

  it.each([
    [{ key: 'Support', name: 'x' }],
    [{ key: 'support' }],
    [{ key: 'support', name: ' ' }],
    [{ key: 'support', name: 'x', isSystem: true }],
    [{ key: 'support', name: 'x', organizationId: randomUUID() }],
    [{ key: 'support', name: 'x', permissions: [P.MEMBERS_READ] }],
    [{ key: 'support', name: 'x', permissionIds: ['members:read'] }],
  ])('rejects %j', async (body) => {
    const { path, owner } = await api.createOrganization();
    expectError(await api.as(owner).post(`${path}/roles`, body), 400, 'VALIDATION_FAILED');
  });

  it('refuses to change the key', async () => {
    const { path, owner, createRole } = await api.createOrganization();
    const url = `${path}/roles/${await createRole()}`;
    expectError(await api.as(owner).patch(url, { key: 'other' }), 400, 'VALIDATION_FAILED');
  });

  it('rejects unknown and repeated permissions', async () => {
    const { path, owner, createRole } = await api.createOrganization();
    const as = api.as(owner);
    const url = `${path}/roles/${await createRole()}/permissions`;
    const [known] = idsOf(P.MEMBERS_READ);
    const unknown = { permissionIds: [known, randomUUID()] };
    expectError(await as.put(url, unknown), 400, 'INVALID_PERMISSIONS');
    expectError(
      await as.post(`${path}/roles`, { key: 'x', name: 'x', ...unknown }),
      400,
      'INVALID_PERMISSIONS',
    );
    expectError(await as.put(url, { permissionIds: [known, known] }), 400, 'VALIDATION_FAILED');
    const uppercase = { permissionIds: [known, known.toUpperCase()] };
    expectError(await as.put(url, uppercase), 400, 'INVALID_PERMISSIONS');
    expect((await as.get(url)).body.data).toEqual([]);
  });

  it('lets one of two requests have a key, which other organizations can use too', async () => {
    const [a, b] = await Promise.all([api.createOrganization(), api.createOrganization()]);
    const body = { key: 'support', name: 'Support' };
    const responses = await Promise.all(
      [1, 2].map(() => api.as(a.owner).post(`${a.path}/roles`, body)),
    );
    expect(statusesOf(responses)).toEqual([201, 409]);
    expectError(
      responses.find(({ status }) => status === 409),
      409,
      'KEY_TAKEN',
    );
    expect((await api.as(b.owner).post(`${b.path}/roles`, body)).status).toBe(201);
    expectError(
      await api.as(a.owner).post(`${a.path}/roles`, { ...body, key: 'owner' }),
      409,
      'KEY_TAKEN',
    );
  });

  it('cannot be deleted while a member or pending invitation has them', async () => {
    const { path, owner, addMemberWith, createRole, ...rest } = await api.createOrganization();
    const as = api.as(owner);
    const { roleId } = await addMemberWith.call({ ...rest, createRole }, []);
    expectError(await as.delete(`${path}/roles/${roleId}`), 409, 'ROLE_IN_USE');

    const offered = await createRole();
    const invitation = await as.post(`${path}/invitations`, {
      email: `${randomUUID()}@example.com`,
      roleIds: [offered],
    });
    expectError(await as.delete(`${path}/roles/${offered}`), 409, 'ROLE_IN_USE');
    await as.post(`${path}/invitations/${invitation.body.id}/revoke`);
    expect((await as.delete(`${path}/roles/${offered}`)).status).toBe(204);
  });
});

describe('nobody can go beyond their own access', () => {
  it('when creating or changing roles', async () => {
    const organization = await api.createOrganization();
    const { path } = organization;
    const { user } = await organization.addMember('admin');
    const as = api.as(user);
    const more = idsOf(P.ORGANIZATIONS_DEACTIVATE);
    expectError(
      await as.post(`${path}/roles`, { key: 'x', name: 'x', permissionIds: more }),
      403,
      'FORBIDDEN',
    );
    const weaker = `${path}/roles/${await organization.createRole()}`;
    expect((await as.put(`${weaker}/permissions`, { permissionIds: more })).status).toBe(403);

    // Changing a role that holds more would take access from people above them.
    const stronger = `${path}/roles/${await organization.createRole([P.ORGANIZATIONS_DEACTIVATE])}`;
    for (const res of [
      await as.patch(stronger, { name: 'x' }),
      await as.put(`${stronger}/permissions`, { permissionIds: [] }),
      await as.delete(stronger),
    ]) {
      expectError(res, 403, 'FORBIDDEN');
    }
  });

  it('when changing the role they have themselves', async () => {
    const organization = await api.createOrganization();
    const { user, roleId } = await organization.addMemberWith([P.ROLES_READ, P.ROLES_UPDATE]);
    const url = `${organization.path}/roles/${roleId}/permissions`;
    const res = await api.as(user).put(url, {
      permissionIds: idsOf(P.ROLES_READ, P.ROLES_UPDATE, P.MEMBERS_UPDATE),
    });
    expect(res.status).toBe(403);
  });

  it('when giving roles to members, including themselves', async () => {
    const organization = await api.createOrganization();
    const { path, roleIds } = organization;
    const [self, viewer] = [
      await organization.addMember('security-admin'),
      await organization.addMember('viewer'),
    ];
    const as = api.as(self.user);
    for (const { membershipId } of [self, viewer]) {
      for (const role of ['owner', 'admin', 'developer']) {
        const res = await as.post(`${path}/members/${membershipId}/roles`, {
          roleId: roleIds[role],
        });
        expectError(res, 403, 'FORBIDDEN');
      }
    }
    // They cannot act on an owner either.
    const owner = `${path}/members/${organization.ownerMembershipId}/roles`;
    expect((await as.post(owner, { roleId: roleIds.viewer })).status).toBe(403);
    expect((await as.delete(`${owner}/${roleIds.owner}`)).status).toBe(403);
  });
});

describe('roles of a member', () => {
  it('can be listed, assigned and removed, with an audit trail', async () => {
    const organization = await api.createOrganization();
    const { id, path, owner, roleIds } = organization;
    const { user, membershipId } = await organization.addMember('viewer');
    const as = api.as(owner);
    const url = `${path}/members/${membershipId}/roles`;

    const assigned = await as.post(url, { roleId: roleIds.developer });
    expect(assigned.status).toBe(201);
    expect(roleResponse.parse(assigned.body).key).toBe('developer');
    const keys = async () => (await as.get(url)).body.data.map(({ key }) => key).sort();
    expect(await keys()).toEqual(['developer', 'viewer']);
    expectError(await as.post(url, { roleId: roleIds.developer }), 409, 'ROLE_ALREADY_ASSIGNED');

    expect((await as.delete(`${url}/${roleIds.viewer.toUpperCase()}`)).status).toBe(204);
    expect((await as.delete(`${url}/${roleIds.viewer}`)).status).toBe(404);
    expect(await keys()).toEqual(['developer']);
    expectError(await as.delete(`${url}/${roleIds.developer}`), 409, 'LAST_ROLE');

    for (const [eventType, role] of [
      ['membership.role_assigned', 'developer'],
      ['membership.role_removed', 'viewer'],
    ]) {
      const events = await api.auditEvents(id, eventType);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        actorUserId: owner.id,
        resourceType: 'membership',
        resourceId: membershipId,
        metadata: { userId: user.id, roleId: roleIds[role], role },
      });
    }
  });

  it('cannot come from another organization or application', async () => {
    const [own, other] = await Promise.all([api.createOrganization(), api.createOrganization()]);
    const { membershipId } = await own.addMember('viewer');
    const application = await api.create.application({ organizationId: own.id });
    const applicationRole = await api.create.applicationRole({
      organizationId: own.id,
      applicationId: application.id,
    });
    const url = `${own.path}/members/${membershipId}/roles`;
    for (const roleId of [other.roleIds.viewer, applicationRole.id, randomUUID()]) {
      expectError(await api.as(own.owner).post(url, { roleId }), 400, 'INVALID_ROLES');
    }
  });

  it('are limited in number', async () => {
    const organization = await api.createOrganization();
    const { membershipId } = await organization.addMember('viewer');
    const roles = await Promise.all(Array.from({ length: 20 }, () => organization.createRole()));
    await api.db.membershipRole.createMany({
      data: roles
        .slice(1)
        .map((roleId) => ({ organizationId: organization.id, membershipId, roleId })),
    });
    const url = `${organization.path}/members/${membershipId}/roles`;
    const res = await api.as(organization.owner).post(url, { roleId: roles[0] });
    expectError(res, 409, 'ROLE_LIMIT_REACHED');
  });

  it('take effect on the next request, with the same token', async () => {
    const organization = await api.createOrganization();
    const { path, owner, roleIds } = organization;
    const { user, membershipId } = await organization.addMember('viewer');
    const member = api.withToken(await api.tokenForUser(user));
    const url = `${path}/members/${membershipId}/roles`;
    const read = async () => (await member.get(`${path}/end-users`)).status;

    expect(await read()).toBe(403);
    await api.as(owner).post(url, { roleId: roleIds.admin });
    expect(await read()).toBe(200);
    await api.as(owner).delete(`${url}/${roleIds.admin}`);
    expect(await read()).toBe(403);

    // The same for a change to a role that they have.
    const roleId = await organization.createRole();
    await api.as(owner).post(url, { roleId });
    const permissions = `${path}/roles/${roleId}/permissions`;
    await api.as(owner).put(permissions, { permissionIds: idsOf(P.END_USERS_READ) });
    expect(await read()).toBe(200);
    await api.as(owner).put(permissions, { permissionIds: [] });
    expect(await read()).toBe(403);
  });

  it('give nothing while the membership is suspended', async () => {
    const organization = await api.createOrganization();
    const { user } = await organization.addMember('admin', { status: 'SUSPENDED' });
    expect((await api.as(user).get(`${organization.path}/roles`)).status).toBe(404);
  });
});

describe('the last active owner', () => {
  it('keeps the owner role, also when other owners cannot act', async () => {
    const organization = await api.createOrganization();
    const { id, path, owner, ownerMembershipId, roleIds } = organization;
    await organization.addMember('owner', { status: 'SUSPENDED' });
    await api.db.membershipRole.create({
      data: { organizationId: id, membershipId: ownerMembershipId, roleId: roleIds.viewer },
    });
    const url = `${path}/members/${ownerMembershipId}/roles`;
    expectError(await api.as(owner).delete(`${url}/${roleIds.owner}`), 409, 'LAST_OWNER');
    // Any other role can go.
    expect((await api.as(owner).delete(`${url}/${roleIds.viewer}`)).status).toBe(204);
  });

  it('remains when two owners step down at the same time', async () => {
    const organization = await api.createOrganization();
    const { id, path, roleIds } = organization;
    const second = await organization.addMember('owner');
    const owners = [
      { user: organization.owner, membershipId: organization.ownerMembershipId },
      second,
    ];
    await api.db.membershipRole.createMany({
      data: owners.map(({ membershipId }) => ({
        organizationId: id,
        membershipId,
        roleId: roleIds.viewer,
      })),
    });
    const responses = await Promise.all(
      owners.map(({ user, membershipId }) =>
        api.as(user).delete(`${path}/members/${membershipId}/roles/${roleIds.owner}`),
      ),
    );
    expect(statusesOf(responses)).toEqual([204, 409]);
    expect(await api.db.membershipRole.count({ where: { roleId: roleIds.owner } })).toBe(1);
  });
});

describe('refused changes', () => {
  it('are recorded for members, with the permission that was missing', async () => {
    const organization = await api.createOrganization();
    const { id, path } = organization;
    const { user } = await organization.addMember('admin');
    const as = api.as(user);
    await as.delete(path);
    await as.post(`${path}/members/${organization.ownerMembershipId}/roles`, {
      roleId: organization.roleIds.viewer,
    });
    const events = await api.auditEvents(id, 'authorization.denied');
    expect(events.map(({ metadata }) => metadata.reason).sort()).toEqual([
      'EXCEEDS_CALLER',
      'MISSING_PERMISSION',
    ]);
    for (const { metadata } of events) {
      expect(metadata.permission).toBe(P.ORGANIZATIONS_DEACTIVATE);
    }
    expect(events[0]).toMatchObject({ actorUserId: user.id, resourceId: id });
  });

  it('are not recorded for reads or for outsiders', async () => {
    const [organization, other] = await Promise.all([
      api.createOrganization(),
      api.createOrganization(),
    ]);
    const { user } = await organization.addMember('viewer');
    expect((await api.as(user).get(`${organization.path}/end-users`)).status).toBe(403);
    expect((await api.as(other.owner).delete(organization.path)).status).toBe(404);
    expect(await api.auditEvents(organization.id, 'authorization.denied')).toEqual([]);
  });
});
