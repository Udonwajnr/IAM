import { createDatabase } from '../../../src/infrastructure/database.js';
import { createFixtures } from '../support/fixtures.js';
import { getTestDatabaseUrl } from '../support/test-database.js';
import { minutesFromNow, randomHash } from '../support/fixtures.js';
import {
  expectCheckViolation,
  expectForeignKeyViolation,
  expectUniqueViolation,
} from '../support/violations.js';

const database = createDatabase({ url: getTestDatabaseUrl() });
const db = database.client;
const create = createFixtures(db);

afterAll(() => database.close());

describe('sessions', () => {
  it('can exist without an organization or application', async () => {
    const user = await create.user();
    const session = await create.session({ userId: user.id, ipAddress: '2001:db8::1' });
    expect(session).toMatchObject({
      organizationId: null,
      applicationId: null,
      ipAddress: '2001:db8::1',
      revokedAt: null,
    });
  });

  it('accepts an organization and application the user has access to', async () => {
    const { user, organization, application } = await create.tenant();
    await create.session({
      userId: user.id,
      organizationId: organization.id,
      applicationId: application.id,
    });
  });

  it('rejects an organization the user does not belong to', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    await expectForeignKeyViolation(
      create.session({ userId: a.user.id, organizationId: b.organization.id }),
      'sessions_user_id_organization_id_fkey',
    );
  });

  it('rejects an application from another organization', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    await expectForeignKeyViolation(
      create.session({
        userId: a.user.id,
        organizationId: a.organization.id,
        applicationId: b.application.id,
      }),
      'sessions_organization_id_application_id_fkey',
    );
  });

  it('rejects an application without an organization', async () => {
    const { user, application } = await create.tenant();
    await expectCheckViolation(
      create.session({ userId: user.id, applicationId: application.id }),
      'sessions_application_requires_organization_check',
    );
  });

  it("ends only that organization's sessions when a member is removed", async () => {
    const { user, organization, membership } = await create.tenant();
    const personal = await create.session({ userId: user.id });
    const scoped = await create.session({ userId: user.id, organizationId: organization.id });
    await create.refreshToken({ sessionId: scoped.id });

    await db.membership.delete({ where: { id: membership.id } });

    const remaining = await db.session.findMany({ where: { userId: user.id } });
    expect(remaining.map(({ id }) => id)).toEqual([personal.id]);
    expect(await db.refreshToken.count({ where: { sessionId: scoped.id } })).toBe(0);
  });

  it('must expire after it is created', async () => {
    const { id } = await create.user();
    await expectCheckViolation(
      create.session({ userId: id, expiresAt: minutesFromNow(-1) }),
      'sessions_expires_at_check',
    );
  });
});

describe('refresh tokens', () => {
  async function createSession() {
    const user = await create.user();
    return create.session({ userId: user.id });
  }

  const rotate = (token) =>
    create.refreshToken({
      sessionId: token.sessionId,
      familyId: token.familyId,
      rotatedFromId: token.id,
    });

  it('links rotated tokens in one family', async () => {
    const session = await createSession();
    const first = await create.refreshToken({ sessionId: session.id });
    const second = await rotate(first);

    const found = await db.refreshToken.findUnique({
      where: { id: first.id },
      include: { rotatedTo: true },
    });
    expect(found.rotatedTo.id).toBe(second.id);
    expect(second.familyId).toBe(first.familyId);
  });

  it('starts a separate family for each new sign-in', async () => {
    const session = await createSession();
    const [a, b] = await Promise.all([
      create.refreshToken({ sessionId: session.id }),
      create.refreshToken({ sessionId: session.id }),
    ]);
    expect(a.familyId).not.toBe(b.familyId);
  });

  it('lets exactly one of two concurrent rotations succeed', async () => {
    const session = await createSession();
    const token = await create.refreshToken({ sessionId: session.id });

    const results = await Promise.allSettled([rotate(token), rotate(token)]);

    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    const { reason } = results.find(({ status }) => status === 'rejected');
    await expectUniqueViolation(
      Promise.reject(reason),
      'refresh_tokens_session_id_family_id_rotated_from_id_key',
    );
  });

  it('cannot continue a chain in another session or family', async () => {
    const [session, other] = await Promise.all([createSession(), createSession()]);
    const token = await create.refreshToken({ sessionId: session.id });
    const constraint = 'refresh_tokens_session_id_family_id_rotated_from_id_fkey';

    await expectForeignKeyViolation(rotate({ ...token, sessionId: other.id }), constraint);
    await expectForeignKeyViolation(
      rotate({ ...token, familyId: crypto.randomUUID() }),
      constraint,
    );
  });

  it('stores unique digests only', async () => {
    const { id: sessionId } = await createSession();
    const tokenHash = randomHash();
    await create.refreshToken({ sessionId, tokenHash });

    await expectUniqueViolation(
      create.refreshToken({ sessionId, tokenHash }),
      'refresh_tokens_token_hash_key',
    );
    await expectCheckViolation(
      create.refreshToken({ sessionId, tokenHash: 'raw-token' }),
      'refresh_tokens_token_hash_check',
    );
  });

  it('requires an existing session', async () => {
    await expectForeignKeyViolation(
      create.refreshToken({ sessionId: crypto.randomUUID() }),
      'refresh_tokens_session_id_fkey',
    );
  });

  it('deletes a whole chain with its session', async () => {
    const session = await createSession();
    await rotate(await rotate(await create.refreshToken({ sessionId: session.id })));

    await db.session.delete({ where: { id: session.id } });
    expect(await db.refreshToken.count({ where: { sessionId: session.id } })).toBe(0);
  });
});
