import { createDatabase } from '../../../src/infrastructure/database.js';
import { createFixtures } from '../support/fixtures.js';
import { getTestDatabaseUrl } from '../support/test-database.js';
import { randomHash } from '../support/fixtures.js';
import {
  expectCheckViolation,
  expectForeignKeyViolation,
  expectUniqueViolation,
} from '../support/violations.js';

const database = createDatabase({ url: getTestDatabaseUrl() });
const db = database.client;
const create = createFixtures(db);

afterAll(() => database.close());

const contextOf = ({ endUser, organization, application }) => ({
  endUserId: endUser.id,
  organizationId: organization.id,
  applicationId: application.id,
});

it('stores a code with its PKCE challenge, unconsumed', async () => {
  const code = await create.authorizationCode(contextOf(await create.tenant()));
  expect(code).toMatchObject({ codeChallengeMethod: 'S256', scopes: ['openid'], consumedAt: null });
});

it('stores unique digests only', async () => {
  const context = contextOf(await create.tenant());
  const codeHash = randomHash();
  await create.authorizationCode({ ...context, codeHash });

  await expectUniqueViolation(
    create.authorizationCode({ ...context, codeHash }),
    'oauth_authorization_codes_code_hash_key',
  );
  await expectCheckViolation(
    create.authorizationCode({ ...context, codeHash: 'raw-code' }),
    'oauth_authorization_codes_code_hash_check',
  );
});

it('rejects an application from another organization', async () => {
  const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
  await expectForeignKeyViolation(
    create.authorizationCode({ ...contextOf(a), applicationId: b.application.id }),
    'oauth_authorization_codes_organization_id_application_id_fkey',
  );
});

it('rejects an end user of another organization', async () => {
  const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
  await expectForeignKeyViolation(
    create.authorizationCode({ ...contextOf(a), endUserId: b.endUser.id }),
    'oauth_authorization_codes_organization_id_end_user_id_fkey',
  );
});

it('cannot be issued to an administrator', async () => {
  const tenant = await create.tenant();
  await expectForeignKeyViolation(
    create.authorizationCode({ ...contextOf(tenant), endUserId: tenant.user.id }),
    'oauth_authorization_codes_organization_id_end_user_id_fkey',
  );
});

it('rejects a challenge that S256 could not have produced', async () => {
  await expectCheckViolation(
    create.authorizationCode({ ...contextOf(await create.tenant()), codeChallenge: 'short' }),
    'oauth_authorization_codes_code_challenge_check',
  );
});

it('can be consumed by only one of two concurrent requests', async () => {
  const { id } = await create.authorizationCode(contextOf(await create.tenant()));
  const consume = () =>
    db.oAuthAuthorizationCode.updateMany({
      where: { id, consumedAt: null },
      data: { consumedAt: new Date() },
    });

  const results = await Promise.all([consume(), consume()]);
  expect(results.map(({ count }) => count).sort()).toEqual([0, 1]);
});

it('is deleted with its application', async () => {
  const context = contextOf(await create.tenant());
  const { id } = await create.authorizationCode(context);
  await db.application.delete({ where: { id: context.applicationId } });
  expect(await db.oAuthAuthorizationCode.findUnique({ where: { id } })).toBeNull();
});
