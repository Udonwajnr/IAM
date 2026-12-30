import { createDatabase } from '../../../src/infrastructure/database.js';
import { createFixtures, randomHash } from '../support/fixtures.js';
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

const contextOf = ({ organization, application }) => ({
  organizationId: organization.id,
  applicationId: application.id,
});
const ownerOf = (tenant) => ({ ...contextOf(tenant), endUserId: tenant.endUser.id });

describe('OAuth settings of an application', () => {
  it.each([
    [{ applicationType: 'WEB', tokenEndpointAuthMethod: 'NONE' }, 'token_endpoint_auth_method'],
    [
      { applicationType: 'SPA', tokenEndpointAuthMethod: 'CLIENT_SECRET_POST' },
      'token_endpoint_auth_method',
    ],
    [{ applicationType: 'MACHINE_TO_MACHINE', grantTypes: ['AUTHORIZATION_CODE'] }, 'grant_types'],
    [{ grantTypes: ['REFRESH_TOKEN'] }, 'grant_types'],
    [
      {
        previousClientSecretHash: 'raw',
        clientSecretHash: randomHash(),
        previousClientSecretExpiresAt: new Date(),
      },
      'previous_client_secret_hash',
    ],
    [
      { previousClientSecretHash: randomHash(), clientSecretHash: randomHash() },
      'previous_client_secret',
    ],
    [
      { previousClientSecretHash: randomHash(), previousClientSecretExpiresAt: new Date() },
      'previous_client_secret',
    ],
  ])('refuses %j', async (overrides, constraint) => {
    const { id: organizationId } = await create.organization();
    await expectCheckViolation(
      create.application({ organizationId, ...overrides }),
      `applications_${constraint}_check`,
    );
  });
});

describe('types of sessions', () => {
  it.each([
    [{ type: 'BROWSER' }, 'end_user_sessions_type_check'],
    [{ type: 'OAUTH', browserTokenHash: randomHash() }, 'end_user_sessions_type_check'],
    [{ type: 'DIRECT', scopes: ['orders:read'] }, 'end_user_sessions_type_check'],
    [{ type: 'BROWSER', browserTokenHash: 'raw' }, 'end_user_sessions_browser_token_hash_check'],
  ])('refuses %j', async (overrides, constraint) => {
    const owner = ownerOf(await create.tenant());
    await expectCheckViolation(create.endUserSession({ ...owner, ...overrides }), constraint);
  });

  it('keeps cookies unique', async () => {
    const owner = ownerOf(await create.tenant());
    const session = { ...owner, type: 'BROWSER', browserTokenHash: randomHash() };
    await create.endUserSession(session);
    await expectUniqueViolation(
      create.endUserSession(session),
      'end_user_sessions_browser_token_hash_key',
    );
  });
});

describe('scopes', () => {
  it('are unique in an application, and have the form resource:action', async () => {
    const context = contextOf(await create.tenant());
    await create.oauthScope({ ...context, key: 'orders:read' });
    await expectUniqueViolation(
      create.oauthScope({ ...context, key: 'orders:read' }),
      'oauth_scopes_application_id_key_key',
    );
    await expectCheckViolation(
      create.oauthScope({ ...context, key: 'address' }),
      'oauth_scopes_key_check',
    );
  });

  it('cannot use an application or permission of someone else', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    const permission = await create.applicationPermission(contextOf(b));
    await expectForeignKeyViolation(
      create.oauthScope({ ...contextOf(a), permissionId: permission.id }),
      'oauth_scopes_permission_fkey',
    );
    await expectForeignKeyViolation(
      create.oauthScope({ ...contextOf(a), applicationId: b.application.id }),
      'oauth_scopes_organization_id_application_id_fkey',
    );
  });
});

describe('consents', () => {
  it('exist once for an end user and application', async () => {
    const owner = ownerOf(await create.tenant());
    await create.oauthConsent(owner);
    await expectUniqueViolation(
      create.oauthConsent(owner),
      'oauth_consents_end_user_id_application_id_key',
    );
  });

  it('cannot cross organizations, or hold the scope of another application', async () => {
    const [a, b] = await Promise.all([create.tenant(), create.tenant()]);
    await expect(
      create.oauthConsent({ ...ownerOf(a), endUserId: b.endUser.id }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      create.oauthConsent({ ...ownerOf(a), applicationId: b.application.id }),
    ).rejects.toMatchObject({ code: 'P2003' });

    const neighbor = await create.application({ organizationId: a.organization.id });
    const scope = await create.oauthScope({ ...contextOf(a), applicationId: neighbor.id });
    const consent = await create.oauthConsent(ownerOf(a));
    await expectForeignKeyViolation(
      db.oAuthConsentScope.create({
        data: { ...contextOf(a), consentId: consent.id, scopeId: scope.id },
      }),
      'oauth_consent_scopes_scope_fkey',
    );
  });
});

it('links a session only to a code that was used', async () => {
  const owner = ownerOf(await create.tenant());
  const session = await create.endUserSession({ ...owner, type: 'OAUTH' });
  await expectCheckViolation(
    create.authorizationCode({ ...owner, sessionId: session.id }),
    'oauth_authorization_codes_session_id_check',
  );
});
