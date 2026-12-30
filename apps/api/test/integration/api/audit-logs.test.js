import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createMetrics } from '../../../src/infrastructure/metrics.js';
import { authorizationService } from '../../../src/modules/authorization/authorization.service.js';
import { auditEventPageResponse } from '../../../src/modules/audit/audit.schemas.js';
import { createAuditService } from '../../../src/modules/audit/audit.service.js';
import { createTestApi } from '../support/test-api.js';

let api;
let metrics;
beforeAll(async () => {
  metrics = createMetrics();
  api = await createTestApi({ metrics });
});
afterAll(() => api.close());

const at = (minutes) => new Date(Date.UTC(2026, 0, 1, 0, minutes));

/** Writes events directly, at chosen times. */
function insert(organizationId, rows) {
  return api.db.auditEvent.createManyAndReturn({
    data: rows.map((row) => ({
      organizationId,
      actorType: 'ANONYMOUS',
      eventType: 'end_user.login_failed',
      category: 'AUTHENTICATION',
      outcome: 'FAILURE',
      severity: 'WARNING',
      ...row,
    })),
  });
}

async function createLog() {
  const organization = await api.createOrganization();
  const client = api.as(organization.owner);
  const path = `${organization.path}/audit-logs`;
  return {
    ...organization,
    client,
    logPath: path,
    list: (query = {}) => client.get(`${path}?${new URLSearchParams(query)}`),
  };
}

const idsOf = ({ body }) => body.data.map(({ id }) => id);

describe('listing', () => {
  it('shows who did what, with names, newest first', async () => {
    const log = await createLog();
    const { body: application } = await log.client.post(`${log.path}/applications`, {
      name: 'Portal',
      applicationType: 'WEB',
    });
    const res = await log.list();
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(auditEventPageResponse.safeParse(res.body).error).toBeUndefined();
    expect(res.body.data.map(({ action }) => action)).toEqual([
      'application.registered',
      'organization.created',
    ]);
    expect(res.body.data[0]).toMatchObject({
      category: 'APPLICATION',
      outcome: 'SUCCESS',
      actor: { type: 'USER', id: log.owner.id, email: log.owner.email },
      resource: { type: 'application', id: application.id },
      application: { id: application.id, name: 'Portal' },
      requestId: expect.any(String),
    });
  });

  it('pages through events of the same moment without repeating or skipping any', async () => {
    const log = await createLog();
    const rows = await insert(
      log.id,
      Array.from({ length: 11 }, (_, index) => ({ createdAt: at(index < 7 ? 1 : 2) })),
    );
    const seen = [];
    let cursor;
    do {
      const res = await log.list({ limit: 3, to: at(3).toISOString(), ...(cursor && { cursor }) });
      expect(res.body.data.length).toBeLessThanOrEqual(3);
      seen.push(...idsOf(res));
      cursor = res.body.nextCursor;
      // Newer events do not move the ones that are still to come.
      await insert(log.id, [{ createdAt: at(2) }]);
    } while (cursor && seen.length < 20);
    expect(new Set(seen).size).toBe(seen.length);
    expect(rows.every(({ id }) => seen.includes(id))).toBe(true);
  });

  it.each([
    ['action', { eventType: 'sso.login_failed' }, { action: 'sso.login_failed' }],
    ['category', { category: 'SSO' }, { category: 'SSO' }],
    ['outcome', { outcome: 'DENIED' }, { outcome: 'DENIED' }],
    ['severity', { severity: 'CRITICAL' }, { severity: 'CRITICAL' }],
    ['actor type', { actorType: 'SYSTEM' }, { actorType: 'SYSTEM' }],
    [
      'resource',
      { resourceType: 'domain', resourceId: 'abc' },
      { resourceType: 'domain', resourceId: 'abc' },
    ],
    ['part of the name', { eventType: 'sso.login_failed' }, { search: 'SSO.login' }],
    ['name in words', { eventType: 'domain.verification_failed' }, { search: 'verification fail' }],
    ['request ID', { requestId: 'request-77' }, { search: 'request-77' }],
    ['address', { ipAddress: '2001:db8::7' }, { search: '2001:db8::7' }],
    [
      'time',
      { createdAt: at(30) },
      { from: at(29).toISOString(), to: '2026-01-01T01:31:00+01:00' },
    ],
  ])('filters by %s', async (_name, row, query) => {
    const log = await createLog();
    const [match] = await insert(log.id, [{ createdAt: at(1), ...row }, { createdAt: at(2) }]);
    const res = await log.list(query);
    expect(res.status).toBe(200);
    expect(idsOf(res)).toEqual([match.id]);
  });

  it('filters by actor and application', async () => {
    const log = await createLog();
    const [actorId, applicationId] = [randomUUID(), randomUUID()];
    const [byActor, byApplication] = await insert(log.id, [
      { actorType: 'END_USER', actorId, createdAt: at(1) },
      { applicationId, createdAt: at(2) },
    ]);
    expect(idsOf(await log.list({ actorId }))).toEqual([byActor.id]);
    expect(idsOf(await log.list({ applicationId }))).toEqual([byApplication.id]);
    expect(idsOf(await log.list({ search: applicationId }))).toEqual([byApplication.id]);
  });

  it.each([
    { cursor: 'bm90IGEgY3Vyc29y' },
    { limit: 101 },
    { from: 'yesterday' },
    { from: at(2).toISOString(), to: at(1).toISOString() },
    { category: 'OTHER' },
    { actorId: 'someone' },
    { unknown: 'x' },
  ])('refuses %j', async (query) => {
    const log = await createLog();
    const res = await log.list(query);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('never shows events of another organization, or of the platform', async () => {
    const [log, other] = await Promise.all([createLog(), createLog()]);
    const requestId = `request-${randomUUID()}`;
    const [foreign] = await insert(other.id, [{ requestId }]);
    const [platform] = await insert(null, [{ requestId }]);
    expect((await log.list({ search: requestId })).body.data).toEqual([]);
    for (const { id } of [foreign, platform]) {
      expect((await log.client.get(`${log.logPath}/${id}`)).status).toBe(404);
    }
  });

  it('names an end user only to members who may view end users', async () => {
    const log = await createLog();
    const endUser = await api.create.endUser({ organizationId: log.id, name: 'Ada' });
    // The same ID in another organization would be a different person.
    const [event] = await insert(log.id, [{ actorType: 'END_USER', actorId: endUser.id }]);
    const path = `${log.logPath}/${event.id}`;
    expect((await log.client.get(path)).body.actor).toMatchObject({
      name: 'Ada',
      email: endUser.email,
    });
    const { user } = await log.addMemberWith(['audit-logs:read']);
    expect((await api.as(user).get(path)).body.actor).toEqual({
      type: 'END_USER',
      id: endUser.id,
      name: null,
      email: null,
    });
  });

  it('does not name an end user of another organization', async () => {
    const [log, other] = await Promise.all([createLog(), createLog()]);
    const endUser = await api.create.endUser({ organizationId: other.id, name: 'Ada' });
    const [event] = await insert(log.id, [{ actorType: 'END_USER', actorId: endUser.id }]);
    const res = await log.client.get(`${log.logPath}/${event.id}`);
    expect(res.body.actor.name).toBeNull();
  });
});

describe('writing', () => {
  it.each(['post', 'put', 'patch', 'delete'])('has no route for %s', async (method) => {
    const log = await createLog();
    const [event] = await insert(log.id, [{}]);
    expect((await log.client[method](`${log.logPath}/${event.id}`)).status).toBe(404);
    expect((await log.client[method](log.logPath)).status).toBe(404);
  });

  it('undoes the operation when the event cannot be stored', async () => {
    const log = await createLog();
    const failuresBefore = Number(/audit_event_failures_total (\d+)/.exec(await metrics.read())[1]);
    await expect(
      api.store.transaction(async (tx) => {
        await tx.endUsers.create({
          organizationId: log.id,
          fields: { email: 'x@y.example', normalizedEmail: 'x@y.example' },
        });
        await tx.auditEvents.record({
          auth: { userId: randomUUID(), request: { id: 'r' } },
          organizationId: log.id,
          eventType: 'end_user.created',
        });
      }),
    ).rejects.toThrow();
    expect(await api.db.endUser.count({ where: { organizationId: log.id } })).toBe(0);
    expect(await metrics.read()).toContain(`audit_event_failures_total ${failuresBefore + 1}`);
  });

  it('counts an event only once its transaction is committed', async () => {
    const log = await createLog();
    const count = async () =>
      Number(/event="domain\.removed".*\} (\d+)/.exec(await metrics.read())?.[1] ?? 0);
    const record = (tx) =>
      tx.auditEvents.record({
        auth: { userId: log.owner.id, request: { id: 'r' } },
        organizationId: log.id,
        eventType: 'domain.removed',
      });
    await api.store
      .transaction(async (tx) => {
        await record(tx);
        throw new Error('undone');
      })
      .catch(() => {});
    expect(await count()).toBe(0);
    await api.store.transaction(record);
    expect(await count()).toBe(1);
  });
});

describe('exporting', () => {
  async function download(log, query) {
    const token = await api.tokenForUser(log.owner);
    return request(api.app)
      .get(`/api/v1${log.logPath}/export?${new URLSearchParams(query)}`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => done(null, text));
      });
  }

  it('streams every matching event across batches, and records itself', async () => {
    const log = await createLog();
    await insert(
      log.id,
      Array.from({ length: 1203 }, (_, index) => ({ createdAt: at(index % 3) })),
    );
    const res = await download(log, { format: 'ndjson', category: 'AUTHENTICATION' });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="audit-log.ndjson"');
    const events = res.body.trimEnd().split('\n').map(JSON.parse);
    expect(new Set(events.map(({ id }) => id)).size).toBe(1203);

    const [exported] = await api.auditEvents(log.id, 'audit_log.exported');
    expect(exported).toMatchObject({
      actorUserId: log.owner.id,
      metadata: { format: 'ndjson', eventCount: 1203, filters: ['category'] },
    });
  });

  it('is a CSV file by default, without events of other organizations', async () => {
    const [log, other] = await Promise.all([createLog(), createLog()]);
    const [foreign] = await insert(other.id, [{}]);
    const res = await download(log, {});
    expect(res.headers['content-type']).toContain('text/csv');
    const lines = res.body.trimEnd().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('organization.created');
    expect(res.body).not.toContain(foreign.id);
  });

  it('refuses instead of leaving events out', async () => {
    const log = await createLog();
    await insert(log.id, [{}, {}, {}]);
    const service = createAuditService({
      store: api.store,
      authorization: authorizationService,
      maxExport: 3,
    });
    const auth = { userId: log.owner.id, request: { id: 'r' } };
    const input = { auth, organizationId: log.id, format: 'csv' };
    await expect(service.export(input)).rejects.toMatchObject({ code: 'EXPORT_TOO_LARGE' });
    await expect(service.export({ ...input, category: 'AUTHENTICATION' })).resolves.toBeDefined();
  });

  it('needs more than being able to read', async () => {
    const log = await createLog();
    const { user } = await log.addMemberWith(['audit-logs:read']);
    expect((await api.as(user).get(`${log.logPath}/export`)).status).toBe(403);
  });
});
