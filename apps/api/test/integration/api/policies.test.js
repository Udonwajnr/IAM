import { randomUUID } from 'node:crypto';
import { PERMISSIONS } from '../../../src/modules/authorization/permissions.js';
import {
  evaluationResponse,
  policyOperationsResponse,
  policyPageResponse,
  policyResponse,
  policyVersionPageResponse,
} from '../../../src/modules/policies/policy.schemas.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const P = PERMISSIONS;
const expectError = (res, status, code) => {
  expect(res.body.error?.code).toBe(code);
  expect(res.status).toBe(status);
};
const isDeveloper = { attribute: 'subject.roles', operator: 'contains', value: 'developer' };
const nameIs = (value) => ({ attribute: 'resource.name', operator: 'eq', value });
const teamIsOwn = {
  attribute: 'resource.metadata.team',
  operator: 'eq',
  valueFrom: 'subject.metadata.team',
};

async function createSetup() {
  const organization = await api.createOrganization();
  const application = await api.create.application({ organizationId: organization.id });
  const as = api.as(organization.owner);
  const path = `${organization.path}/policies`;
  const applicationPath = `${organization.path}/applications/${application.id}`;
  const create = (body = {}) =>
    as.post(path, {
      domain: 'CONTROL_PLANE',
      key: `p-${randomUUID()}`,
      name: 'Policy',
      action: P.APPLICATIONS_UPDATE,
      effect: 'ALLOW',
      condition: null,
      ...body,
    });
  return {
    organization,
    application,
    as,
    path,
    create,
    applicationPath,
    /** Creates and activates a policy, and returns its path. */
    async enforce(body) {
      const created = await create(body);
      if (created.status !== 201) throw new Error(created.text);
      const url = `${path}/${created.body.id}`;
      const activated = await as.post(`${url}/activate`);
      if (activated.status !== 200) throw new Error(activated.text);
      return url;
    },
    rename: async (user = organization.owner, name = randomUUID()) =>
      (await api.as(user).patch(applicationPath, { name })).status,
  };
}

describe('lifecycle', () => {
  it('goes from draft to active versions, with history and an audit trail', async () => {
    const { as, path, create, rename, organization } = await createSetup();
    const created = await create({ key: 'rename', condition: nameIs('Portal') });
    expect(created.status).toBe(201);
    const policy = policyResponse.parse(created.body);
    expect(created.headers.location).toBe(`/api/v1${path}/${policy.id}`);
    expect(policy).toMatchObject({
      status: 'DRAFT',
      revision: 1,
      activeVersion: null,
      resourceType: 'application',
      createdByUserId: organization.owner.id,
    });
    const url = `${path}/${policy.id}`;
    expect(await rename()).toBe(403);

    const active = (await as.post(`${url}/activate`)).body;
    expect(active).toMatchObject({
      status: 'ACTIVE',
      activeVersion: { version: 1, effect: 'ALLOW', condition: nameIs('Portal') },
    });
    expect(await rename(undefined, 'Portal')).toBe(200);

    // The draft changes. Decisions do not.
    const edited = (await as.patch(url, { effect: 'DENY', condition: null })).body;
    expect(edited).toMatchObject({
      status: 'ACTIVE',
      effect: 'DENY',
      condition: null,
      revision: 2,
      activeVersion: { version: 1, effect: 'ALLOW' },
    });
    expect(await rename(undefined, 'Portal')).toBe(200);

    expect((await as.post(`${url}/activate`)).body.activeVersion).toEqual({
      version: 2,
      effect: 'DENY',
      condition: null,
    });
    expect(await rename(undefined, 'Portal')).toBe(403);

    const disabled = (await as.post(`${url}/disable`)).body;
    expect(disabled).toMatchObject({ status: 'DISABLED', activeVersion: null });
    // The same draft again is the same version.
    expect((await as.post(`${url}/activate`)).body.activeVersion.version).toBe(2);
    await as.post(`${url}/disable`);

    const versions = policyVersionPageResponse.parse((await as.get(`${url}/versions`)).body);
    expect(versions.data.map(({ version, effect }) => [version, effect])).toEqual([
      [2, 'DENY'],
      [1, 'ALLOW'],
    ]);
    expect(versions.data[1].condition).toEqual(nameIs('Portal'));

    expect((await as.delete(url)).status).toBe(204);
    expect((await as.get(url)).status).toBe(404);
    expect(await api.db.authorizationPolicyVersion.count({ where: { policyId: policy.id } })).toBe(
      2,
    );

    const events = await api.db.auditEvent.findMany({
      where: { organizationId: organization.id, resourceId: policy.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(events.map(({ eventType }) => eventType.replace('policy.', ''))).toEqual([
      'created',
      'activated',
      'updated',
      'activated',
      'disabled',
      'activated',
      'disabled',
      'deleted',
    ]);
    expect(events[2].metadata).toMatchObject({
      key: 'rename',
      changedFields: ['effect', 'condition'],
    });
    expect(events[3].metadata).toMatchObject({ version: 2, replacedVersion: 1 });
    expect(JSON.stringify(events)).not.toContain('Portal');
  });

  it('refuses steps that make no sense', async () => {
    const { as, path, create, enforce } = await createSetup();
    const draft = `${path}/${(await create()).body.id}`;
    expectError(await as.post(`${draft}/disable`), 409, 'INVALID_STATUS_CHANGE');
    const active = await enforce();
    expectError(await as.delete(active), 409, 'POLICY_ACTIVE');
  });

  it('changes and records nothing when repeated', async () => {
    const { as, enforce, organization } = await createSetup();
    const url = await enforce();
    const before = await api.auditEvents(organization.id);
    const { body } = await as.get(url);
    expect((await as.post(`${url}/activate`)).body).toEqual(body);
    expect((await as.patch(url, { name: 'Policy' })).body).toEqual(body);
    expect(await api.auditEvents(organization.id)).toHaveLength(before.length);
  });

  it('records which fields changed, never their values', async () => {
    const { as, path, create, organization } = await createSetup();
    const url = `${path}/${(await create({ condition: nameIs('Before') })).body.id}`;
    await as.patch(url, { condition: nameIs('Afterwards'), description: 'About a person' });
    const [event] = await api.auditEvents(organization.id, 'policy.updated');
    expect(event.metadata.changedFields.sort()).toEqual(['condition', 'description']);
    expect(JSON.stringify(event)).not.toMatch(/Before|Afterwards|About a person/);
  });

  it('does not activate or overwrite a draft that has changed since', async () => {
    const { as, path, create } = await createSetup();
    const url = `${path}/${(await create()).body.id}`;
    await as.patch(url, { condition: isDeveloper });
    const seen = { expectedRevision: 1 };
    expectError(await as.post(`${url}/activate`, seen), 409, 'POLICY_CHANGED');
    expectError(await as.patch(url, { name: 'x', ...seen }), 409, 'POLICY_CHANGED');
    expect((await as.post(`${url}/activate`, { expectedRevision: 2 })).status).toBe(200);
  });

  it('makes one version when activated twice at once', async () => {
    const { as, path, create } = await createSetup();
    const { id } = (await create()).body;
    const activate = () => as.post(`${path}/${id}/activate`);
    expect(statusesOf(await Promise.all([activate(), activate(), activate()]))).toEqual([
      200, 200, 200,
    ]);
    expect(await api.db.authorizationPolicyVersion.count({ where: { policyId: id } })).toBe(1);
  });
});

describe('what can be stored', () => {
  it.each([
    ['an unsupported operator', { condition: { ...isDeveloper, operator: 'matches' } }],
    ['an unknown attribute', { condition: { ...isDeveloper, attribute: 'subject.email' } }],
    ['a value of the wrong type', { condition: nameIs(5) }],
    ['a condition left out', { condition: undefined }],
    ['an action policies cannot control', { action: 'members:update' }],
    ['the management of policies', { action: 'policies:activate' }],
    ['a data-plane action for members', { action: 'profiles:read' }],
    ['an ALLOW without effect', { action: 'end-users:delete' }],
    ['an application for members', { applicationId: randomUUID() }],
    ['a data-plane policy without application', { domain: 'DATA_PLANE', action: 'profiles:read' }],
    ['a status', { status: 'ACTIVE' }],
    ['a version', { activeVersionId: randomUUID() }],
  ])('excludes %s', async (_case, body) => {
    const { as, path, create } = await createSetup();
    expectError(await create(body), 400, 'VALIDATION_FAILED');
    expect((await as.get(path)).body.data).toEqual([]);
  });

  it('excludes a control-plane action in a data-plane policy, and foreign applications', async () => {
    const [own, other] = await Promise.all([createSetup(), createSetup()]);
    const body = { domain: 'DATA_PLANE', applicationId: own.application.id };
    expectError(await own.create(body), 400, 'VALIDATION_FAILED');
    const foreign = { ...body, applicationId: other.application.id, action: 'profiles:read' };
    expectError(await own.create(foreign), 400, 'INVALID_APPLICATION');
  });

  it('says where every problem is, also without storing anything', async () => {
    const { as, path, organization } = await createSetup();
    const condition = { all: [nameIs(5), { ...isDeveloper, operator: 'matches' }] };
    const rule = {
      domain: 'CONTROL_PLANE',
      action: P.APPLICATIONS_UPDATE,
      effect: 'ALLOW',
      condition,
    };
    const res = await as.post(`${path}/validate`, rule);
    expect(res.status).toBe(200);
    expect(res.body.isValid).toBe(false);
    expect(res.body.issues.map((issue) => issue.path)).toEqual([
      'condition.all.0.value',
      'condition.all.1.operator',
    ]);
    const valid = await as.post(`${path}/validate`, { ...rule, condition: null });
    expect(valid.body).toEqual({ isValid: true, issues: [] });
    expect((await as.get(path)).body.data).toEqual([]);
    const events = await api.auditEvents(organization.id, 'policy.validated');
    expect(events.map(({ metadata }) => metadata.isValid).sort()).toEqual([false, true]);
  });

  it('keeps an edit from making a policy invalid', async () => {
    const { as, path, create } = await createSetup();
    const url = `${path}/${(await create()).body.id}`;
    expectError(await as.patch(url, { condition: nameIs(5) }), 400, 'VALIDATION_FAILED');
    expectError(await as.patch(url, { action: 'end-users:delete' }), 400, 'VALIDATION_FAILED');
    expectError(await as.patch(url, {}), 400, 'VALIDATION_FAILED');
    expect((await as.get(url)).body).toMatchObject({ revision: 1, condition: null });
  });

  it('is limited, and keys are unique', async () => {
    const { create, organization } = await createSetup();
    expect((await create({ key: 'a' })).status).toBe(201);
    expectError(await create({ key: 'a' }), 409, 'KEY_TAKEN');
    const { id: organizationId, owner } = organization;
    await api.db.authorizationPolicy.createMany({
      data: Array.from({ length: 199 }, (_, i) => ({
        organizationId,
        domain: 'CONTROL_PLANE',
        key: `k${i}`,
        name: 'x',
        action: P.APPLICATIONS_UPDATE,
        effect: 'ALLOW',
        createdByUserId: owner.id,
        updatedByUserId: owner.id,
      })),
    });
    expectError(await create(), 409, 'POLICY_LIMIT_REACHED');
  });

  it('can be listed by domain, application, status and action', async () => {
    const { as, path, create, enforce, application } = await createSetup();
    await enforce({ key: 'one' });
    await create({ key: 'two', action: 'end-users:delete', effect: 'DENY' });
    const scope = { domain: 'DATA_PLANE', applicationId: application.id };
    await create({ key: 'three', ...scope, action: 'profiles:read' });
    const keys = async (query) => {
      const { data } = policyPageResponse.parse((await as.get(`${path}?${query}`)).body);
      return data.map(({ key }) => key);
    };
    expect(await keys('')).toEqual(['one', 'two', 'three']);
    expect(await keys('status=ACTIVE')).toEqual(['one']);
    expect(await keys('action=end-users:delete')).toEqual(['two']);
    expect(await keys('domain=DATA_PLANE')).toEqual(['three']);
    expect(await keys(`applicationId=${application.id}`)).toEqual(['three']);
  });
});

describe('a policy that became invalid', () => {
  // Written directly, as if an operator had been removed from the code.
  const broken = { attribute: 'resource.name', operator: 'sounds_like', value: 'x' };

  it('cannot be activated', async () => {
    const { as, path, organization } = await createSetup();
    const { id } = await api.create.policy({
      organizationId: organization.id,
      userId: organization.owner.id,
      status: 'DRAFT',
      condition: broken,
    });
    const res = await as.post(`${path}/${id}/activate`);
    expectError(res, 409, 'INVALID_POLICY');
    expect(res.body.error.details[0].path).toBe('condition.operator');
  });

  it('refuses instead of being ignored', async () => {
    const { enforce, rename, organization } = await createSetup();
    await enforce();
    expect(await rename()).toBe(200);
    await api.create.policy({
      organizationId: organization.id,
      userId: organization.owner.id,
      condition: broken,
    });
    expect(await rename()).toBe(403);
    const [event] = await api.auditEvents(organization.id, 'authorization.denied');
    expect(event.metadata.reason).toBe('INVALID_POLICY');
  });
});

describe('updating an application', () => {
  it('needs a policy that allows it, even for owners', async () => {
    const { rename, enforce, as, organization } = await createSetup();
    expect(await rename()).toBe(403);
    const url = await enforce();
    expect(await rename(undefined, 'New name')).toBe(200);
    await as.post(`${url}/disable`);
    expect(await rename()).toBe(403);
    const [event] = await api.auditEvents(organization.id, 'application.updated');
    expect(event.metadata.values.name).toEqual({ before: 'Portal', after: 'New name' });
  });

  it('needs the permission as well, whatever policies say', async () => {
    const { rename, enforce, organization } = await createSetup();
    await enforce();
    const { user } = await organization.addMember('viewer');
    expect(await rename(user)).toBe(403);
  });

  it('is decided by the current roles of the member', async () => {
    const { rename, enforce, organization } = await createSetup();
    await enforce({ condition: isDeveloper });
    const { user, membershipId } = await organization.addMember('developer');
    const { user: admin } = await organization.addMember('admin');
    expect(await rename(user)).toBe(200);
    expect(await rename(admin)).toBe(403);
    await api.db.membershipRole.updateMany({
      where: { membershipId },
      data: { roleId: organization.roleIds.admin },
    });
    expect(await rename(user)).toBe(403);
  });

  it('is refused by DENY, also beside an ALLOW, and recorded with the policy', async () => {
    const { rename, enforce, organization, application } = await createSetup();
    await enforce();
    const url = await enforce({ effect: 'DENY', condition: nameIs('Portal') });
    expect(await rename()).toBe(403);
    const [event] = await api.auditEvents(organization.id, 'authorization.denied');
    expect(event).toMatchObject({
      actorUserId: organization.owner.id,
      resourceType: 'application',
      resourceId: application.id,
      metadata: {
        permission: P.APPLICATIONS_UPDATE,
        reason: 'DENIED_BY_POLICY',
        policies: [{ id: url.split('/').at(-1), version: 1 }],
      },
    });
  });

  it('is refused when the application is disabled, whatever policies say', async () => {
    const { rename, enforce, application } = await createSetup();
    await enforce();
    await api.db.application.update({
      where: { id: application.id },
      data: { status: 'DISABLED' },
    });
    expect(await rename()).toBe(403);
  });

  it('uses the stored values, not those of the request', async () => {
    const { as, applicationPath, rename, enforce } = await createSetup();
    await enforce({ condition: nameIs('Trusted') });
    expect(await rename(undefined, 'Trusted')).toBe(403);
    for (const extra of [
      { status: 'ACTIVE' },
      { resource: { name: 'Trusted' } },
      { organizationId: randomUUID() },
      { ownerId: randomUUID() },
    ]) {
      const res = await as.patch(applicationPath, { name: 'x', ...extra });
      expectError(res, 400, 'VALIDATION_FAILED');
    }
  });

  it('is not affected by policies of other organizations, actions or domains', async () => {
    const [own, other] = await Promise.all([createSetup(), createSetup()]);
    await other.enforce();
    await own.enforce({
      domain: 'DATA_PLANE',
      applicationId: own.application.id,
      action: 'profiles:read',
    });
    expect(await own.rename()).toBe(403);
    await own.enforce();
    await other.enforce({ effect: 'DENY' });
    await own.enforce({ action: 'end-users:delete', effect: 'DENY' });
    expect(await own.rename()).toBe(200);
  });

  it('never succeeds after a DENY was activated', async () => {
    const { as, path, enforce, create, rename, application } = await createSetup();
    await enforce();
    const { id } = (await create({ effect: 'DENY' })).body;
    const [renamed, activated] = await Promise.all([
      rename(undefined, 'During'),
      as.post(`${path}/${id}/activate`),
    ]);
    expect(activated.status).toBe(200);
    expect([200, 403]).toContain(renamed);
    expect(await rename(undefined, 'After')).toBe(403);
    const { name } = await api.db.application.findUnique({ where: { id: application.id } });
    expect(name).toBe(renamed === 200 ? 'During' : 'Portal');
  });
});

describe('changing end users', () => {
  it('is decided by roles until a policy restricts it', async () => {
    const { as, enforce, organization } = await createSetup();
    const organizationId = organization.id;
    const metadata = { important: true };
    const [important, ordinary] = await Promise.all([
      api.create.endUser({ organizationId, metadata }),
      api.create.endUser({ organizationId, metadata: { important: false } }),
    ]);
    const urlOf = ({ id }) => `${organization.path}/end-users/${id}`;
    const condition = { attribute: 'resource.metadata.important', operator: 'eq', value: true };
    expect((await as.patch(urlOf(important), { name: 'x' })).status).toBe(200);
    for (const action of ['end-users:update', 'end-users:suspend', 'end-users:delete']) {
      await enforce({ action, effect: 'DENY', condition });
    }
    const change = async (endUser) => [
      (await as.patch(urlOf(endUser), { name: 'y' })).status,
      (await as.post(`${urlOf(endUser)}/suspend`)).status,
      (await as.post(`${urlOf(endUser)}/reactivate`)).status,
      (await as.delete(urlOf(endUser))).status,
    ];
    expect(await change(important)).toEqual([403, 403, 403, 403]);
    expect(await change(ordinary)).toEqual([200, 200, 200, 204]);
    expect(await api.db.endUser.findUnique({ where: { id: important.id } })).toMatchObject({
      name: 'x',
      status: 'ACTIVE',
      deletedAt: null,
    });
    // Nothing is known about this one, so the DENY applies.
    const unmarked = await api.create.endUser({ organizationId });
    expect((await as.delete(urlOf(unmarked))).status).toBe(403);
  });
});

/** Two end users of one application, who may read profiles there. */
async function createProfiles() {
  const setup = await createSetup();
  const { organization, application } = setup;
  const organizationId = organization.id;
  const context = { organizationId, applicationId: application.id };
  const [role, permission, ada, bob, eve] = await Promise.all([
    api.create.applicationRole(context),
    api.create.applicationPermission({ ...context, key: 'profiles:read' }),
    ...[
      ['Ada', 'red'],
      ['Bob', 'red'],
      ['Eve', 'blue'],
    ].map(([name, team]) => api.create.endUser({ organizationId, name, metadata: { team } })),
  ]);
  await api.db.applicationRolePermission.create({
    data: { ...context, roleId: role.id, permissionId: permission.id },
  });
  await api.db.endUserRoleAssignment.createMany({
    data: [ada, bob, eve].map(({ id }) => ({ ...context, roleId: role.id, endUserId: id })),
  });
  const read = async (reader, { id }) =>
    api
      .withToken(await api.tokenForEndUser({ ...context, endUserId: reader.id }))
      .get(`${setup.applicationPath}/auth/profiles/${id}`);
  const statusOf = async (reader, profile) => (await read(reader, profile)).status;
  const scope = { domain: 'DATA_PLANE', applicationId: application.id, action: 'profiles:read' };
  return { ...setup, context, role, ada, bob, eve, read, statusOf, scope };
}

describe('reading a profile as an end user', () => {
  it('is allowed for your own, and for others only by a policy', async () => {
    const { as, enforce, scope, ada, bob, eve, read, statusOf } = await createProfiles();
    const own = await read(ada, ada);
    expect(own.status).toBe(200);
    expect(own.body).toEqual({
      id: ada.id,
      name: 'Ada',
      username: null,
      givenName: null,
      familyName: null,
    });
    expect(await statusOf(ada, bob)).toBe(404);

    const url = await enforce({ ...scope, condition: teamIsOwn });
    expect((await read(ada, bob)).body.name).toBe('Bob');
    expect(await statusOf(ada, eve)).toBe(404);
    expect(await statusOf(eve, bob)).toBe(404);

    await as.post(`${url}/disable`);
    expect(await statusOf(ada, bob)).toBe(404);
  });

  it('answers the same for refused, unknown, foreign and suspended people', async () => {
    const { enforce, scope, ada, bob, eve, read, organization } = await createProfiles();
    await enforce({ ...scope, condition: teamIsOwn });
    const other = await createProfiles();
    await api.db.endUser.update({ where: { id: bob.id }, data: { status: 'SUSPENDED' } });
    const answers = [eve, { id: randomUUID() }, other.ada, bob, organization.owner];
    const bodies = [];
    for (const person of answers) {
      const { status, body } = await read(ada, person);
      bodies.push({ status, code: body.error.code, message: body.error.message });
    }
    expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
    expect(bodies[0].status).toBe(404);
  });

  it('needs the permission, whatever policies say', async () => {
    const { enforce, scope, ada, bob, statusOf } = await createProfiles();
    await enforce({ ...scope, condition: null });
    expect(await statusOf(ada, bob)).toBe(200);
    await api.db.endUserRoleAssignment.deleteMany({ where: { endUserId: ada.id } });
    expect(await statusOf(ada, bob)).toBe(403);
    expect(await statusOf(ada, ada)).toBe(403);
  });

  it('can be refused by DENY, also for your own', async () => {
    const { enforce, scope, ada, bob, statusOf } = await createProfiles();
    await enforce({ ...scope, condition: null });
    await enforce({
      ...scope,
      effect: 'DENY',
      condition: { attribute: 'subject.id', operator: 'eq', value: ada.id },
    });
    expect(await statusOf(ada, ada)).toBe(404);
    expect(await statusOf(ada, bob)).toBe(404);
    expect(await statusOf(bob, ada)).toBe(200);
  });

  it('is not affected by policies of another application', async () => {
    const { create, as, path, organization, scope, ada, bob, statusOf } = await createProfiles();
    const { id } = await api.create.application({ organizationId: organization.id });
    const policy = (await create({ ...scope, applicationId: id })).body;
    await as.post(`${path}/${policy.id}/activate`);
    expect(await statusOf(ada, bob)).toBe(404);
  });

  it('refuses members', async () => {
    const { as, applicationPath, ada } = await createProfiles();
    expect((await as.get(`${applicationPath}/auth/profiles/${ada.id}`)).status).toBe(401);
  });
});

describe('explaining a decision', () => {
  it('agrees with the real one, for members', async () => {
    const { as, path, enforce, rename, organization, application } = await createSetup();
    const { user, membershipId } = await organization.addMember('developer');
    const explain = async (changes) => {
      const res = await as.post(`${path}/evaluate`, {
        domain: 'CONTROL_PLANE',
        membershipId,
        action: P.APPLICATIONS_UPDATE,
        resourceId: application.id,
        ...changes,
      });
      expect(res.status).toBe(200);
      return evaluationResponse.parse(res.body);
    };
    expect(await explain()).toMatchObject({ decision: 'DENY', reason: 'NO_POLICY_ALLOWS' });
    expect(await rename(user)).toBe(403);
    await enforce({ key: 'yes', condition: isDeveloper });
    await enforce({ key: 'other', condition: nameIs('Other') });
    const allowed = await explain();
    expect(allowed).toMatchObject({
      decision: 'ALLOW',
      reason: 'ALLOWED_BY_POLICY',
      hasPermission: true,
      hasMatchingPolicy: true,
    });
    expect(allowed.policies).toMatchObject([
      { key: 'yes', outcome: 'MATCHED', isDeciding: true, version: 1 },
      { key: 'other', outcome: 'NOT_MATCHED', isDeciding: false },
    ]);
    expect(await rename(user)).toBe(200);

    expect(await explain({ resourceId: randomUUID() })).toMatchObject({
      reason: 'RESOURCE_NOT_FOUND',
    });
    const viewer = await organization.addMember('viewer');
    expect(await explain({ membershipId: viewer.membershipId })).toMatchObject({
      decision: 'DENY',
      reason: 'MISSING_PERMISSION',
      hasPermission: false,
      policies: [],
    });
    const suspended = await organization.addMember('admin', { status: 'SUSPENDED' });
    expect(await explain({ membershipId: suspended.membershipId })).toMatchObject({
      reason: 'NO_ACCESS',
    });
  });

  it('agrees with the real one, for end users', async () => {
    const { as, path, enforce, scope, ada, bob, eve } = await createProfiles();
    await enforce({ ...scope, condition: teamIsOwn });
    const explain = async (endUserId, resourceId) =>
      (await as.post(`${path}/evaluate`, { ...scope, endUserId, resourceId })).body.reason;
    expect(await explain(ada.id, bob.id)).toBe('ALLOWED_BY_POLICY');
    expect(await explain(ada.id, eve.id)).toBe('NO_POLICY_ALLOWS');
    await api.db.endUser.update({ where: { id: ada.id }, data: { status: 'SUSPENDED' } });
    expect(await explain(ada.id, bob.id)).toBe('NO_ACCESS');
    expect(await explain(bob.id, ada.id)).toBe('RESOURCE_NOT_ACTIVE');
  });

  it('reveals nothing about other organizations, and takes no attributes', async () => {
    const [own, other] = await Promise.all([createProfiles(), createProfiles()]);
    const { membershipId } = await other.organization.addMember('developer');
    const member = {
      domain: 'CONTROL_PLANE',
      membershipId,
      action: P.APPLICATIONS_UPDATE,
      resourceId: own.application.id,
    };
    const ask = (body) => own.as.post(`${own.path}/evaluate`, body);
    expect((await ask(member)).status).toBe(404);
    const question = { ...own.scope, endUserId: own.ada.id, resourceId: other.bob.id };
    expect((await ask(question)).body.reason).toBe('RESOURCE_NOT_FOUND');
    expect((await ask({ ...question, endUserId: other.ada.id })).status).toBe(404);
    expect((await ask({ ...question, applicationId: other.application.id })).status).toBe(404);
    expectError(
      await ask({ ...question, resource: { ownerId: own.ada.id } }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await ask({ ...member, action: 'members:update' }), 400, 'VALIDATION_FAILED');
  });
});

describe('who may manage policies', () => {
  it.each([
    ['owner', true],
    ['admin', true],
    ['security-admin', true],
    ['developer', false],
    ['viewer', false],
  ])('%s: %s', async (role, isAllowed) => {
    const { path, enforce, organization } = await createSetup();
    const url = await enforce();
    const { user } = await organization.addMember(role);
    const as = api.as(user);
    const body = {
      domain: 'CONTROL_PLANE',
      key: 'mine',
      name: 'Mine',
      action: P.APPLICATIONS_UPDATE,
      effect: 'ALLOW',
      condition: null,
    };
    expect((await as.post(path, body)).status).toBe(isAllowed ? 201 : 403);
    expect((await as.post(`${url}/disable`)).status).toBe(isAllowed ? 200 : 403);
    expect((await as.post(`${url}/activate`)).status).toBe(isAllowed ? 200 : 403);
  });

  it('gives nobody a permission through a policy they made', async () => {
    const { rename, path, organization } = await createSetup();
    const { user } = await organization.addMember('security-admin');
    const as = api.as(user);
    const created = await as.post(path, {
      domain: 'CONTROL_PLANE',
      key: 'mine',
      name: 'Mine',
      action: P.APPLICATIONS_UPDATE,
      effect: 'ALLOW',
      condition: { attribute: 'subject.id', operator: 'eq', value: user.id },
    });
    expect((await as.post(`${path}/${created.body.id}/activate`)).status).toBe(200);
    expect(await rename(user)).toBe(403);
  });
});

it('lists the operations that policies can control, and each can be used', async () => {
  const { as, path } = await createSetup();
  const { status, body } = await as.get(`${path}/operations`);
  expect(status).toBe(200);
  expect(policyOperationsResponse.safeParse(body).error).toBeUndefined();
  const operation = body.data.find(({ action }) => action === P.APPLICATIONS_UPDATE);
  expect(operation).toMatchObject({ policyUse: 'REQUIRED', resourceType: 'application' });
  expect(operation.attributes).toContainEqual({ name: 'resource.name', type: 'string' });
  for (const { action, domain, attributes } of body.data) {
    if (domain !== 'CONTROL_PLANE') continue;
    const condition = { attribute: attributes[0].name, operator: 'exists' };
    const res = await as.post(`${path}/validate`, { domain, action, effect: 'DENY', condition });
    expect(res.body).toEqual({ isValid: true, issues: [] });
  }
});
