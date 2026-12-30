import { randomBytes } from 'node:crypto';
import { createDatabase } from '../../../src/infrastructure/database.js';
import { createSecretBox } from '../../../src/lib/secret-box.js';
import { parseSecretKey } from '../../../src/config/secret-keys.js';
import {
  createSecretKinds,
  reencryptSecrets,
} from '../../../src/modules/secrets/reencrypt-secrets.js';
import { secretContextOf } from '../../../src/modules/sso/sso-connection.service.js';
import { createSsoConnectionRepository } from '../../../src/modules/sso/sso.repository.js';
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

const newKey = () => parseSecretKey(randomBytes(32).toString('base64'));
const box = createSecretBox({ key: newKey() });
const secretFields = () => ({
  clientSecretEncrypted: box.encrypt('secret', 'any'),
  clientSecretUpdatedAt: new Date(),
});

async function setUp() {
  const [organization, user] = [await create.organization(), await create.user()];
  const ids = { organizationId: organization.id, userId: user.id };
  return {
    ...ids,
    connection: (fields) => create.ssoConnection({ ...ids, ...fields }),
    domain: (fields) => create.domain({ ...ids, ...fields }),
  };
}

const OIDC = () => ({ issuer: 'https://idp.example', clientId: 'client', ...secretFields() });
const SAML = {
  protocol: 'SAML',
  issuer: 'https://idp.example',
  ssoUrl: 'https://idp.example/sso',
  signingCertificates: ['certificate'],
};

describe('connections', () => {
  it('can be active when they are complete', async () => {
    const { connection } = await setUp();
    expect((await connection({ ...OIDC(), status: 'ACTIVE' })).status).toBe('ACTIVE');
    expect((await connection({ ...SAML, status: 'ACTIVE' })).status).toBe('ACTIVE');
  });

  it.each([
    ['an issuer', () => ({ ...OIDC(), issuer: null })],
    ['a client ID', () => ({ ...OIDC(), clientId: null })],
    ['a method', () => ({ ...OIDC(), clientAuthMethod: null })],
    ['its secret', () => ({ ...OIDC(), clientSecretEncrypted: null, clientSecretUpdatedAt: null })],
    ['the openid scope', () => ({ ...OIDC(), scopes: ['email'] })],
    ['a certificate', () => ({ ...SAML, signingCertificates: [] })],
    ['a sign-on address', () => ({ ...SAML, ssoUrl: null })],
    ['a SAML issuer', () => ({ ...SAML, issuer: null })],
  ])('cannot be active without %s', async (_name, fields) => {
    const { connection } = await setUp();
    await expectCheckViolation(
      connection({ ...fields(), status: 'ACTIVE' }),
      'sso_connections_active_check',
    );
  });

  it.each([
    ['protocol', { signingCertificates: ['certificate'] }],
    ['protocol', { protocol: 'SAML', clientId: 'client' }],
    ['client_secret', { clientSecretEncrypted: 'plaintext', clientSecretUpdatedAt: new Date() }],
    ['client_secret_updated_at', { clientSecretUpdatedAt: new Date() }],
    ['attribute_mapping', { attributeMapping: [] }],
  ])('obey the rule %s: %j', async (rule, fields) => {
    const { connection } = await setUp();
    await expectCheckViolation(connection(fields), `sso_connections_${rule}_check`);
  });

  it('lose their secret when they are deleted', async () => {
    const { connection } = await setUp();
    await expectCheckViolation(
      connection({ ...OIDC(), deletedAt: new Date() }),
      'sso_connections_deleted_check',
    );
  });

  it('have a unique name among those that exist', async () => {
    const { connection } = await setUp();
    await connection({ name: 'Corp', deletedAt: new Date() });
    await connection({ name: 'Corp' });
    await expectUniqueViolation(connection({ name: 'Corp' }), 'sso_connections_name_idx');
  });
});

describe('what refers to a connection', () => {
  it('belongs to the same organization', async () => {
    const other = await setUp();
    const { id: ssoConnectionId } = await other.connection();
    const { organization, application, endUser } = await create.tenant();
    const organizationId = organization.id;
    const owner = { organizationId, applicationId: application.id, endUserId: endUser.id };
    const { userId } = other;
    for (const [promise, constraint] of [
      [
        db.endUserIdentity.create({
          data: {
            organizationId,
            endUserId: endUser.id,
            provider: `sso:${ssoConnectionId}`,
            issuer: 'https://idp.example',
            providerSubject: '1',
            ssoConnectionId,
          },
        }),
        'end_user_identities_organization_id_sso_connection_id_fkey',
      ],
      [
        create.endUserSession({ ...owner, ssoConnectionId }),
        'end_user_sessions_organization_id_sso_connection_id_fkey',
      ],
      [
        create.authorizationCode({ ...owner, ssoConnectionId }),
        'oauth_authorization_codes_organization_id_sso_connection_i_fkey',
      ],
      [
        db.ssoPolicy.create({ data: { organizationId, defaultConnectionId: ssoConnectionId } }),
        'sso_policies_organization_id_default_connection_id_fkey',
      ],
      [
        create.domain({ organizationId, userId, ssoConnectionId, verifiedAt: new Date() }),
        'organization_domains_organization_id_sso_connection_id_fkey',
      ],
    ]) {
      await expectForeignKeyViolation(promise, constraint);
    }
  });

  it('names it in one way only', async () => {
    const { organizationId, connection } = await setUp();
    const { id: ssoConnectionId } = await connection();
    const endUser = await create.endUser({ organizationId });
    const add = (fields) =>
      db.endUserIdentity.create({
        data: { organizationId, endUserId: endUser.id, providerSubject: '1', ...fields },
      });
    const issuer = 'https://idp.example';
    const provider = `sso:${ssoConnectionId}`;
    for (const fields of [
      { provider },
      { provider: 'google', issuer },
      { provider, ssoConnectionId },
      { provider: 'google', ssoConnectionId, issuer },
    ]) {
      await expectCheckViolation(add(fields), 'end_user_identities_sso_check');
    }
    expect(await add({ provider, ssoConnectionId, issuer })).toMatchObject({ issuer });
  });

  it('may not know when or how a provider signed someone in', async () => {
    const { organization, application, endUser } = await create.tenant();
    const organizationId = organization.id;
    const { id: userId } = await create.user();
    const { id: ssoConnectionId } = await create.ssoConnection({ organizationId, userId });
    const owner = { organizationId, applicationId: application.id, endUserId: endUser.id };
    const session = await create.endUserSession({
      ...owner,
      ssoConnectionId,
      authenticationMethods: ['pwd'],
    });
    expect(session.authenticatedAt).toBeNull();
  });
});

describe('domains', () => {
  it.each(['Example.com', 'example', 'a..example', '-a.example', 'example.com.', '*.example.com'])(
    'have one spelling: %j is refused',
    async (domain) => {
      const setup = await setUp();
      await expectCheckViolation(setup.domain({ domain }), 'organization_domains_domain_check');
    },
  );

  it('lead to a connection only when they are verified', async () => {
    const { connection, domain } = await setUp();
    const { id: ssoConnectionId } = await connection();
    await expectCheckViolation(
      domain({ ssoConnectionId }),
      'organization_domains_sso_connection_check',
    );
  });

  it('are verified by one organization at most', async () => {
    const [first, second] = [await setUp(), await setUp()];
    const verified = { verifiedAt: new Date() };
    const { domain } = await first.domain(verified);
    await second.domain({ domain });
    const { organizationId } = second;
    await expectUniqueViolation(
      db.organizationDomain.updateMany({ where: { organizationId, domain }, data: verified }),
      'organization_domains_verified_idx',
    );
  });
});

describe('replacing the key that encrypts secrets', () => {
  it('encrypts everything again that the previous keys can read', async () => {
    const [oldKey, key] = [newKey(), newKey()];
    const { organizationId, connection } = await setUp();
    const encryptWith = async (secretBox) => {
      const { id } = await connection();
      const context = secretContextOf({ organizationId, id });
      const clientSecretEncrypted = secretBox.encrypt('my secret', context);
      await db.ssoConnection.update({
        where: { id },
        data: { clientSecretEncrypted, clientSecretUpdatedAt: new Date() },
      });
      return { id, context, clientSecretEncrypted };
    };
    const read = async ({ id }) =>
      (await db.ssoConnection.findUnique({ where: { id } })).clientSecretEncrypted;
    const old = await encryptWith(createSecretBox({ key: oldKey }));
    const lost = await encryptWith(createSecretBox({ key: newKey() }));
    const current = await encryptWith(createSecretBox({ key }));

    // Only the secrets of this test, because others run at the same time.
    const ssoConnections = createSsoConnectionRepository(db);
    const kinds = createSecretKinds(db).map(({ repository, ...kind }) => ({
      ...kind,
      repository: {
        ...repository,
        findSecrets: async (page) =>
          (await repository.findSecrets({ ...page, limit: 10_000 })).filter(
            (each) => each.organizationId === organizationId,
          ),
      },
    }));
    const run = () =>
      reencryptSecrets({ kinds, secretBox: createSecretBox({ key, previousKeys: [oldKey] }) });
    expect(await run()).toEqual({ reencrypted: 1, unreadable: 1 });

    const onlyNew = createSecretBox({ key });
    expect(onlyNew.decrypt(await read(old), old.context)).toBe('my secret');
    expect(await read(lost)).toBe(lost.clientSecretEncrypted);
    expect(await read(current)).toBe(current.clientSecretEncrypted);
    expect(await run()).toEqual({ reencrypted: 0, unreadable: 1 });

    const stale = {
      id: old.id,
      from: old.clientSecretEncrypted,
      to: current.clientSecretEncrypted,
    };
    expect(await ssoConnections.replaceSecret(stale)).toBe(false);
  });
});
