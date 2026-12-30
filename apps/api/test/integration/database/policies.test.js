import { createDatabase } from '../../../src/infrastructure/database.js';
import { createFixtures } from '../support/fixtures.js';
import { getTestDatabaseUrl } from '../support/test-database.js';
import {
  expectAppendOnlyViolation,
  expectCheckViolation,
  expectForeignKeyViolation,
  expectUniqueViolation,
  truncate,
} from '../support/violations.js';

const database = createDatabase({ url: getTestDatabaseUrl() });
const db = database.client;
const create = createFixtures(db);
afterAll(() => database.close());

async function createSetup() {
  const tenant = await create.tenant();
  const context = { organizationId: tenant.organization.id, userId: tenant.user.id };
  return { ...tenant, context, policy: await create.policy(context) };
}

it('ties a policy to an application exactly when it is for end users', async () => {
  const { context, application } = await createSetup();
  const constraint = 'authorization_policies_domain_check';
  await expectCheckViolation(create.policy({ ...context, domain: 'DATA_PLANE' }), constraint);
  await expectCheckViolation(
    create.policy({ ...context, applicationId: application.id }),
    constraint,
  );
  await create.policy({ ...context, domain: 'DATA_PLANE', applicationId: application.id });
});

it('rejects an application of another organization', async () => {
  const [a, b] = await Promise.all([createSetup(), createSetup()]);
  await expectForeignKeyViolation(
    create.policy({ ...a.context, domain: 'DATA_PLANE', applicationId: b.application.id }),
    'authorization_policies_organization_id_application_id_fkey',
  );
});

it('rejects a version of another policy or organization', async () => {
  const [a, b] = await Promise.all([createSetup(), createSetup()]);
  const sibling = await create.policy(a.context);
  for (const { activeVersionId } of [sibling, b.policy]) {
    await expectForeignKeyViolation(
      db.authorizationPolicy.update({ where: { id: a.policy.id }, data: { activeVersionId } }),
      'authorization_policies_id_active_version_id_fkey',
    );
  }
  await expectForeignKeyViolation(
    db.authorizationPolicyVersion.create({
      data: {
        organizationId: b.organization.id,
        policyId: a.policy.id,
        version: 2,
        effect: 'ALLOW',
        activatedByUserId: a.user.id,
      },
    }),
    'authorization_policy_versions_organization_id_policy_id_fkey',
  );
});

it('has an active version exactly while active, and never when deleted', async () => {
  const { policy } = await createSetup();
  const update = (data) => db.authorizationPolicy.update({ where: { id: policy.id }, data });
  const constraint = 'authorization_policies_active_version_check';
  await expectCheckViolation(update({ activeVersionId: null }), constraint);
  await expectCheckViolation(update({ status: 'DISABLED' }), constraint);
  await expectCheckViolation(
    update({ deletedAt: new Date() }),
    'authorization_policies_deleted_check',
  );
});

it('never changes or deletes a version', async () => {
  const { policy } = await createSetup();
  const where = { id: policy.activeVersionId };
  await expectAppendOnlyViolation(
    db.authorizationPolicyVersion.update({ where, data: { effect: 'DENY' } }),
  );
  await expectAppendOnlyViolation(db.authorizationPolicyVersion.delete({ where }));
  await expectAppendOnlyViolation(truncate(db, 'authorization_policy_versions'));
});

it('keeps version numbers and keys unique', async () => {
  const { context, policy } = await createSetup();
  await expectUniqueViolation(
    db.authorizationPolicyVersion.create({
      data: {
        organizationId: context.organizationId,
        policyId: policy.id,
        version: 1,
        effect: 'DENY',
        activatedByUserId: context.userId,
      },
    }),
    'authorization_policy_versions_policy_id_version_key',
  );
  const key = 'same';
  const first = await create.policy({ ...context, key, status: 'DISABLED' });
  await expectUniqueViolation(
    create.policy({ ...context, key }),
    'authorization_policies_organization_id_key_key',
  );
  await db.authorizationPolicy.update({ where: { id: first.id }, data: { deletedAt: new Date() } });
  await create.policy({ ...context, key });
});

it('stores only objects as conditions, and well-formed names', async () => {
  const { context } = await createSetup();
  for (const [data, rule] of [
    [{ condition: ['x'] }, 'condition'],
    [{ key: 'Not Valid' }, 'key'],
    [{ action: 'update' }, 'action'],
  ]) {
    await expectCheckViolation(
      create.policy({ ...context, ...data }),
      `authorization_policies_${rule}_check`,
    );
  }
});
