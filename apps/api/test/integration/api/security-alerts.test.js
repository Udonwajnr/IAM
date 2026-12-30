import { randomUUID } from 'node:crypto';
import { createAlertDetection } from '../../../src/modules/monitoring/alert-detection.js';
import { alertResponse } from '../../../src/modules/monitoring/alert.schemas.js';
import { createSessionDomains } from '../support/session-domains.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
let detect;
const onRaised = [];
beforeAll(async () => {
  api = await createTestApi();
  detect = createAlertDetection({ store: api.store, onRaised: (alert) => onRaised.push(alert) });
});
afterAll(() => api.close());

/** Another test file may be looking for alerts at this moment. */
async function runDetection() {
  await detect();
  await detect();
}

const fail = (organizationId, count, fields) =>
  api.db.auditEvent.createMany({
    data: Array.from({ length: count }, () => ({
      organizationId,
      actorType: 'ANONYMOUS',
      eventType: 'end_user.login_failed',
      category: 'AUTHENTICATION',
      outcome: 'FAILURE',
      severity: 'WARNING',
      resourceType: 'end_user',
      ...fields,
    })),
  });

const alertsOf = (organizationId) =>
  api.db.securityAlert.findMany({ where: { organizationId }, orderBy: { id: 'asc' } });

it('raises one alert at the threshold, not before, and adds to it', async () => {
  const { id: organizationId } = await api.createOrganization();
  const resourceId = randomUUID();
  await fail(organizationId, 9, { resourceId });
  await runDetection();
  expect(await alertsOf(organizationId)).toEqual([]);

  await fail(organizationId, 1, { resourceId });
  await runDetection();
  const [alert, ...rest] = await alertsOf(organizationId);
  expect(rest).toEqual([]);
  expect(alert).toMatchObject({
    rule: 'account-sign-in-failures',
    status: 'OPEN',
    severity: 'WARNING',
    subjectType: 'end_user',
    subjectId: resourceId,
    eventCount: 10,
  });
  expect(onRaised.filter(({ id }) => id === alert.id)).toHaveLength(1);

  await fail(organizationId, 2, { resourceId });
  await runDetection();
  expect(await alertsOf(organizationId)).toMatchObject([{ id: alert.id, eventCount: 12 }]);

  const events = await api.auditEvents(organizationId, 'security_alert.raised');
  expect(events).toMatchObject([
    { actorType: 'SYSTEM', resourceId: alert.id, category: 'SECURITY', severity: 'WARNING' },
  ]);
});

it('counts neither old events nor those of other organizations or accounts', async () => {
  const [one, two] = await Promise.all([api.createOrganization(), api.createOrganization()]);
  const resourceId = randomUUID();
  await fail(one.id, 9, { resourceId });
  await fail(one.id, 5, { resourceId, createdAt: new Date(Date.now() - 16 * 60_000) });
  await fail(one.id, 5, { resourceId: randomUUID() });
  await fail(two.id, 9, { resourceId });
  await runDetection();
  expect(await alertsOf(one.id)).toEqual([]);
  expect(await alertsOf(two.id)).toEqual([]);
});

it('raises a new alert only for what happens after the last one was resolved', async () => {
  const organization = await api.createOrganization();
  const client = api.as(organization.owner);
  const resourceId = randomUUID();
  await fail(organization.id, 10, { resourceId });
  await runDetection();
  const [{ id }] = await alertsOf(organization.id);
  const path = `${organization.path}/security-alerts/${id}`;

  const acknowledged = await client.post(`${path}/acknowledge`);
  expect(acknowledged.status).toBe(200);
  expect(alertResponse.safeParse(acknowledged.body).error).toBeUndefined();
  expect(acknowledged.body).toMatchObject({
    status: 'ACKNOWLEDGED',
    acknowledgedBy: { id: organization.owner.id },
  });
  expect((await client.post(`${path}/acknowledge`)).status).toBe(409);
  expect(statusesOf(await Promise.all([1, 2].map(() => client.post(`${path}/resolve`))))).toEqual([
    200, 409,
  ]);
  expect((await client.post(`${path}/acknowledge`)).status).toBe(409);

  await fail(organization.id, 9, { resourceId });
  await runDetection();
  expect(await alertsOf(organization.id)).toHaveLength(1);
  await fail(organization.id, 1, { resourceId });
  await runDetection();
  expect(await alertsOf(organization.id)).toMatchObject([
    { status: 'RESOLVED' },
    { status: 'OPEN', eventCount: 10 },
  ]);
  const { body } = await client.get(`${organization.path}/security-alerts?status=OPEN`);
  expect(body.data).toHaveLength(1);
  const eventTypes = (await api.auditEvents(organization.id)).map(({ eventType }) => eventType);
  expect(eventTypes).toEqual(
    expect.arrayContaining(['security_alert.acknowledged', 'security_alert.resolved']),
  );
});

it('works when several processes look at the same time', async () => {
  const { id: organizationId } = await api.createOrganization();
  await fail(organizationId, 10, { resourceId: randomUUID() });
  await Promise.all([1, 2, 3, 4].map(() => detect()));
  await detect();
  expect(await alertsOf(organizationId)).toHaveLength(1);
  expect(await api.auditEvents(organizationId, 'security_alert.raised')).toHaveLength(1);
});

it('notices real reuse of a refresh token', async () => {
  const account = await createSessionDomains(() => api).endUser.createAccount();
  const { refreshToken, sessionId } = await account.signIn();
  await account.refresh(refreshToken);
  expect((await account.refresh(refreshToken)).status).toBe(401);
  await runDetection();
  expect(await alertsOf(account.owner.organizationId)).toMatchObject([
    { rule: 'refresh-token-reuse', severity: 'CRITICAL', subjectId: sessionId },
  ]);
});

it('notices a member who keeps trying what they may not do', async () => {
  const organization = await api.createOrganization();
  const { user } = await organization.addMember('viewer');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    expect((await api.as(user).patch(organization.path, { name: 'Mine' })).status).toBe(403);
  }
  await runDetection();
  expect(await alertsOf(organization.id)).toMatchObject([
    { rule: 'denied-changes', subjectType: 'user', subjectId: user.id, eventCount: 5 },
  ]);
});

it('keeps alerts about administrative accounts apart from every organization', async () => {
  const { id: resourceId } = await api.create.user();
  await fail(null, 10, { eventType: 'user.login_failed', resourceType: 'user', resourceId });
  await runDetection();
  expect(await api.db.securityAlert.findMany({ where: { subjectId: resourceId } })).toMatchObject([
    { organizationId: null, rule: 'account-sign-in-failures' },
  ]);
});
