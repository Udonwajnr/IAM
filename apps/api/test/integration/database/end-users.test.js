import { randomUUID } from 'node:crypto';
import { createDatabase } from '../../../src/infrastructure/database.js';
import { createFixtures, minutesFromNow } from '../support/fixtures.js';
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

const sessionOf = ({ organization, endUser, application }) => ({
  organizationId: organization.id,
  endUserId: endUser.id,
  applicationId: application.id,
});

describe('end users', () => {
  it('exist without a membership or an administrative user', async () => {
    const organization = await create.organization();
    const endUser = await create.endUser({ organizationId: organization.id });

    expect(endUser).toMatchObject({ status: 'ACTIVE', emailVerifiedAt: null, deletedAt: null });
    expect(await db.membership.count({ where: { organizationId: organization.id } })).toBe(0);
    expect(await db.user.count({ where: { normalizedEmail: endUser.normalizedEmail } })).toBe(0);
  });

  it('cannot be given a membership or an administrative session', async () => {
    const { organization, endUser } = await create.tenant();
    await expectForeignKeyViolation(
      create.membership({ userId: endUser.id, organizationId: organization.id }),
      'memberships_user_id_fkey',
    );
    await expectForeignKeyViolation(
      create.session({ userId: endUser.id }),
      'sessions_user_id_fkey',
    );
  });

  it('may share an email with an administrator and with end users elsewhere', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    const { email } = a.user;
    const [first, second] = await Promise.all(
      [a, b].map(({ organization }) =>
        create.endUser({ organizationId: organization.id, email, normalizedEmail: email }),
      ),
    );
    expect(new Set([a.user.id, first.id, second.id]).size).toBe(3);
  });

  it('have a unique email and username within their organization', async () => {
    const { organization } = await create.tenant();
    const organizationId = organization.id;
    const { email } = await create.endUser({ organizationId, username: 'ada' });

    await expectUniqueViolation(
      create.endUser({ organizationId, email: email.toUpperCase(), normalizedEmail: email }),
      'end_users_normalized_email_idx',
    );
    await expectUniqueViolation(
      create.endUser({ organizationId, username: 'ada' }),
      'end_users_username_idx',
    );
  });

  it('release their email when deleted', async () => {
    const { organization } = await create.tenant();
    const organizationId = organization.id;
    const deleted = await create.endUser({ organizationId, deletedAt: new Date() });
    const { email } = deleted;
    const added = await create.endUser({ organizationId, email, normalizedEmail: email });
    expect(added.id).not.toBe(deleted.id);
  });

  it.each([
    ['normalized_email', { normalizedEmail: 'Ada@Example.com' }],
    ['username', { username: 'ada@example.com' }],
    ['phone_number', { phoneNumber: '044 668 18 00' }],
    ['phone_number_verified_at', { phoneNumberVerifiedAt: new Date() }],
    ['profile', { profile: [] }],
    ['metadata', { metadata: 'text' }],
  ])('reject an invalid %s', async (column, fields) => {
    const { id: organizationId } = await create.organization();
    await expectCheckViolation(
      create.endUser({ organizationId, ...fields }),
      `end_users_${column}_check`,
    );
  });
});

describe('end-user identities', () => {
  const UNIQUE = 'end_user_identities_organization_id_provider_provider_subje_key';

  it('can be several for one end user', async () => {
    const { organization, endUser } = await create.tenant();
    const owner = { organizationId: organization.id, endUserId: endUser.id };
    await create.endUserIdentity(owner);
    await create.endUserIdentity(owner);
    await create.endUserIdentity({ ...owner, provider: 'saml:okta' });
    expect(await db.endUserIdentity.count({ where: owner })).toBe(3);
  });

  it('belong to one end user per organization', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    const organizationId = a.organization.id;
    const other = await create.endUser({ organizationId });
    const { providerSubject } = await create.endUserIdentity({
      organizationId,
      endUserId: a.endUser.id,
    });

    await expectUniqueViolation(
      create.endUserIdentity({ organizationId, endUserId: other.id, providerSubject }),
      UNIQUE,
    );
    // The same person at another customer is a separate end user.
    await create.endUserIdentity({
      organizationId: b.organization.id,
      endUserId: b.endUser.id,
      providerSubject,
    });
  });

  it('cannot connect an end user of another organization', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    await expectForeignKeyViolation(
      create.endUserIdentity({ organizationId: a.organization.id, endUserId: b.endUser.id }),
      'end_user_identities_organization_id_end_user_id_fkey',
    );
  });

  it('cannot be verified without an email', async () => {
    const { organization, endUser } = await create.tenant();
    await expectCheckViolation(
      create.endUserIdentity({
        organizationId: organization.id,
        endUserId: endUser.id,
        emailVerifiedAt: new Date(),
      }),
      'end_user_identities_email_check',
    );
  });
});

describe('end-user sessions', () => {
  it('can be opened in several applications of the organization', async () => {
    const tenant = await create.tenant();
    const second = await create.application({ organizationId: tenant.organization.id });
    const sessions = await Promise.all([
      create.endUserSession(sessionOf(tenant)),
      create.endUserSession({ ...sessionOf(tenant), applicationId: second.id }),
    ]);
    expect(sessions.map(({ revokedAt }) => revokedAt)).toEqual([null, null]);
  });

  it('reject an application or end user of another organization', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    await expectForeignKeyViolation(
      create.endUserSession({ ...sessionOf(a), applicationId: b.application.id }),
      'end_user_sessions_organization_id_application_id_fkey',
    );
    await expectForeignKeyViolation(
      create.endUserSession({ ...sessionOf(a), endUserId: b.endUser.id }),
      'end_user_sessions_organization_id_end_user_id_fkey',
    );
  });

  it('cannot belong to an administrator, even a member of the organization', async () => {
    const tenant = await create.tenant();
    await expectForeignKeyViolation(
      create.endUserSession({ ...sessionOf(tenant), endUserId: tenant.user.id }),
      'end_user_sessions_organization_id_end_user_id_fkey',
    );
  });

  it('must expire after they are created', async () => {
    await expectCheckViolation(
      create.endUserSession({ ...sessionOf(await create.tenant()), expiresAt: minutesFromNow(-1) }),
      'end_user_sessions_expires_at_check',
    );
  });
});

describe('end-user refresh tokens', () => {
  const rotate = ({ organizationId, sessionId, familyId, id }) =>
    create.endUserRefreshToken({ organizationId, sessionId, familyId, rotatedFromId: id });

  async function createToken() {
    const { id: sessionId, organizationId } = await create.endUserSession(
      sessionOf(await create.tenant()),
    );
    return create.endUserRefreshToken({ organizationId, sessionId });
  }

  it('cannot be used with an administrative session, or the reverse', async () => {
    const tenant = await create.tenant();
    const [adminSession, endUserSession] = await Promise.all([
      create.session({ userId: tenant.user.id, organizationId: tenant.organization.id }),
      create.endUserSession(sessionOf(tenant)),
    ]);
    await expectForeignKeyViolation(
      create.endUserRefreshToken({
        organizationId: tenant.organization.id,
        sessionId: adminSession.id,
      }),
      'end_user_refresh_tokens_organization_id_session_id_fkey',
    );
    await expectForeignKeyViolation(
      create.refreshToken({ sessionId: endUserSession.id }),
      'refresh_tokens_session_id_fkey',
    );
  });

  it('rotate once, within one family', async () => {
    const token = await createToken();
    const next = await rotate(token);
    expect(next.familyId).toBe(token.familyId);
    await expectUniqueViolation(
      rotate(token),
      'end_user_refresh_tokens_session_id_family_id_rotated_from_i_key',
    );
    await expectForeignKeyViolation(
      rotate({ ...next, familyId: randomUUID() }),
      'end_user_refresh_tokens_session_id_family_id_rotated_from__fkey',
    );
  });

  it('are stored as digests only', async () => {
    const { organizationId, sessionId } = await createToken();
    await expectCheckViolation(
      create.endUserRefreshToken({ organizationId, sessionId, tokenHash: 'raw-token' }),
      'end_user_refresh_tokens_token_hash_check',
    );
  });

  it('are deleted with a session, whole chain included', async () => {
    const token = await createToken();
    await rotate(await rotate(token));
    await db.endUserSession.delete({ where: { id: token.sessionId } });
    expect(await db.endUserRefreshToken.count({ where: { sessionId: token.sessionId } })).toBe(0);
  });
});
