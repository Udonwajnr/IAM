import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import request from 'supertest';
import { PERMISSIONS } from '../../../src/modules/authorization/permissions.js';
import { createLogger } from '../../../src/lib/logger.js';
import { createOpenApiDocument } from '../../../src/openapi/document.js';
import { createCertificate } from '../../support/certificates.js';
import { createTestApi } from '../support/test-api.js';

const { certificate } = createCertificate();

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const document = createOpenApiDocument();
const PREFIX = '/api/v1';

/** Every documented operation below /api/v1. */
const allOperations = Object.entries(document.paths)
  .filter(([path]) => path.startsWith(PREFIX))
  .flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, { operationId, responses, security, ...rest }]) => ({
      operationId,
      permission: rest['x-required-permission'],
      security,
      method,
      path: path.slice(PREFIX.length),
      responses,
    })),
  );

/** Those for administrative users, which do not declare their own security. */
const operations = allOperations.filter(({ security }) => !security);
const otherOperations = allOperations.filter(({ security }) => security);

/** Operations on one organization, with a valid body for each that needs one. */
const organizationOperations = operations.filter(({ path }) => path.includes('{organizationId}'));
const bodies = {
  updateOrganization: () => ({ name: 'Taken over' }),
  updateMember: () => ({ status: 'SUSPENDED' }),
  createInvitation: ({ offeredRoleId }) => ({
    email: `${randomUUID()}@example.com`,
    roleIds: [offeredRoleId],
  }),
  createEndUser: () => ({ email: `${randomUUID()}@customer.example` }),
  updateEndUser: () => ({ name: 'Taken over' }),
  createRole: () => ({ key: `r-${randomUUID()}`, name: 'New' }),
  updateRole: () => ({ name: 'Taken over' }),
  replaceRolePermissions: () => ({ permissionIds: [] }),
  assignMemberRole: ({ unusedRoleId }) => ({ roleId: unusedRoleId }),
  createApplicationRole: () => ({ key: `r-${randomUUID()}`, name: 'New' }),
  updateApplicationRole: () => ({ name: 'Taken over' }),
  replaceApplicationRolePermissions: ({ applicationPermissionId }) => ({
    permissionIds: [applicationPermissionId],
  }),
  createApplicationPermission: () => ({
    key: `orders:${randomUUID().replace(/^./, 'a')}`,
    name: 'New',
  }),
  updateApplicationPermission: () => ({ name: 'Taken over' }),
  assignEndUserRole: ({ unusedApplicationRoleId }) => ({ roleId: unusedApplicationRoleId }),
  updateApplication: () => ({ name: 'Taken over' }),
  createApplication: () => ({ name: 'New', applicationType: 'WEB' }),
  updateApplicationOAuth: () => ({ grantTypes: ['AUTHORIZATION_CODE'] }),
  createClientSecret: () => ({}),
  createScope: () => ({ key: `orders:${randomUUID().replace(/^./, 'a')}`, description: 'New' }),
  updateScope: () => ({ description: 'Taken over' }),
  createPolicy: () => ({
    domain: 'CONTROL_PLANE',
    key: `p-${randomUUID()}`,
    name: 'New',
    action: 'applications:update',
    effect: 'ALLOW',
    condition: null,
  }),
  validatePolicy: () => ({
    domain: 'CONTROL_PLANE',
    action: 'applications:update',
    effect: 'ALLOW',
    condition: null,
  }),
  evaluatePolicies: ({ membershipId, applicationId }) => ({
    domain: 'CONTROL_PLANE',
    membershipId,
    action: 'applications:update',
    resourceId: applicationId,
  }),
  updatePolicy: () => ({ name: 'Taken over' }),
  createSsoConnection: () => ({ name: `Corp ${randomUUID()}`, oidc: {} }),
  updateSsoConnection: () => ({ name: `Taken over ${randomUUID()}` }),
  updateSsoPolicy: ({ connectionId }) => ({ defaultConnectionId: connectionId }),
  replaceMfaPolicy: () => ({
    members: { requirement: 'OPTIONAL' },
    endUsers: { requirement: 'REQUIRED' },
  }),
  replaceApplicationMfaPolicy: () => ({ endUsers: { requirement: 'REQUIRED' } }),
  createDomain: () => ({ domain: `${randomUUID()}.example` }),
  updateDomain: ({ connectionId }) => ({ ssoConnectionId: connectionId }),
  addEndUserIdentity: () => ({ provider: 'google', providerSubject: randomUUID() }),
};

/** The meaning of a role ID depends on what comes before it in the path. */
function roleIdIn(path, target) {
  if (path.includes('/end-users/')) return target.applicationRoleId;
  if (path.includes('/applications/')) return target.unusedApplicationRoleId;
  return path.includes('/members/') ? target.extraRoleId : target.unusedRoleId;
}

function call(user, { operationId, method, path }, target) {
  const url = path
    .replace('{applicationId}', target.applicationId)
    .replace(
      '{policyId}',
      operationId === 'disablePolicy' ? target.activePolicyId : target.policyId,
    )
    .replace('{permissionId}', target.applicationPermissionId)
    .replace('{roleId}', roleIdIn(path, target))
    .replace('{organizationId}', target.id)
    .replace('{membershipId}', target.membershipId)
    .replace('{invitationId}', target.invitationId)
    .replace(
      '{endUserId}',
      operationId === 'reactivateEndUser' ? target.suspendedEndUserId : target.endUserId,
    )
    .replace('{identityId}', target.identityId)
    .replace('{connectionId}', target.connectionId)
    .replace('{domainId}', target.domainId)
    .replace('{scopeId}', target.scopeId)
    .replace('{consentId}', target.consentId)
    .replace('{sessionId}', target.sessionId)
    .replace('{eventId}', target.eventId)
    .replace('{alertId}', target.alertId);
  return api.as(user)[method](url, bodies[operationId]?.(target));
}

/**
 * An organization with one record of each kind. The roles of the member and of
 * the invitation are empty, so managing them needs no permission besides the
 * one of the operation.
 */
async function createTarget({ operationId } = {}) {
  const organization = await api.createOrganization();
  const { membershipId, roleId: offeredRoleId } = await organization.addMemberWith([]);
  const [extraRoleId, unusedRoleId] = [
    await organization.createRole(),
    await organization.createRole(),
  ];
  await api.db.membershipRole.create({
    data: { organizationId: organization.id, membershipId, roleId: extraRoleId },
  });
  const invitation = await api.as(organization.owner).post(`${organization.path}/invitations`, {
    email: `${randomUUID()}@example.com`,
    roleIds: [offeredRoleId],
  });
  await api.db.invitation.update({
    where: { id: invitation.body.id },
    data: { lastSentAt: new Date(Date.now() - 120_000) },
  });
  const organizationId = organization.id;
  const [endUser, suspendedEndUser] = await Promise.all([
    api.create.endUser({ organizationId }),
    api.create.endUser({ organizationId, status: 'SUSPENDED' }),
  ]);
  const identity = await api.create.endUserIdentity({ organizationId, endUserId: endUser.id });
  // Disabled, because an organization with active ones cannot be deactivated.
  // An application that is updated must be active.
  const { id: applicationId } = await api.create.application({
    organizationId,
    status: operationId === 'updateApplication' ? 'ACTIVE' : 'DISABLED',
  });
  const policyInput = { organizationId, userId: organization.owner.id };
  const [policy, activePolicy] = await Promise.all([
    api.create.policy({ ...policyInput, status: 'DRAFT' }),
    api.create.policy(policyInput),
  ]);
  const context = { organizationId, applicationId };
  const [applicationRole, unusedApplicationRole, applicationPermission] = await Promise.all([
    api.create.applicationRole(context),
    api.create.applicationRole(context),
    api.create.applicationPermission(context),
  ]);
  await api.db.endUserRoleAssignment.create({
    data: { ...context, endUserId: endUser.id, roleId: applicationRole.id },
  });
  const { id: userId } = organization.owner;
  const [connection, domain] = await Promise.all([
    api.create.ssoConnection({
      organizationId,
      userId,
      protocol: 'SAML',
      status: 'DISABLED',
      issuer: 'https://idp.example/saml',
      // Answers nothing, which is no reason to refuse it.
      ssoUrl: 'http://127.0.0.1:1/sso',
      signingCertificates: [certificate],
    }),
    api.create.domain({
      organizationId,
      userId,
      verifiedAt: operationId === 'verifyDomain' ? null : new Date(),
    }),
  ]);
  api.dns.set(`_identityhub-challenge.${domain.domain}`, [
    [`identityhub-domain-verification=${domain.verificationToken}`],
  ]);
  const scope = await api.create.oauthScope(context);
  const consent = await api.create.oauthConsent({ ...context, endUserId: endUser.id });
  const { id: sessionId } = await api.create.endUserSession({ ...context, endUserId: endUser.id });
  const event = await api.db.auditEvent.findFirst({ where: { organizationId } });
  const alert = await api.create.securityAlert({ organizationId, lastEventId: event.id });
  return {
    ...organization,
    sessionId,
    eventId: event.id,
    alertId: alert.id,
    connectionId: connection.id,
    domainId: domain.id,
    scopeId: scope.id,
    consentId: consent.id,
    offeredRoleId,
    extraRoleId,
    unusedRoleId,
    policyId: policy.id,
    activePolicyId: activePolicy.id,
    applicationId,
    applicationRoleId: applicationRole.id,
    unusedApplicationRoleId: unusedApplicationRole.id,
    applicationPermissionId: applicationPermission.id,
    membershipId,
    invitationId: invitation.body.id,
    endUserId: endUser.id,
    suspendedEndUserId: suspendedEndUser.id,
    identityId: identity.id,
  };
}

describe.each(operations)('$operationId', ({ method, path }) => {
  it('rejects requests without a verified identity', async () => {
    // Placeholders are left in place: authentication comes before validation.
    const res = await api.as(null)[method](path);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    expect(res.headers['www-authenticate']).toBe('Bearer');
  });
});

describe('operations outside the administrative API', () => {
  // A new one must be added here on purpose. authentication.test.js,
  // end-user-authentication.test.js and sessions.test.js cover what they allow.
  it('are exactly these', () => {
    const access = otherOperations.map(({ operationId, security }) => [
      operationId,
      security.length === 0 ? 'public' : Object.keys(security[0])[0],
    ]);
    expect(Object.fromEntries(access)).toEqual({
      login: 'public',
      registerEndUser: 'public',
      loginEndUser: 'public',
      refreshTokens: 'public',
      verifyMfaChallenge: 'public',
      startMfaSetup: 'public',
      completeMfaSetup: 'public',
      refreshEndUserTokens: 'public',
      verifyEndUserMfaChallenge: 'public',
      startEndUserMfaSetup: 'public',
      completeEndUserMfaSetup: 'public',
      startEndUserMfaStepUp: 'endUserToken',
      verifyEndUserMfaStepUp: 'endUserToken',
      listEndUserMfaFactors: 'endUserToken',
      deleteEndUserMfaFactor: 'endUserToken',
      enrollEndUserMfa: 'endUserToken',
      confirmEndUserMfa: 'endUserToken',
      regenerateEndUserMfaRecoveryCodes: 'endUserToken',
      disableEndUserMfa: 'endUserToken',
      getAuthenticatedEndUser: 'endUserToken',
      getOwnEndUserPermissions: 'endUserToken',
      getEndUserProfile: 'endUserToken',
      getOwnConsent: 'endUserToken',
      revokeOwnConsent: 'endUserToken',
      logoutEndUser: 'endUserToken',
      listOwnEndUserSessions: 'endUserToken',
      revokeOwnEndUserSession: 'endUserToken',
      revokeAllOwnEndUserSessions: 'endUserToken',
    });
  });
});

describe.each(operations)('$operationId', ({ method, path }) => {
  it('rejects the token of an end user', async () => {
    const { endUser, organization, application } = await api.create.tenant();
    const accessToken = await api.tokenForEndUser({
      endUserId: endUser.id,
      organizationId: organization.id,
      applicationId: application.id,
    });
    const url = path.replace('{organizationId}', organization.id);
    expect((await api.withToken(accessToken)[method](url)).status).toBe(401);
  });
});

describe('identity', () => {
  it.each([
    ['unknown', async () => ({ id: randomUUID() })],
    ['suspended', () => api.create.user({ status: 'SUSPENDED' })],
    ['deleted', () => api.create.user({ deletedAt: new Date() })],
    // The two kinds of user never share an ID, so one cannot act as the other.
    ['end', async () => (await api.create.tenant()).endUser],
  ])('rejects an %s user', async (_case, getUser) => {
    expect((await api.as(await getUser()).get('/organizations')).status).toBe(401);
  });
});

describe.each(organizationOperations)('$operationId across tenants', (operation) => {
  it('answers 404 to an owner of another organization, and to a suspended owner', async () => {
    const [target, other] = await Promise.all([createTarget(operation), api.createOrganization()]);
    const suspended = await target.addMember('owner', { status: 'SUSPENDED' });
    const eventsBefore = await api.auditEvents(target.id);

    expect((await call(other.owner, operation, target)).status).toBe(404);
    expect((await call(suspended.user, operation, target)).status).toBe(404);

    expect(await api.auditEvents(target.id)).toHaveLength(eventsBefore.length);
  });
});

describe('records of another tenant named in a path the caller may use', () => {
  it.each(
    organizationOperations.filter(({ path }) =>
      /membershipId|invitationId|endUserId|roleId|applicationId|policyId|connectionId|domainId|eventId|alertId/.test(
        path,
      ),
    ),
  )('$operationId answers 404', async (operation) => {
    const [target, own] = await Promise.all([createTarget(operation), createTarget(operation)]);
    // The caller's own organization ID, with records of the target.
    const mixed = {
      ...target,
      id: own.id,
    };
    expect((await call(own.owner, operation, mixed)).status).toBe(404);
  });
});

describe('role permissions', () => {
  const MEMBER_MAY = [
    'getOrganization',
    'listMembers',
    'getMember',
    'listMemberRoles',
    'listPermissions',
    'listRoles',
    'getRole',
    'listRolePermissions',
    'getStatistics',
    'getAuthenticationSettings',
  ];
  const ALL = Object.values(PERMISSIONS);

  it('are documented for every operation on an organization, and all used', () => {
    expect(new Set(organizationOperations.map(({ permission }) => permission))).toEqual(
      new Set(ALL),
    );
  });

  it.each(organizationOperations)('$operationId needs only $permission', async (operation) => {
    const target = await createTarget(operation);
    const { user } = await target.addMemberWith([operation.permission]);
    expect((await call(user, operation, target)).status).toBeLessThan(300);
  });

  it.each(organizationOperations)('$operationId needs $permission', async (operation) => {
    const target = await createTarget(operation);
    const { user } = await target.addMemberWith(ALL.filter((key) => key !== operation.permission));
    const res = await call(user, operation, target);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it.each(organizationOperations)('$operationId as a viewer', async (operation) => {
    const target = await createTarget(operation);
    const { user } = await target.addMember('viewer');
    const { status } = await call(user, operation, target);
    expect(status).toBe(MEMBER_MAY.includes(operation.operationId) ? 200 : 403);
  });

  it.each(organizationOperations)('$operationId as an owner', async (operation) => {
    const target = await createTarget(operation);
    const { status } = await call(target.owner, operation, target);
    expect(status).toBeLessThan(300);
    // The documented success status is the real one.
    expect(Object.keys(operation.responses)).toContain(String(status));
  });
});

describe('API description', () => {
  it('covers every route', () => {
    const countRoutes = (router) =>
      router.stack.reduce((total, layer) => {
        if (layer.route) return total + Object.keys(layer.route.methods).length;
        return total + (layer.handle.stack ? countRoutes(layer.handle) : 0);
      }, 0);
    const documented = Object.values(document.paths).flatMap((methods) => Object.keys(methods));
    // The description itself is the one route it does not list.
    expect(countRoutes(api.app.router)).toBe(documented.length + 1);
  });

  it('is served as JSON', async () => {
    const res = await request(api.app).get('/api/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
  });
});

it('keeps invitation tokens out of the logs', async () => {
  let output = '';
  const destination = new Writable({
    write(chunk, _encoding, done) {
      output += chunk;
      done();
    },
  });
  const logged = await createTestApi({ logger: createLogger({ level: 'trace' }, destination) });
  try {
    const { path, owner, roleIds } = await logged.createOrganization();
    const email = `${randomUUID()}@example.com`;
    const user = await logged.create.user({
      email,
      normalizedEmail: email,
      emailVerifiedAt: new Date(),
    });
    logged.outbox.failNext = true;
    const first = await logged
      .as(owner)
      .post(`${path}/invitations`, { email, roleIds: [roleIds.viewer] });
    await logged.db.invitation.update({
      where: { id: first.body.id },
      data: { lastSentAt: new Date(Date.now() - 120_000) },
    });
    await logged.as(owner).post(`${path}/invitations/${first.body.id}/resend`);
    const token = logged.outbox.lastTokenFor(email);
    const res = await logged.as(user).post(`/INVITATIONS/${token}/accept`);

    expect(res.status).toBe(200);
    expect(output).toContain('Invitation could not be delivered');
    expect(output).toContain('/INVITATIONS/[redacted]/accept');
    expect(output).not.toContain(token);
  } finally {
    await logged.close();
  }
});
