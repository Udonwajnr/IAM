import { randomUUID } from 'node:crypto';
import { createDatabase } from '../../../src/infrastructure/database.js';
import { createFixtures } from '../support/fixtures.js';
import { getTestDatabaseUrl } from '../support/test-database.js';
import {
  expectCheckViolation,
  expectForeignKeyViolation,
  expectUniqueViolation,
} from '../support/violations.js';

let database;
let db;
let create;
beforeAll(() => {
  database = createDatabase({ url: getTestDatabaseUrl() });
  db = database.client;
  create = createFixtures(db);
});
afterAll(() => database.close());

const createEvent = (overrides) =>
  db.auditEvent.create({
    data: {
      eventType: 'end_user.login_failed',
      category: 'AUTHENTICATION',
      outcome: 'FAILURE',
      severity: 'WARNING',
      actorType: 'ANONYMOUS',
      ...overrides,
    },
  });

async function createContext() {
  const { id: organizationId } = await create.organization();
  const { id: lastEventId } = await createEvent({ organizationId });
  return { organizationId, lastEventId, subjectId: randomUUID() };
}

describe('alerts', () => {
  it('are unique while unresolved, also without an organization', async () => {
    const context = await createContext();
    const { id: userId } = await create.user();
    const now = new Date();
    const first = await create.securityAlert(context);
    await expectUniqueViolation(create.securityAlert(context), 'security_alerts_unresolved_idx');
    await create.securityAlert({ ...context, rule: 'refresh-token-reuse' });
    await db.securityAlert.update({
      where: { id: first.id },
      data: { status: 'RESOLVED', resolvedAt: now, resolvedByUserId: userId },
    });
    await create.securityAlert(context);

    const platform = { ...context, organizationId: null };
    await create.securityAlert(platform);
    await expectUniqueViolation(create.securityAlert(platform), 'security_alerts_unresolved_idx');
  });

  it.each([
    ['resolved by nobody', { status: 'RESOLVED', resolvedAt: new Date() }],
    ['resolved without a time', { status: 'RESOLVED' }],
    ['acknowledged by nobody', { status: 'ACKNOWLEDGED' }],
    ['open but resolved', { resolvedAt: new Date() }],
  ])('cannot be %s', async (_case, fields) => {
    await expectCheckViolation(
      create.securityAlert({ ...(await createContext()), ...fields }),
      'security_alerts_status_check',
    );
  });

  it('count something, in order', async () => {
    const context = await createContext();
    await expectCheckViolation(
      create.securityAlert({ ...context, eventCount: 0 }),
      'security_alerts_event_count_check',
    );
    await expectCheckViolation(
      create.securityAlert({ ...context, lastEventAt: new Date(0) }),
      'security_alerts_event_times_check',
    );
  });

  it('refer to an event that exists, and keep their organization', async () => {
    const context = await createContext();
    await expectForeignKeyViolation(
      create.securityAlert({ ...context, lastEventId: randomUUID() }),
      'security_alerts_last_event_id_fkey',
    );
    await create.securityAlert(context);
    await expect(
      db.organization.delete({ where: { id: context.organizationId } }),
    ).rejects.toThrow();
  });
});

describe('the actor of an event', () => {
  it.each([
    ['a user without an account', () => ({ actorType: 'USER', actorId: randomUUID() })],
    ['nobody with an ID', () => ({ actorId: randomUUID() })],
    ['the system with an ID', () => ({ actorType: 'SYSTEM', actorId: randomUUID() })],
    ['an end user without an ID', () => ({ actorType: 'END_USER' })],
    [
      'an end user outside any organization',
      () => ({ actorType: 'END_USER', actorId: randomUUID(), organizationId: null }),
    ],
    [
      'a client outside any organization',
      () => ({ actorType: 'API_CLIENT', actorId: randomUUID(), organizationId: null }),
    ],
  ])('cannot be %s', async (_case, fields) => {
    const { organizationId } = await createContext();
    await expectCheckViolation(
      createEvent({ organizationId, ...fields() }),
      'audit_events_actor_check',
    );
  });

  it('cannot be a user and also an end user', async () => {
    const { organizationId } = await createContext();
    const { id } = await create.user();
    const actor = { organizationId, actorType: 'END_USER', actorId: id, actorUserId: id };
    await expectCheckViolation(createEvent(actor), 'audit_events_actor_check');
  });
});
