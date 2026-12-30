import { createDatabase } from '../../../src/infrastructure/database.js';
import { createFixtures } from '../support/fixtures.js';
import { getTestDatabaseUrl } from '../support/test-database.js';
import {
  expectCheckViolation,
  expectForeignKeyViolation,
  expectUniqueViolation,
} from '../support/violations.js';

const database = createDatabase({ url: getTestDatabaseUrl() });
const db = database.client;
const create = createFixtures(db);
const passwordHash = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA';

afterAll(() => database.close());

const localIdentity = (user) =>
  db.identity.create({
    data: { userId: user.id, provider: 'local', providerSubject: user.id },
  });

const localEndUserIdentity = ({ id, organizationId }) =>
  create.endUserIdentity({
    organizationId,
    endUserId: id,
    provider: 'local',
    providerSubject: id,
  });

it('refuses a password that is not hashed', async () => {
  const { user, endUser } = await create.tenant();
  const [identity, endUserIdentity] = await Promise.all([
    localIdentity(user),
    localEndUserIdentity(endUser),
  ]);
  await expectCheckViolation(
    db.userPasswordCredential.create({
      data: { identityId: identity.id, passwordHash: 'plaintext password' },
    }),
    'user_password_credentials_password_hash_check',
  );
  await expectCheckViolation(
    db.endUserPasswordCredential.create({
      data: {
        identityId: endUserIdentity.id,
        organizationId: endUser.organizationId,
        passwordHash: 'plaintext password',
      },
    }),
    'end_user_password_credentials_password_hash_check',
  );
});

it('allows one local identity for each account, named after it', async () => {
  const { user, endUser } = await create.tenant();
  await localIdentity(user);
  await localEndUserIdentity(endUser);
  await expectUniqueViolation(localIdentity(user), 'identities_provider_provider_subject_key');
  await expectCheckViolation(
    db.identity.create({
      data: { userId: user.id, provider: 'local', providerSubject: endUser.id },
    }),
    'identities_local_subject_check',
  );
  await expectCheckViolation(
    create.endUserIdentity({
      organizationId: endUser.organizationId,
      endUserId: endUser.id,
      provider: 'local',
      providerSubject: user.id,
    }),
    'end_user_identities_local_subject_check',
  );
});

it('keeps the credentials of the two kinds of accounts, and of tenants, apart', async () => {
  const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
  const [identity, endUserIdentity] = await Promise.all([
    localIdentity(a.user),
    localEndUserIdentity(a.endUser),
  ]);
  const constraint = 'end_user_password_credentials_organization_id_identity_id_fkey';
  const createCredential = (identityId, organizationId) =>
    db.endUserPasswordCredential.create({ data: { identityId, organizationId, passwordHash } });

  await expectForeignKeyViolation(createCredential(identity.id, a.organization.id), constraint);
  await expectForeignKeyViolation(
    createCredential(endUserIdentity.id, b.organization.id),
    constraint,
  );
  await expectForeignKeyViolation(
    db.userPasswordCredential.create({ data: { identityId: endUserIdentity.id, passwordHash } }),
    'user_password_credentials_identity_id_fkey',
  );
});

it('deletes a password with its identity', async () => {
  const { endUser } = await create.tenant();
  const identity = await localEndUserIdentity(endUser);
  const where = { identityId: identity.id };
  await db.endUserPasswordCredential.create({
    data: { ...where, organizationId: endUser.organizationId, passwordHash },
  });
  await db.endUserIdentity.delete({ where: { id: identity.id } });
  expect(await db.endUserPasswordCredential.findUnique({ where })).toBeNull();
});
