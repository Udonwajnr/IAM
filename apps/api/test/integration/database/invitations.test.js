import { createDatabase } from '../../../src/infrastructure/database.js';
import { createFixtures, minutesFromNow, randomHash } from '../support/fixtures.js';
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

const invite = ({ user, organization }, overrides) =>
  db.invitation.create({
    data: {
      organizationId: organization.id,
      invitedByUserId: user.id,
      invitedEmail: 'person@example.com',
      tokenHash: randomHash(),
      expiresAt: minutesFromNow(60),
      ...overrides,
    },
  });

it('allows one pending invitation per address and organization', async () => {
  const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
  const { id } = await invite(a);
  await expectUniqueViolation(invite(a), 'invitations_one_pending_per_email_idx');
  await invite(b);

  await db.invitation.update({
    where: { id },
    data: { status: 'REVOKED', revokedAt: new Date() },
  });
  await invite(a);
});

it('stores a digest, a normalized email and dates that match the status', async () => {
  const tenant = await create.tenant();
  const rejected = [
    [{ tokenHash: 'raw-token' }, 'invitations_token_hash_check'],
    [{ invitedEmail: 'Person@example.com' }, 'invitations_invited_email_check'],
    [{ expiresAt: minutesFromNow(-1) }, 'invitations_expires_at_check'],
    [{ status: 'ACCEPTED' }, 'invitations_accepted_at_check'],
    [{ status: 'REVOKED' }, 'invitations_revoked_at_check'],
  ];
  for (const [overrides, constraint] of rejected) {
    await expectCheckViolation(invite(tenant, overrides), constraint);
  }
});

it('rejects a role from another organization', async () => {
  const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
  const { id: invitationId } = await invite(a);
  await expectForeignKeyViolation(
    db.invitationRole.create({
      data: { invitationId, roleId: b.role.id, organizationId: a.organization.id },
    }),
    'invitation_roles_organization_id_role_id_fkey',
  );
});
