import { randomUUID } from 'node:crypto';
import {
  applicationRolePageResponse,
  applicationRoleResponse,
} from '../../../src/modules/application-roles/application-role.schemas.js';
import { endUserAccessResponse } from '../../../src/modules/end-user-authentication/end-user-authentication.schemas.js';
import { permissionResponse } from '../../../src/modules/roles/role.schemas.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const expectError = (res, status, code) => {
  expect(res.body.error?.code).toBe(code);
  expect(res.status).toBe(status);
};

/** An organization with an application and an end user. `as` is its owner. */
async function createSetup() {
  const organization = await api.createOrganization();
  const organizationId = organization.id;
  const [application, endUser] = await Promise.all([
    api.create.application({ organizationId }),
    api.create.endUser({ organizationId }),
  ]);
  const context = { organizationId, applicationId: application.id };
  const path = `${organization.path}/applications/${application.id}`;
  return {
    organization,
    context,
    path,
    as: api.as(organization.owner),
    endUser,
    rolesPath: `${path}/end-users/${endUser.id}/roles`,
    signIn: async () =>
      api.withToken(await api.tokenForEndUser({ ...context, endUserId: endUser.id })),
  };
}

const roleWith = async ({ as, path }, keys, key = `role-${randomUUID()}`) => {
  const permissions = [];
  for (const name of keys) {
    permissions.push((await as.post(`${path}/permissions`, { key: name, name })).body);
  }
  const permissionIds = permissions.map(({ id }) => id);
  const { body: role } = await as.post(`${path}/roles`, { key, name: 'Role', permissionIds });
  return { role, permissions };
};

describe('permissions of an application', () => {
  it('can be defined, changed and deleted, with an audit trail', async () => {
    const { as, path, organization, context } = await createSetup();
    const created = await as.post(`${path}/permissions`, { key: 'orders:refund', name: 'Refund' });
    expect(created.status).toBe(201);
    const permission = permissionResponse.parse(created.body);
    expect(permission).toMatchObject({ resource: 'orders', action: 'refund', description: null });

    const url = `${path}/permissions/${permission.id}`;
    const updated = await as.patch(url, { name: 'Refund orders' });
    expect(updated.body).toEqual({ ...created.body, name: 'Refund orders' });
    expect((await as.get(`${path}/permissions`)).body).toEqual({
      data: [updated.body],
      nextCursor: null,
    });
    expect((await as.delete(url)).status).toBe(204);
    expect((await as.delete(url)).status).toBe(404);

    const events = await api.db.auditEvent.findMany({
      where: { organizationId: organization.id, resourceType: 'application_permission' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(events.map(({ eventType }) => eventType)).toEqual([
      'application_permission.created',
      'application_permission.updated',
      'application_permission.deleted',
    ]);
    for (const { metadata, resourceId } of events) {
      expect(metadata).toMatchObject({
        applicationId: context.applicationId,
        key: 'orders:refund',
      });
      expect(resourceId).toBe(permission.id);
    }
  });

  it('cannot be deleted while a role has them', async () => {
    const setup = await createSetup();
    const { permissions } = await roleWith(setup, ['orders:read']);
    const res = await setup.as.delete(`${setup.path}/permissions/${permissions[0].id}`);
    expectError(res, 409, 'PERMISSION_IN_USE');
  });

  it('have keys that are well formed and unique in the application', async () => {
    const { as, path, organization } = await createSetup();
    const url = `${path}/permissions`;
    const body = { key: 'orders:read', name: 'Read' };
    expectError(await as.post(url, { ...body, key: 'orders' }), 400, 'VALIDATION_FAILED');
    const responses = await Promise.all([as.post(url, body), as.post(url, body)]);
    expect(statusesOf(responses)).toEqual([201, 409]);
    const other = await api.create.application({ organizationId: organization.id });
    const elsewhere = `${organization.path}/applications/${other.id}/permissions`;
    expect((await as.post(elsewhere, body)).status).toBe(201);
  });

  it('are limited in number', async () => {
    const { as, path, context } = await createSetup();
    await api.db.applicationPermission.createMany({
      data: Array.from({ length: 200 }, (_, i) => ({ ...context, key: `orders:a${i}`, name: 'x' })),
    });
    const res = await as.post(`${path}/permissions`, { key: 'orders:read', name: 'Read' });
    expectError(res, 409, 'PERMISSION_LIMIT_REACHED');
  });
});

describe('roles of an application', () => {
  it('can be created, changed and deleted, with an audit trail', async () => {
    const setup = await createSetup();
    const { as, path, organization, context, endUser, rolesPath } = setup;
    const { role, permissions } = await roleWith(setup, ['orders:read', 'orders:refund'], 'editor');
    applicationRoleResponse.parse(role);
    expect(role.permissions).toEqual(['orders:read', 'orders:refund']);
    const url = `${path}/roles/${role.id}`;
    expect((await as.get(url)).body).toEqual(role);
    expect((await as.patch(url, { name: 'Editor' })).body).toMatchObject({ name: 'Editor' });
    const replaced = await as.put(`${url}/permissions`, { permissionIds: [permissions[0].id] });
    expect(replaced.body.data).toEqual([permissions[0]]);
    await as.post(rolesPath, { roleId: role.id });
    applicationRolePageResponse.parse((await as.get(`${path}/roles`)).body);

    expect((await as.delete(url)).status).toBe(204);
    expect((await as.get(url)).status).toBe(404);
    expect(await api.db.endUserRoleAssignment.count({ where: { endUserId: endUser.id } })).toBe(0);

    const events = await api.db.auditEvent.findMany({
      where: { organizationId: organization.id, resourceType: 'application_role' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const { applicationId } = context;
    expect(
      events.map(({ eventType, metadata: { requestId, ...metadata } }) => {
        expect(requestId).toEqual(expect.any(String));
        return [eventType, metadata];
      }),
    ).toEqual([
      [
        'application_role.created',
        {
          applicationId,
          key: 'editor',
          name: 'Role',
          permissions: ['orders:read', 'orders:refund'],
        },
      ],
      [
        'application_role.updated',
        { applicationId, key: 'editor', values: { name: { before: 'Role', after: 'Editor' } } },
      ],
      [
        'application_role.permissions_changed',
        { applicationId, key: 'editor', added: [], removed: ['orders:refund'] },
      ],
      [
        'application_role.deleted',
        {
          applicationId,
          key: 'editor',
          name: 'Editor',
          permissions: ['orders:read'],
          removedAssignments: 1,
        },
      ],
    ]);
  });

  it('are created without any that nobody asked for', async () => {
    const { as, path } = await createSetup();
    expect((await as.get(`${path}/roles`)).body.data).toEqual([]);
  });

  it('take only permissions of the same application', async () => {
    const setup = await createSetup();
    const { as, path, organization } = setup;
    const other = await api.create.application({ organizationId: organization.id });
    const foreign = await api.create.applicationPermission({
      organizationId: organization.id,
      applicationId: other.id,
    });
    const { id: ofMembers } = await api.db.permission.findFirst();
    const { role } = await roleWith(setup, []);
    for (const id of [foreign.id, ofMembers, randomUUID()]) {
      const permissionIds = [id];
      const create = { key: 'x', name: 'x', permissionIds };
      expectError(await as.post(`${path}/roles`, create), 400, 'INVALID_PERMISSIONS');
      const res = await as.put(`${path}/roles/${role.id}/permissions`, { permissionIds });
      expectError(res, 400, 'INVALID_PERMISSIONS');
    }
  });

  it('are not found through another application of the same organization', async () => {
    const setup = await createSetup();
    const { as, organization, endUser } = setup;
    const { role, permissions } = await roleWith(setup, ['orders:read']);
    await as.post(setup.rolesPath, { roleId: role.id });
    const other = await api.create.application({ organizationId: organization.id });
    const path = `${organization.path}/applications/${other.id}`;
    const responses = [
      await as.get(`${path}/roles/${role.id}`),
      await as.patch(`${path}/roles/${role.id}`, { name: 'x' }),
      await as.put(`${path}/roles/${role.id}/permissions`, { permissionIds: [] }),
      await as.delete(`${path}/roles/${role.id}`),
      await as.patch(`${path}/permissions/${permissions[0].id}`, { name: 'x' }),
      await as.delete(`${path}/permissions/${permissions[0].id}`),
      await as.delete(`${path}/end-users/${endUser.id}/roles/${role.id}`),
    ];
    expect(responses.map(({ status }) => status)).toEqual(responses.map(() => 404));
    expect((await as.get(`${path}/end-users/${endUser.id}/roles`)).body.data).toEqual([]);
    const assigned = await as.post(`${path}/end-users/${endUser.id}/roles`, { roleId: role.id });
    expectError(assigned, 400, 'INVALID_ROLES');
  });
});

describe('roles of an end user', () => {
  it('can be assigned and removed without a membership, with an audit trail', async () => {
    const setup = await createSetup();
    const { as, rolesPath, organization, context, endUser } = setup;
    const { role } = await roleWith(setup, ['orders:read'], 'editor');
    const responses = await Promise.all([1, 2].map(() => as.post(rolesPath, { roleId: role.id })));
    expect(statusesOf(responses)).toEqual([201, 409]);
    expectError(await as.post(rolesPath, { roleId: role.id }), 409, 'ROLE_ALREADY_ASSIGNED');
    expect((await as.get(rolesPath)).body).toEqual({ data: [role], nextCursor: null });
    expect((await as.delete(`${rolesPath}/${role.id.toUpperCase()}`)).status).toBe(204);
    expect((await as.delete(`${rolesPath}/${role.id}`)).status).toBe(404);

    for (const eventType of ['end_user.role_assigned', 'end_user.role_removed']) {
      const events = await api.auditEvents(organization.id, eventType);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        actorUserId: organization.owner.id,
        resourceId: endUser.id,
        metadata: { applicationId: context.applicationId, roleId: role.id, role: 'editor' },
      });
    }
  });

  it('cannot be a role of members, or of another organization', async () => {
    const [setup, other] = await Promise.all([createSetup(), createSetup()]);
    const { role } = await roleWith(other, []);
    for (const roleId of [setup.organization.roleIds.owner, role.id, randomUUID()]) {
      expectError(await setup.as.post(setup.rolesPath, { roleId }), 400, 'INVALID_ROLES');
    }
  });

  it('cannot be given to members or to deleted end users', async () => {
    const setup = await createSetup();
    const { as, path, organization } = setup;
    const { role } = await roleWith(setup, []);
    const deleted = await api.create.endUser({
      organizationId: organization.id,
      deletedAt: new Date(),
    });
    for (const id of [organization.owner.id, organization.ownerMembershipId, deleted.id]) {
      const res = await as.post(`${path}/end-users/${id}/roles`, { roleId: role.id });
      expect(res.status).toBe(404);
    }
  });

  it('are limited in number', async () => {
    const { as, rolesPath, context, endUser } = await createSetup();
    const roles = await Promise.all(
      Array.from({ length: 21 }, () => api.create.applicationRole(context)),
    );
    await api.db.endUserRoleAssignment.createMany({
      data: roles.slice(1).map(({ id }) => ({ ...context, endUserId: endUser.id, roleId: id })),
    });
    expectError(await as.post(rolesPath, { roleId: roles[0].id }), 409, 'ROLE_LIMIT_REACHED');
  });

  it('are removed when the end user is deleted', async () => {
    const setup = await createSetup();
    const { as, rolesPath, organization, endUser } = setup;
    const { role } = await roleWith(setup, []);
    await as.post(rolesPath, { roleId: role.id });
    await as.delete(`${organization.path}/end-users/${endUser.id}`);
    expect(await api.db.endUserRoleAssignment.count({ where: { endUserId: endUser.id } })).toBe(0);
    const [event] = await api.auditEvents(organization.id, 'end_user.deactivated');
    expect(event.metadata.removedRoles).toBe(1);
  });

  it('never outlive a role that is deleted at the same time', async () => {
    const setup = await createSetup();
    const { as, path, rolesPath, endUser } = setup;
    const { role } = await roleWith(setup, []);
    const [assigned, removed] = await Promise.all([
      as.post(rolesPath, { roleId: role.id }),
      as.delete(`${path}/roles/${role.id}`),
    ]);
    expect(removed.status).toBe(204);
    expect([201, 400]).toContain(assigned.status);
    expect(await api.db.endUserRoleAssignment.count({ where: { endUserId: endUser.id } })).toBe(0);
  });
});

describe('GET .../auth/permissions', () => {
  it('tells an end user what they may do now, with the same token', async () => {
    const setup = await createSetup();
    const { as, path, rolesPath } = setup;
    const endUser = await setup.signIn();
    const read = async () => {
      const res = await endUser.get(`${path}/auth/permissions`);
      expect(res.status).toBe(200);
      return endUserAccessResponse.parse(res.body);
    };
    expect(await read()).toEqual({ roles: [], permissions: [] });

    const first = await roleWith(setup, ['orders:refund', 'orders:read'], 'first');
    const { body: second } = await as.post(`${path}/roles`, {
      key: 'second',
      name: 'Second',
      permissionIds: [first.permissions[1].id],
    });
    await as.post(rolesPath, { roleId: first.role.id });
    await as.post(rolesPath, { roleId: second.id });
    const access = await read();
    expect(access.permissions).toEqual(['orders:read', 'orders:refund']);
    expect(access.roles.map(({ key }) => key).sort()).toEqual(['first', 'second']);

    await as.delete(`${rolesPath}/${first.role.id}`);
    expect((await read()).permissions).toEqual(['orders:read']);
    await as.delete(`${path}/roles/${second.id}`);
    expect(await read()).toEqual({ roles: [], permissions: [] });
  });

  it('shows only the application of the token', async () => {
    const setup = await createSetup();
    const { as, organization, endUser } = setup;
    const other = await api.create.application({ organizationId: organization.id });
    const path = `${organization.path}/applications/${other.id}`;
    const { role } = await roleWith({ as, path }, ['orders:read']);
    await as.post(`${path}/end-users/${endUser.id}/roles`, { roleId: role.id });

    const signedIn = await setup.signIn();
    expect((await signedIn.get(`${setup.path}/auth/permissions`)).body.permissions).toEqual([]);
    expect((await signedIn.get(`${path}/auth/permissions`)).status).toBe(401);
  });

  it('refuses members, and end users who can no longer sign in', async () => {
    const setup = await createSetup();
    const url = `${setup.path}/auth/permissions`;
    expect((await setup.as.get(url)).status).toBe(401);
    const signedIn = await setup.signIn();
    await api.db.endUser.update({
      where: { id: setup.endUser.id },
      data: { status: 'SUSPENDED' },
    });
    expect((await signedIn.get(url)).status).toBe(401);
  });

  it('gives an end user no way to change roles, whatever they hold', async () => {
    const setup = await createSetup();
    // An application may use the same words as IdentityHub. They mean nothing here.
    const { role } = await roleWith(setup, ['end-users:manage-roles', 'application-roles:create']);
    await setup.as.post(setup.rolesPath, { roleId: role.id });
    const signedIn = await setup.signIn();
    const responses = [
      await signedIn.post(setup.rolesPath, { roleId: role.id }),
      await signedIn.post(`${setup.path}/roles`, { key: 'x', name: 'x' }),
      await signedIn.put(`${setup.path}/roles/${role.id}/permissions`, { permissionIds: [] }),
      await signedIn.post(`${setup.path}/auth/permissions`, {}),
    ];
    expect(responses.map(({ status }) => status)).toEqual([401, 401, 401, 401]);
  });
});
