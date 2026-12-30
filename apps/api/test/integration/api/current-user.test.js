import { currentUserResponse } from '../../../src/modules/users/user.schemas.js';
import { createTestApi } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const profileEvents = (user) =>
  api.db.auditEvent.findMany({
    where: { actorUserId: user.id, eventType: 'user.profile_updated' },
  });

it('returns the caller’s own account, without the provider’s subject', async () => {
  const user = await api.create.user({ name: 'Ada' });
  await api.db.identity.create({
    data: {
      userId: user.id,
      provider: 'github',
      providerSubject: `subject-${user.id}`,
      providerIdentifier: 'ada-l',
    },
  });
  const res = await api.as(user).get('/me');
  expect(res.status).toBe(200);
  currentUserResponse.parse(res.body);
  expect(res.body).toMatchObject({
    id: user.id,
    name: 'Ada',
    isEmailVerified: false,
    identities: [{ provider: 'github', accountName: 'ada-l' }],
  });
  expect(res.text).not.toContain('subject-');
});

it('updates the name and records it once', async () => {
  const user = await api.create.user({ name: 'Ada' });
  const res = await api.as(user).patch('/me', { name: ' Ada Lovelace ' });
  expect(res.status).toBe(200);
  expect(res.body.name).toBe('Ada Lovelace');
  await api.as(user).patch('/me', { name: 'Ada Lovelace' });

  expect(await profileEvents(user)).toMatchObject([
    { organizationId: null, resourceId: user.id, metadata: { changedFields: ['name'] } },
  ]);
});

it.each([
  { email: 'new@example.com' },
  { name: 'A', status: 'ACTIVE' },
  { name: 'A', id: '018f0000-0000-7000-8000-000000000000' },
  {},
])('rejects %j', async (body) => {
  const user = await api.create.user();
  expect((await api.as(user).patch('/me', body)).status).toBe(400);
  expect(await profileEvents(user)).toEqual([]);
});
