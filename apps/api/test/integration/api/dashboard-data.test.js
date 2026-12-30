import { randomUUID } from 'node:crypto';
import { authenticationSettingsResponse } from '../../../src/modules/authentication/authentication-settings.routes.js';
import { statisticsResponse } from '../../../src/modules/statistics/statistics.routes.js';
import { createClient } from '../support/oauth.js';
import { createTestApi, TEST_SETTINGS } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const daysAgo = (days) => new Date(Date.now() - days * 86_400_000);

function recordSignIn(organizationId, eventType, createdAt = new Date()) {
  const succeeded = eventType === 'end_user.login_succeeded';
  return api.db.auditEvent.create({
    data: {
      organizationId,
      eventType,
      createdAt,
      category: 'AUTHENTICATION',
      outcome: succeeded ? 'SUCCESS' : 'FAILURE',
      severity: 'INFO',
      actorType: succeeded ? 'END_USER' : 'ANONYMOUS',
      actorId: succeeded ? randomUUID() : null,
    },
  });
}

describe('statistics', () => {
  it('counts the records of this organization only', async () => {
    const [organization, other] = [await api.createOrganization(), await api.createOrganization()];
    const { id: organizationId } = organization;
    const application = await api.create.application({ organizationId });
    await api.create.application({ organizationId, status: 'DISABLED' });
    const endUser = await api.create.endUser({ organizationId });
    await api.create.endUser({ organizationId, status: 'SUSPENDED' });
    await api.create.endUser({ organizationId, deletedAt: new Date() });
    await api.create.endUser({ organizationId: other.id });
    const owner = { organizationId, applicationId: application.id, endUserId: endUser.id };
    await api.create.endUserSession(owner);
    await organization.addMember('viewer');
    await Promise.all([
      recordSignIn(organizationId, 'end_user.login_succeeded'),
      recordSignIn(organizationId, 'end_user.login_failed'),
      recordSignIn(organizationId, 'sso.login_failed'),
      recordSignIn(organizationId, 'end_user.login_succeeded', daysAgo(2)),
      recordSignIn(organizationId, 'end_user.login_succeeded', daysAgo(20)),
      recordSignIn(other.id, 'end_user.login_succeeded'),
    ]);

    const res = await api.as(organization.owner).get(`${organization.path}/statistics?days=7`);
    expect(res.status).toBe(200);
    expect(statisticsResponse.safeParse(res.body).error).toBeUndefined();
    const { signIns, ...counts } = res.body;
    expect(counts).toEqual({
      endUsers: { total: 2, active: 1, suspended: 1 },
      applications: { total: 2, active: 1, disabled: 1 },
      members: { total: 2, active: 2, suspended: 0 },
      activeSessions: 1,
      unresolvedAlerts: 0,
    });
    // Days without sign-ins are zero, not missing.
    expect(signIns.map(({ date }) => date)).toEqual(
      [6, 5, 4, 3, 2, 1, 0].map((days) => daysAgo(days).toISOString().slice(0, 10)),
    );
    expect(signIns.at(-1)).toMatchObject({ succeeded: 1, failed: 2 });
    expect(signIns.at(-3)).toMatchObject({ succeeded: 1, failed: 0 });
    expect(signIns.reduce((sum, { succeeded }) => sum + succeeded, 0)).toBe(2);
  });

  it('leaves out what the member may not view', async () => {
    const organization = await api.createOrganization();
    const { user } = await organization.addMemberWith(['organizations:read', 'members:read']);
    const { body } = await api.as(user).get(`${organization.path}/statistics`);
    expect(body).toEqual({
      endUsers: null,
      applications: null,
      members: { total: 2, active: 2, suspended: 0 },
      activeSessions: null,
      unresolvedAlerts: null,
      signIns: null,
    });
  });

  it('is for members only, and for a limited period', async () => {
    const [organization, other] = [await api.createOrganization(), await api.createOrganization()];
    const path = `${organization.path}/statistics`;
    expect((await api.as(other.owner).get(path)).status).toBe(404);
    expect((await api.asStranger().get(path)).status).toBe(401);
    expect((await api.as(organization.owner).get(`${path}?days=91`)).status).toBe(400);
  });
});

it('shows the authentication settings that are in force', async () => {
  const organization = await api.createOrganization();
  const path = `${organization.path}/authentication-settings`;
  const res = await api.as(organization.owner).get(path);
  expect(res.body).toEqual(TEST_SETTINGS);
  expect(authenticationSettingsResponse.safeParse(res.body).error).toBeUndefined();
  const stranger = await api.createOrganization();
  expect((await api.as(stranger.owner).get(path)).status).toBe(404);
});

it('returns the permissions of the caller with the organization', async () => {
  const organization = await api.createOrganization();
  const { user } = await organization.addMemberWith(['organizations:read', 'members:read']);
  const { body } = await api.as(user).get(organization.path);
  expect([...body.membership.permissions].sort()).toEqual(['members:read', 'organizations:read']);
});

describe('the last use of a client secret', () => {
  const lastUse = async ({ application }) =>
    (await api.db.application.findUnique({ where: { id: application.id } })).clientSecretLastUsedAt;

  it('is recorded when the secret was right, but not on every request', async () => {
    const client = await createClient(api);
    expect((await client.call('introspect', { token: 'x' })).status).toBe(200);
    const first = await lastUse(client);
    expect(Date.now() - first.getTime()).toBeLessThan(60_000);
    await client.call('introspect', { token: 'x' });
    expect(await lastUse(client)).toEqual(first);

    await api.db.application.update({
      where: { id: client.application.id },
      data: { clientSecretLastUsedAt: daysAgo(1) },
    });
    await client.call('introspect', { token: 'x' });
    expect((await lastUse(client)).getTime()).toBeGreaterThanOrEqual(first.getTime());
  });
});
