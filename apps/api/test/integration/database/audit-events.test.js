import { createDatabase } from '../../../src/infrastructure/database.js';
import { createFixtures } from '../support/fixtures.js';
import { getTestDatabaseUrl } from '../support/test-database.js';
import {
  expectAppendOnlyViolation,
  expectForeignKeyViolation,
  truncate,
} from '../support/violations.js';

const database = createDatabase({ url: getTestDatabaseUrl() });
const db = database.client;
const create = createFixtures(db);

afterAll(() => database.close());

const record = ({ actorUserId, ...data } = {}) =>
  db.auditEvent.create({
    data: {
      eventType: 'role.assigned',
      category: 'AUTHORIZATION',
      outcome: 'SUCCESS',
      severity: 'INFO',
      ...(actorUserId
        ? { actorType: 'USER', actorId: actorUserId, actorUserId }
        : { actorType: 'SYSTEM' }),
      ...data,
    },
  });

it('records an organization event with its actor and context', async () => {
  const { user, organization, role } = await create.tenant();
  const event = await record({
    organizationId: organization.id,
    actorUserId: user.id,
    resourceType: 'role',
    resourceId: role.id,
    ipAddress: '203.0.113.7',
    metadata: { roleKey: 'viewer' },
  });
  expect(event).toMatchObject({
    organizationId: organization.id,
    actorUserId: user.id,
    metadata: { roleKey: 'viewer' },
    createdAt: expect.any(Date),
  });
});

it('records platform events without an organization or actor', async () => {
  expect(await record({ eventType: 'platform.started' })).toMatchObject({
    organizationId: null,
    actorUserId: null,
  });
});

it('cannot be changed or deleted', async () => {
  const { id } = await record();
  await expectAppendOnlyViolation(
    db.auditEvent.update({ where: { id }, data: { eventType: 'changed' } }),
  );
  await expectAppendOnlyViolation(db.auditEvent.delete({ where: { id } }));
  await expectAppendOnlyViolation(truncate(db, 'audit_events'));
  expect(await db.auditEvent.findUnique({ where: { id } })).toMatchObject({
    eventType: 'role.assigned',
  });
});

it('prevents deleting the organization or user it refers to', async () => {
  const [user, organization] = await Promise.all([create.user(), create.organization()]);
  await record({ organizationId: organization.id, actorUserId: user.id });

  await expectForeignKeyViolation(
    db.organization.delete({ where: { id: organization.id } }),
    'audit_events_organization_id_fkey',
  );
  await expectForeignKeyViolation(
    db.user.delete({ where: { id: user.id } }),
    'audit_events_actor_user_id_fkey',
  );
});
