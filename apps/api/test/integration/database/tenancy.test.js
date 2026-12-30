import { createDatabase } from '../../../src/infrastructure/database.js';
import { createFixtures } from '../support/fixtures.js';
import { getTestDatabaseUrl } from '../support/test-database.js';
import {
  expectCheckViolation,
  expectForeignKeyViolation,
  expectUniqueViolation,
} from '../support/violations.js';

const database = createDatabase({ url: getTestDatabaseUrl() });
const db = database.client;
const create = createFixtures(db);

afterAll(() => database.close());

describe('organizations', () => {
  it('stores an organization with defaults', async () => {
    expect(await create.organization()).toMatchObject({
      status: 'ACTIVE',
      metadata: {},
      deletedAt: null,
    });
  });

  it('requires a globally unique slug', async () => {
    const { slug } = await create.organization();
    await expectUniqueViolation(create.organization({ slug }), 'organizations_slug_key');
  });

  it.each(['Acme', 'acme corp', '-acme', 'acme-', 'acme--corp', ''])(
    'rejects %j as a slug',
    async (slug) => {
      await expectCheckViolation(create.organization({ slug }), 'organizations_slug_check');
    },
  );

  it('rejects metadata that is not an object', async () => {
    await expectCheckViolation(
      create.organization({ metadata: ['list'] }),
      'organizations_metadata_check',
    );
  });

  it('cannot be deleted while it owns anything', async () => {
    const { id } = await create.organization();
    await create.application({ organizationId: id });
    await expectForeignKeyViolation(
      db.organization.delete({ where: { id } }),
      'applications_organization_id_fkey',
    );
  });
});

describe('memberships', () => {
  it('lets a user belong to several organizations', async () => {
    const user = await create.user();
    const organizations = await Promise.all([create.organization(), create.organization()]);
    for (const { id } of organizations) {
      await create.membership({ userId: user.id, organizationId: id });
    }

    const found = await db.user.findUnique({
      where: { id: user.id },
      select: { memberships: { select: { organizationId: true } } },
    });
    expect(found.memberships.map((m) => m.organizationId).sort()).toEqual(
      organizations.map((o) => o.id).sort(),
    );
  });

  it('allows one membership per user and organization', async () => {
    const { user, organization } = await create.tenant();
    await expectUniqueViolation(
      create.membership({ userId: user.id, organizationId: organization.id }),
      'memberships_user_id_organization_id_key',
    );
  });

  it('requires an existing user and organization', async () => {
    const { user, organization } = await create.tenant();
    await expectForeignKeyViolation(
      create.membership({ userId: crypto.randomUUID(), organizationId: organization.id }),
      'memberships_user_id_fkey',
    );
    await expectForeignKeyViolation(
      create.membership({ userId: user.id, organizationId: crypto.randomUUID() }),
      'memberships_organization_id_fkey',
    );
  });

  it('allows only invitations to have no join date', async () => {
    const [user, organization] = await Promise.all([create.user(), create.organization()]);
    const data = { userId: user.id, organizationId: organization.id, joinedAt: null };
    await expectCheckViolation(
      create.membership({ ...data, status: 'ACTIVE' }),
      'memberships_joined_at_check',
    );
    await create.membership({ ...data, status: 'INVITED' });
  });
});

describe('applications', () => {
  it('belongs to its organization', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    const found = await db.application.findMany({ where: { organizationId: a.organization.id } });
    expect(found.map(({ id }) => id)).toEqual([a.application.id]);
    expect(b.application.organizationId).toBe(b.organization.id);
    expect(a.application.redirectUris).toEqual([]);
  });

  it('requires a client ID that is unique across all organizations', async () => {
    const [{ application }, other] = await Promise.all([create.tenant(), create.organization()]);
    await expectUniqueViolation(
      create.application({ organizationId: other.id, clientId: application.clientId }),
      'applications_client_id_key',
    );
  });

  it('requires an existing organization', async () => {
    await expectForeignKeyViolation(
      create.application({ organizationId: crypto.randomUUID() }),
      'applications_organization_id_fkey',
    );
  });

  it('refuses a client secret that is not a digest', async () => {
    const { id } = await create.organization();
    await expectCheckViolation(
      create.application({ organizationId: id, clientSecretHash: 'plaintext-secret' }),
      'applications_client_secret_hash_check',
    );
  });

  it.each(['SPA', 'NATIVE'])('refuses any secret for a %s application', async (applicationType) => {
    const { id } = await create.organization();
    await expectCheckViolation(
      create.application({
        organizationId: id,
        applicationType,
        clientSecretHash: 'a'.repeat(64),
      }),
      'applications_public_client_secret_check',
    );
  });
});

describe('roles and permissions', () => {
  it('scopes role keys to the organization', async () => {
    const [a, b] = await Promise.all([create.organization(), create.organization()]);
    await create.role({ organizationId: a.id, key: 'developer' });
    await create.role({ organizationId: b.id, key: 'developer' });
    await expectUniqueViolation(
      create.role({ organizationId: a.id, key: 'developer' }),
      'roles_organization_id_key_key',
    );
  });

  it('assigns several permissions to a role, each once', async () => {
    const { role } = await create.tenant();
    const permissions = await Promise.all([create.permission(), create.permission()]);
    await db.rolePermission.createMany({
      data: permissions.map(({ id }) => ({ roleId: role.id, permissionId: id })),
    });

    expect(await db.rolePermission.count({ where: { roleId: role.id } })).toBe(2);
    await expectUniqueViolation(
      db.rolePermission.create({ data: { roleId: role.id, permissionId: permissions[0].id } }),
      'role_permissions_pkey',
    );
  });

  it('keeps permission keys unique and in resource:action form', async () => {
    const { key } = await create.permission();
    await expectUniqueViolation(create.permission({ key }), 'permissions_key_key');
    await expectCheckViolation(create.permission({ key: 'users' }), 'permissions_key_check');
  });

  it('protects a permission that a role uses', async () => {
    const { role } = await create.tenant();
    const { id } = await create.permission();
    await db.rolePermission.create({ data: { roleId: role.id, permissionId: id } });
    await expectForeignKeyViolation(
      db.permission.delete({ where: { id } }),
      'role_permissions_permission_id_fkey',
    );
  });
});

describe('role assignment', () => {
  const assign = (data) => db.membershipRole.create({ data });

  it('gives a membership several roles, each once', async () => {
    const { organization, membership, role } = await create.tenant();
    const second = await create.role({ organizationId: organization.id, key: 'developer' });
    const data = { organizationId: organization.id, membershipId: membership.id };
    await assign({ ...data, roleId: role.id });
    await assign({ ...data, roleId: second.id });

    expect(await db.membershipRole.count({ where: { membershipId: membership.id } })).toBe(2);
    await expectUniqueViolation(assign({ ...data, roleId: role.id }), 'membership_roles_pkey');
  });

  it('rejects a role from another organization, whichever organization is claimed', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    const data = { membershipId: a.membership.id, roleId: b.role.id };

    await expectForeignKeyViolation(
      assign({ ...data, organizationId: a.organization.id }),
      'membership_roles_organization_id_role_id_fkey',
    );
    await expectForeignKeyViolation(
      assign({ ...data, organizationId: b.organization.id }),
      'membership_roles_organization_id_membership_id_fkey',
    );
  });

  it('stops an assigned role from moving to another organization', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    const other = await create.role({ organizationId: a.organization.id, key: 'developer' });
    await assign({
      organizationId: a.organization.id,
      membershipId: a.membership.id,
      roleId: other.id,
    });
    await expectForeignKeyViolation(
      db.role.update({ where: { id: other.id }, data: { organizationId: b.organization.id } }),
      'membership_roles_organization_id_role_id_fkey',
    );
  });

  it('protects an assigned role, and removes assignments with the membership', async () => {
    const { organization, membership, role } = await create.tenant();
    await assign({
      organizationId: organization.id,
      membershipId: membership.id,
      roleId: role.id,
    });
    await expectForeignKeyViolation(
      db.role.delete({ where: { id: role.id } }),
      'membership_roles_organization_id_role_id_fkey',
    );

    await db.membership.delete({ where: { id: membership.id } });
    expect(await db.membershipRole.count({ where: { roleId: role.id } })).toBe(0);
    await db.role.delete({ where: { id: role.id } });
  });
});
