import { randomUUID } from 'node:crypto';
import express from 'express';
import { jest } from '@jest/globals';
import request from 'supertest';
import { applicationAuthorizationService } from '../../../src/modules/authorization/application-authorization.service.js';
import { authorizationService } from '../../../src/modules/authorization/authorization.service.js';
import { PERMISSIONS } from '../../../src/modules/authorization/permissions.js';
import {
  createDenialRecorder,
  createRequireApplicationPermission,
  createRequirePermission,
} from '../../../src/modules/authorization/require-permission.js';
import { createTestApi } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const ALLOWED = { isAllowed: true, reason: null };
const NO_ACCESS = { isAllowed: false, reason: 'NO_ACCESS' };
const MISSING = { isAllowed: false, reason: 'MISSING_PERMISSION' };
const P = PERMISSIONS;
const ORDERS_READ = 'orders:read';

const authFor = ({ id: userId }) => Object.freeze({ userId });

/** An end user who may read orders in one application. */
async function createEndUserSetup() {
  const { organization, application, endUser } = await api.create.tenant();
  const context = { organizationId: organization.id, applicationId: application.id };
  const [role, permission] = await Promise.all([
    api.create.applicationRole(context),
    api.create.applicationPermission({ ...context, key: ORDERS_READ }),
  ]);
  await api.db.applicationRolePermission.create({
    data: { ...context, roleId: role.id, permissionId: permission.id },
  });
  await api.db.endUserRoleAssignment.create({
    data: { ...context, roleId: role.id, endUserId: endUser.id },
  });
  const owner = { ...context, endUserId: endUser.id };
  const evaluate = (changes = {}, wanted = ORDERS_READ) =>
    applicationAuthorizationService.evaluate(api.store, {
      endUser: { owner: { ...owner, ...changes } },
      permission: wanted,
    });
  return { organization, application, endUser, owner, role, evaluate };
}

describe('access of members', () => {
  const evaluate = (auth, organizationId, permission) =>
    authorizationService.evaluate(api.store, { auth, organizationId, permission });

  it('comes from all roles together, and only from them', async () => {
    const organization = await api.createOrganization();
    const { id } = organization;
    const { user, membershipId } = await organization.addMemberWith([P.MEMBERS_READ]);
    const roleId = await organization.createRole([P.END_USERS_READ]);
    await api.db.membershipRole.create({ data: { organizationId: id, membershipId, roleId } });
    const auth = authFor(user);
    expect(await evaluate(auth, id, P.MEMBERS_READ)).toEqual(ALLOWED);
    expect(await evaluate(auth, id, P.END_USERS_READ)).toEqual(ALLOWED);
    expect(await evaluate(auth, id, P.MEMBERS_UPDATE)).toEqual(MISSING);
  });

  it.each(['members:everything', '', '*', undefined, null, '__proto__'])(
    'does not include %j, even for owners',
    async (permission) => {
      const { id, owner } = await api.createOrganization();
      expect(await evaluate(authFor(owner), id, permission)).toEqual(MISSING);
    },
  );

  it('ignores anything else the principal claims', async () => {
    const organization = await api.createOrganization();
    const { user } = await organization.addMember('viewer');
    const auth = { ...authFor(user), roles: ['owner'], permissions: Object.values(P) };
    expect(await evaluate(auth, organization.id, P.MEMBERS_UPDATE)).toEqual(MISSING);
  });

  it('stays within one organization', async () => {
    const [own, other] = await Promise.all([api.createOrganization(), api.createOrganization()]);
    expect(await evaluate(authFor(own.owner), other.id, P.ORGANIZATIONS_READ)).toEqual(NO_ACCESS);
  });

  it('needs a principal and an organization', async () => {
    const { id, owner } = await api.createOrganization();
    const { owner: endUserOwner } = await createEndUserSetup();
    for (const auth of [undefined, null, {}, { userId: undefined }, { owner: endUserOwner }]) {
      expect(await evaluate(auth, id, P.ORGANIZATIONS_READ)).toEqual(NO_ACCESS);
    }
    expect(await evaluate(authFor(owner), undefined, P.ORGANIZATIONS_READ)).toEqual(NO_ACCESS);
  });

  it.each([
    ['membership', { status: 'SUSPENDED' }],
    ['user', { status: 'SUSPENDED' }],
    ['user', { deletedAt: new Date() }],
    ['organization', { status: 'SUSPENDED' }],
    ['organization', { deletedAt: new Date() }],
  ])('ends when the %s has %j', async (model, data) => {
    const { id, owner, ownerMembershipId } = await api.createOrganization();
    const ids = { membership: ownerMembershipId, user: owner.id, organization: id };
    await api.db[model].update({ where: { id: ids[model] }, data });
    expect(await evaluate(authFor(owner), id, P.ORGANIZATIONS_READ)).toEqual(NO_ACCESS);
  });

  it('is loaded once for a request, but again for every change', async () => {
    const organization = await api.createOrganization();
    const { user, membershipId } = await organization.addMember('viewer');
    const findActiveAccess = jest.fn(api.store.memberships.findActiveAccess);
    const store = { ...api.store, memberships: { ...api.store.memberships, findActiveAccess } };
    const wanted = { organizationId: organization.id, permission: P.MEMBERS_READ };
    const auth = authFor(user);

    await authorizationService.authorize(store, { auth, ...wanted });
    await authorizationService.authorize(store, { auth, ...wanted });
    expect(findActiveAccess).toHaveBeenCalledTimes(1);

    await api.db.membershipRole.deleteMany({ where: { membershipId } });
    for (const method of ['authorizeChange', 'authorizeDataChange']) {
      await expect(
        api.store.transaction((tx) => authorizationService[method](tx, { auth, ...wanted })),
      ).rejects.toMatchObject({ statusCode: 403 });
    }
    // The next request, which has a principal of its own.
    await expect(
      authorizationService.authorize(store, { auth: authFor(user), ...wanted }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('is remembered for each organization separately', async () => {
    const [own, other] = await Promise.all([api.createOrganization(), api.createOrganization()]);
    const auth = authFor(own.owner);
    const permission = P.ORGANIZATIONS_READ;
    await authorizationService.authorize(api.store, { auth, organizationId: own.id, permission });
    await expect(
      authorizationService.authorize(api.store, { auth, organizationId: other.id, permission }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('access of end users', () => {
  it('comes from their roles in the application', async () => {
    const { evaluate } = await createEndUserSetup();
    expect(await evaluate()).toEqual(ALLOWED);
    expect(await evaluate({}, 'orders:refund')).toEqual(MISSING);
    expect(await evaluate({}, null)).toEqual(MISSING);
  });

  it('stays within one application and organization', async () => {
    const { evaluate, owner } = await createEndUserSetup();
    const other = await createEndUserSetup();
    const sibling = await api.create.application({ organizationId: owner.organizationId });
    expect(await evaluate({ applicationId: sibling.id })).toEqual(MISSING);
    expect(await evaluate({ applicationId: other.owner.applicationId })).toEqual(NO_ACCESS);
    expect(await evaluate({ organizationId: other.owner.organizationId })).toEqual(NO_ACCESS);
    expect(await evaluate({ endUserId: other.owner.endUserId })).toEqual(NO_ACCESS);
    expect(await evaluate({ endUserId: randomUUID() })).toEqual(NO_ACCESS);
  });

  it('needs a complete principal, which a member does not have', async () => {
    const { evaluate, organization } = await createEndUserSetup();
    for (const key of ['organizationId', 'applicationId', 'endUserId']) {
      expect(await evaluate({ [key]: undefined })).toEqual(NO_ACCESS);
    }
    const user = await api.create.user();
    await api.create.membership({ userId: user.id, organizationId: organization.id });
    for (const endUser of [undefined, {}, authFor(user)]) {
      const wanted = { endUser, permission: ORDERS_READ };
      expect(await applicationAuthorizationService.evaluate(api.store, wanted)).toEqual(NO_ACCESS);
    }
    expect(await evaluate({ endUserId: user.id })).toEqual(NO_ACCESS);
  });

  it.each([
    ['endUser', { status: 'SUSPENDED' }],
    ['endUser', { deletedAt: new Date() }],
    ['application', { status: 'DISABLED' }],
    ['application', { applicationType: 'MACHINE_TO_MACHINE' }],
    ['organization', { status: 'SUSPENDED' }],
    ['organization', { deletedAt: new Date() }],
  ])('ends when the %s has %j', async (model, data) => {
    const { evaluate, ...records } = await createEndUserSetup();
    await api.db[model].update({ where: { id: records[model].id }, data });
    expect(await evaluate()).toEqual(NO_ACCESS);
  });
});

describe('route guards', () => {
  /** A route with only a guard, so that no service can refuse instead of it. */
  function createGuardedApp(principal, guard) {
    const app = express();
    app.get('/:organizationId', (req, _res, next) => {
      Object.assign(req, principal, { valid: { params: req.params } });
      next();
    });
    app.get('/:organizationId', guard, (_req, res) => res.sendStatus(204));
    app.use((err, _req, res, _next) => res.sendStatus(err.statusCode ?? 500));
    return async (organizationId) => (await request(app).get(`/${organizationId}`)).status;
  }

  it('let members through only with the permission', async () => {
    const organization = await api.createOrganization();
    const { user } = await organization.addMember('viewer');
    const requirePermission = createRequirePermission({
      store: api.store,
      authorization: authorizationService,
    });
    const get = (auth, permission) =>
      createGuardedApp({ auth }, requirePermission(permission))(organization.id);

    expect(await get(authFor(user), P.MEMBERS_READ)).toBe(204);
    expect(await get(authFor(user), P.MEMBERS_UPDATE)).toBe(403);
    expect(await get(authFor(await api.create.user()), P.MEMBERS_READ)).toBe(404);
    expect(await get(undefined, P.MEMBERS_READ)).toBe(404);
    expect(() => requirePermission('members:raed')).toThrow('Unknown permission');
    expect(() => requirePermission(undefined)).toThrow('Unknown permission');
  });

  it('let end users through only with the permission', async () => {
    const { owner } = await createEndUserSetup();
    const requireApplicationPermission = createRequireApplicationPermission({
      store: api.store,
      applicationAuthorization: applicationAuthorizationService,
    });
    const get = (principal, permission) =>
      createGuardedApp(principal, requireApplicationPermission(permission))(owner.organizationId);

    expect(await get({ endUser: { owner } }, ORDERS_READ)).toBe(204);
    expect(await get({ endUser: { owner } }, 'orders:refund')).toBe(403);
    // Not signed in as an end user, so this is about authentication.
    expect(await get({}, ORDERS_READ)).toBe(401);
    expect(await get({ auth: { userId: randomUUID() } }, ORDERS_READ)).toBe(401);
  });

  it('still refuse when the refusal cannot be recorded', async () => {
    const failure = new Error('Database is down');
    const logger = { error: jest.fn() };
    const recorder = createDenialRecorder({
      store: { auditEvents: { record: () => Promise.reject(failure) } },
      logger,
    });
    const refusal = Object.assign(new Error('Refused'), { denial: {} });
    const next = jest.fn();
    await recorder(refusal, { method: 'DELETE' }, {}, next);
    expect(next).toHaveBeenCalledWith(refusal);
    expect(logger.error).toHaveBeenCalledWith({ err: failure }, expect.any(String));
  });
});
