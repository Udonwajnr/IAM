import { createDatabase } from '../../../src/infrastructure/database.js';
import { PERMISSIONS } from '../../../src/modules/authorization/permissions.js';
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

const contextOf = ({ organization, application }) => ({
  organizationId: organization.id,
  applicationId: application.id,
});

/** A tenant whose application has a role and a permission. */
async function createSetup() {
  const tenant = await create.tenant();
  const context = contextOf(tenant);
  const [applicationRole, permission] = await Promise.all([
    create.applicationRole(context),
    create.applicationPermission(context),
  ]);
  return { ...tenant, context, applicationRole, permission };
}

const assign = (data) => db.endUserRoleAssignment.create({ data });
const grant = (data) => db.applicationRolePermission.create({ data });

it('has exactly the permissions of members that the code knows', async () => {
  const catalog = await db.permission.findMany({
    // Other tests add permissions of their own.
    where: { NOT: { key: { startsWith: 'users:read-' } } },
  });
  expect(catalog.map(({ key }) => key).sort()).toEqual(Object.values(PERMISSIONS).sort());
});

describe('definitions', () => {
  it.each([
    ['applicationRole', 'editor', 'application_roles_application_id_key_key'],
    ['applicationPermission', 'orders:read', 'application_permissions_application_id_key_key'],
  ])('scopes the key of an %s to its application', async (fixture, key, constraint) => {
    const tenant = await create.tenant();
    const { organizationId, applicationId } = contextOf(tenant);
    const other = await create.application({ organizationId });
    await create[fixture]({ organizationId, applicationId, key });
    await create[fixture]({ organizationId, applicationId: other.id, key });
    await expectUniqueViolation(
      create[fixture]({ organizationId, applicationId, key }),
      constraint,
    );
  });

  it('checks the format of keys', async () => {
    const context = contextOf(await create.tenant());
    await expectCheckViolation(
      create.applicationRole({ ...context, key: 'Editor' }),
      'application_roles_key_check',
    );
    await expectCheckViolation(
      create.applicationPermission({ ...context, key: 'orders' }),
      'application_permissions_key_check',
    );
  });

  it('rejects an application of another organization', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    const mixed = { organizationId: a.organization.id, applicationId: b.application.id };
    await expectForeignKeyViolation(
      create.applicationRole(mixed),
      'application_roles_organization_id_application_id_fkey',
    );
    await expectForeignKeyViolation(
      create.applicationPermission(mixed),
      'application_permissions_organization_id_application_id_fkey',
    );
  });
});

describe('permissions of a role', () => {
  it('must be of the same application, even within one organization', async () => {
    const { context, applicationRole, permission } = await createSetup();
    const { id: otherId } = await create.application({ organizationId: context.organizationId });
    const other = { ...context, applicationId: otherId };
    const foreign = await create.applicationPermission(other);
    const ids = { roleId: applicationRole.id, permissionId: foreign.id };

    await expectForeignKeyViolation(
      grant({ ...context, ...ids }),
      'application_role_permissions_permission_fkey',
    );
    await expectForeignKeyViolation(
      grant({ ...other, ...ids }),
      'application_role_permissions_role_fkey',
    );
    await grant({ ...context, roleId: applicationRole.id, permissionId: permission.id });
  });

  it('are listed once, and protected while in use', async () => {
    const { context, applicationRole, permission } = await createSetup();
    const data = { ...context, roleId: applicationRole.id, permissionId: permission.id };
    await grant(data);
    await expectUniqueViolation(grant(data), 'application_role_permissions_pkey');
    await expectForeignKeyViolation(
      db.applicationPermission.delete({ where: { id: permission.id } }),
      'application_role_permissions_permission_fkey',
    );
  });
});

describe('assignments', () => {
  it('are made once for each role', async () => {
    const { context, applicationRole, endUser } = await createSetup();
    const data = { ...context, endUserId: endUser.id, roleId: applicationRole.id };
    await assign(data);
    await expectUniqueViolation(assign(data), 'end_user_role_assignments_pkey');
  });

  it('reject roles and end users of other tenants and applications', async () => {
    const [a, b] = await Promise.all([createSetup(), createSetup()]);
    const other = await create.application({ organizationId: a.organization.id });
    const own = { endUserId: a.endUser.id, roleId: a.applicationRole.id };
    const roleKey = 'end_user_role_assignments_role_fkey';
    const endUserKey = 'end_user_role_assignments_organization_id_end_user_id_fkey';

    await expectForeignKeyViolation(
      assign({ ...a.context, ...own, roleId: b.applicationRole.id }),
      roleKey,
    );
    await expectForeignKeyViolation(
      assign({ ...a.context, ...own, applicationId: other.id }),
      roleKey,
    );
    await expectForeignKeyViolation(
      assign({ ...a.context, ...own, endUserId: b.endUser.id }),
      endUserKey,
    );
  });

  it('keep the two kinds of role and account apart', async () => {
    const { context, applicationRole, role, endUser, user, membership } = await createSetup();
    const organizationId = context.organizationId;
    // The role of a member for an end user, and a member as an end user.
    await expectForeignKeyViolation(
      assign({ ...context, endUserId: endUser.id, roleId: role.id }),
      'end_user_role_assignments_role_fkey',
    );
    await expectForeignKeyViolation(
      assign({ ...context, endUserId: user.id, roleId: applicationRole.id }),
      'end_user_role_assignments_organization_id_end_user_id_fkey',
    );
    // The role of an end user for a member, and an end user as a member.
    await expectForeignKeyViolation(
      db.membershipRole.create({
        data: { organizationId, membershipId: membership.id, roleId: applicationRole.id },
      }),
      'membership_roles_organization_id_role_id_fkey',
    );
    await expectForeignKeyViolation(
      db.membershipRole.create({
        data: { organizationId, membershipId: endUser.id, roleId: role.id },
      }),
      'membership_roles_organization_id_membership_id_fkey',
    );
  });
});
