import { randomBytes } from 'node:crypto';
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

const ownerOf = ({ organization, application, endUser }) => ({
  organizationId: organization.id,
  applicationId: application.id,
  endUserId: endUser.id,
});
const SIGNED_IN = { authenticatedAt: new Date(), authenticationMethods: ['pwd'] };

describe('when and how someone signed in', () => {
  it.each([{ authenticatedAt: new Date() }, { authenticationMethods: ['pwd'] }])(
    'is stored as a whole: %j',
    async (fields) => {
      const owner = ownerOf(await create.tenant());
      await expectCheckViolation(
        create.endUserSession({ ...owner, ...fields }),
        'end_user_sessions_authentication_check',
      );
      await expectCheckViolation(
        create.authorizationCode({ ...owner, ...fields }),
        'oauth_authorization_codes_authentication_check',
      );
    },
  );

  it('can be unknown', async () => {
    const owner = ownerOf(await create.tenant());
    expect(await create.endUserSession(owner)).toMatchObject({
      authenticatedAt: null,
      authenticationMethods: [],
    });
  });
});

describe('the nonce of a code', () => {
  it('exists only for OpenID Connect, and until the code is used', async () => {
    const owner = ownerOf(await create.tenant());
    const input = { ...owner, ...SIGNED_IN, nonce: 'nonce-1' };
    const constraint = 'oauth_authorization_codes_nonce_check';
    await expectCheckViolation(
      create.authorizationCode({ ...input, scopes: ['orders:read'] }),
      constraint,
    );
    const { id } = await create.authorizationCode({ ...input, scopes: ['openid'] });
    const consumedAt = new Date();
    const update = (data) => db.oAuthAuthorizationCode.update({ where: { id }, data });
    await expectCheckViolation(update({ consumedAt }), constraint);
    expect((await update({ consumedAt, nonce: null })).nonce).toBeNull();
  });
});

describe('the scopes of OpenID Connect', () => {
  it('exist, but not with a permission', async () => {
    const { organizationId, applicationId } = ownerOf(await create.tenant());
    const context = { organizationId, applicationId };
    for (const key of ['openid', 'profile', 'email']) await create.oauthScope({ ...context, key });
    await db.oAuthScope.deleteMany({ where: context });
    const permission = await create.applicationPermission(context);
    await expectCheckViolation(
      create.oauthScope({ ...context, key: 'openid', permissionId: permission.id }),
      'oauth_scopes_key_check',
    );
  });
});

describe('sectors of subject identifiers', () => {
  const secret = () => randomBytes(32).toString('base64url');
  const createSector = (data) =>
    db.subjectSector.create({ data: { identifier: 'example.com', secret: secret(), ...data } });

  it('are unique in an organization, with a name and a full key', async () => {
    const { id: organizationId } = await create.organization();
    await createSector({ organizationId });
    await expectUniqueViolation(
      createSector({ organizationId }),
      'subject_sectors_organization_id_identifier_key',
    );
    await expectCheckViolation(
      createSector({ organizationId, identifier: 'Example.com' }),
      'subject_sectors_identifier_check',
    );
    await expectCheckViolation(
      createSector({ organizationId, identifier: 'b.example', secret: 'short' }),
      'subject_sectors_secret_check',
    );
  });

  it('cannot be used by another organization', async () => {
    const [first, second] = [await create.organization(), await create.organization()];
    const { id: subjectSectorId } = await createSector({ organizationId: first.id });
    await expectForeignKeyViolation(
      create.application({ organizationId: second.id, subjectSectorId }),
      'applications_organization_id_subject_sector_id_fkey',
    );
  });

  it('never change, so that nobody gets a new identifier', async () => {
    const { id: organizationId } = await create.organization();
    const sector = await createSector({ organizationId });
    const other = await createSector({ organizationId, identifier: 'b.example' });
    const change = /subject identifiers cannot be changed/;
    await expect(
      db.subjectSector.update({ where: { id: sector.id }, data: { secret: secret() } }),
    ).rejects.toThrow(change);

    const pairwise = await create.application({ organizationId, subjectSectorId: sector.id });
    const open = await create.application({ organizationId });
    const update = (application, data) =>
      db.application.update({ where: { id: application.id }, data });
    await expect(update(pairwise, { subjectSectorId: null })).rejects.toThrow(change);
    await expect(update(pairwise, { subjectSectorId: other.id })).rejects.toThrow(change);
    await expect(update(open, { subjectSectorId: sector.id })).rejects.toThrow(change);
    // Everything else can.
    expect((await update(pairwise, { name: 'New' })).name).toBe('New');
    await expect(db.subjectSector.delete({ where: { id: sector.id } })).rejects.toThrow();
  });
});
