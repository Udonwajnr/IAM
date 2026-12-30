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

afterAll(() => database.close());

describe('users', () => {
  it('stores a user with a UUIDv7 id, defaults and timestamps', async () => {
    const user = await create.user({
      email: 'Ada@Example.com',
      normalizedEmail: 'ada@example.com',
    });

    expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
    expect(user).toMatchObject({
      email: 'Ada@Example.com',
      status: 'ACTIVE',
      emailVerifiedAt: null,
      deletedAt: null,
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    });
  });

  it('allows one account per normalized email', async () => {
    const { normalizedEmail } = await create.user();
    await expectUniqueViolation(create.user({ normalizedEmail }), 'users_normalized_email_key');
  });

  it('keeps the email of a soft-deleted user reserved', async () => {
    const { normalizedEmail } = await create.user({ deletedAt: new Date() });
    await expectUniqueViolation(create.user({ normalizedEmail }), 'users_normalized_email_key');
  });

  it.each(['Ada@example.com', ' ada@example.com', ''])(
    'rejects %j as a normalized email',
    async (normalizedEmail) => {
      await expectCheckViolation(create.user({ normalizedEmail }), 'users_normalized_email_check');
    },
  );
});

describe('identities', () => {
  const createIdentity = (data) =>
    db.identity.create({ data: { provider: 'google', providerSubject: 'unset', ...data } });

  it('gives a user several identities, and deletes them with the user', async () => {
    const user = await create.user();
    await createIdentity({ userId: user.id, provider: 'local', providerSubject: user.id });
    await createIdentity({ userId: user.id, providerSubject: `sub-${user.id}` });
    expect(await db.identity.count({ where: { userId: user.id } })).toBe(2);

    await db.user.delete({ where: { id: user.id } });
    expect(await db.identity.count({ where: { userId: user.id } })).toBe(0);
  });

  it('links an external account to one user only', async () => {
    const [first, second] = await Promise.all([create.user(), create.user()]);
    const providerSubject = `sub-${first.id}`;
    await createIdentity({ userId: first.id, providerSubject });

    await expectUniqueViolation(
      createIdentity({ userId: second.id, providerSubject }),
      'identities_provider_provider_subject_key',
    );
    // The same subject from a different provider is a different account.
    await createIdentity({ userId: second.id, provider: 'github', providerSubject });
  });

  it('requires an existing user', async () => {
    await expectForeignKeyViolation(
      createIdentity({ userId: crypto.randomUUID(), providerSubject: crypto.randomUUID() }),
      'identities_user_id_fkey',
    );
  });
});
