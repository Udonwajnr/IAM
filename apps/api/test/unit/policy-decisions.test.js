import { TYPES } from '../../src/modules/authorization/conditions.js';
import { decideOnResource } from '../../src/modules/authorization/decision.js';
import {
  DOMAINS,
  findOperation,
  OPERATIONS,
  POLICY_USE,
} from '../../src/modules/authorization/operations.js';
import { PERMISSIONS } from '../../src/modules/authorization/permissions.js';
import { validateRule } from '../../src/modules/authorization/policies.js';
import { createOpenApiDocument } from '../../src/openapi/document.js';
import { EXAMPLE_POLICIES } from '../../src/openapi/policy-reference.js';

/**
 * An order in a customer's shop. IdentityHub has no such resource, so it exists
 * only here, to show that the engine works for one that belongs to a tenant, an
 * application and an owner.
 */
const ORDER = {
  type: 'order',
  attributes: {
    id: TYPES.STRING,
    ownerId: TYPES.STRING,
    status: TYPES.STRING,
    total: TYPES.NUMBER,
  },
  toAttributes: ({ id, ownerId, status, total }) => ({ id, ownerId, status, total }),
  isUsable: ({ status }) => status !== 'ARCHIVED',
};
const operationFor = (action, policyUse) => ({
  domain: DOMAINS.DATA_PLANE,
  action,
  resource: ORDER,
  policyUse,
});
const READ = operationFor('orders:read', POLICY_USE.REQUIRED_UNLESS_OWNER);
const REFUND = operationFor('orders:refund', POLICY_USE.REQUIRED);
const CANCEL = operationFor('orders:cancel', POLICY_USE.RESTRICTS);
const operations = [READ, REFUND, CANCEL];

const tenant = { organizationId: 'org', applicationId: 'shop' };
const order = { ...tenant, id: 'o1', ownerId: 'grace', status: 'OPEN', total: 100 };
const accessOf = (id, metadata = {}) => ({
  permissions: new Set(operations.map(({ action }) => action)),
  roles: [{ key: 'support' }],
  profile: { id, status: 'ACTIVE', emailVerifiedAt: null, metadata },
});

let nextId = 0;
const policy = (operation, effect, condition, overrides) => ({
  id: `p${(nextId += 1)}`,
  key: 'p',
  version: 3,
  domain: operation.domain,
  action: operation.action,
  effect,
  condition,
  ...overrides,
});
const decideFor = (operation, policies = [], input = {}) =>
  decideOnResource({
    operation,
    access: accessOf('grace'),
    tenant,
    record: order,
    findPolicies: async () => policies,
    operations,
    ...input,
  });
const outcome = async (...args) => {
  const { decision, reason } = await decideFor(...args);
  return `${decision} ${reason}`;
};

const isLarge = { attribute: 'resource.total', operator: 'gt', value: 500 };
const isSmall = { attribute: 'resource.total', operator: 'lte', value: 500 };
const isFinance = { attribute: 'subject.metadata.team', operator: 'eq', value: 'FINANCE' };

describe('reading an order', () => {
  const other = { access: accessOf('eve') };

  it('is allowed to its owner without a policy, and to nobody else', async () => {
    expect(await outcome(READ)).toBe('ALLOW ALLOWED_BY_OWNERSHIP');
    expect(await outcome(READ, [], other)).toBe('DENY NO_POLICY_ALLOWS');
  });

  it('is allowed to others by a policy', async () => {
    const policies = [policy(READ, 'ALLOW', isFinance)];
    const finance = { access: accessOf('eve', { team: 'FINANCE' }) };
    expect(await outcome(READ, policies, finance)).toBe('ALLOW ALLOWED_BY_POLICY');
    expect(await outcome(READ, policies, other)).toBe('DENY NO_POLICY_ALLOWS');
  });

  it('can be refused to its owner by a policy', async () => {
    expect(await outcome(READ, [policy(READ, 'DENY', isSmall)])).toBe('DENY DENIED_BY_POLICY');
  });

  it('does not take a missing owner for the person asking', async () => {
    const record = { ...order, ownerId: undefined };
    const access = accessOf(undefined);
    expect(await outcome(READ, [], { record, access })).toBe('DENY NO_POLICY_ALLOWS');
  });
});

describe('what a policy cannot change', () => {
  const always = [policy(READ, 'ALLOW', null)];

  it.each([
    ['no access', { access: null }, 'NO_ACCESS'],
    [
      'no permission',
      { access: { ...accessOf('grace'), permissions: new Set() } },
      'MISSING_PERMISSION',
    ],
    ['no resource', { record: null }, 'RESOURCE_NOT_FOUND'],
    [
      'another organization',
      { record: { ...order, organizationId: 'other' } },
      'RESOURCE_NOT_FOUND',
    ],
    ['another application', { record: { ...order, applicationId: 'blog' } }, 'RESOURCE_NOT_FOUND'],
    [
      'a resource of no organization',
      { record: { ...order, organizationId: undefined } },
      'RESOURCE_NOT_FOUND',
    ],
    ['an archived resource', { record: { ...order, status: 'ARCHIVED' } }, 'RESOURCE_NOT_ACTIVE'],
  ])('%s', async (_case, input, reason) => {
    let isLoaded = false;
    const findPolicies = async () => {
      isLoaded = true;
      return always;
    };
    const result = await decideFor(READ, always, { ...input, findPolicies });
    expect(result).toMatchObject({ decision: 'DENY', reason, policies: [] });
    // It never gets as far as asking.
    expect(isLoaded).toBe(false);
  });
});

describe('combining policies', () => {
  it.each([
    ['no policy', [], 'DENY NO_POLICY_ALLOWS'],
    ['one ALLOW', [['ALLOW', isSmall]], 'ALLOW ALLOWED_BY_POLICY'],
    ['one ALLOW that does not match', [['ALLOW', isLarge]], 'DENY NO_POLICY_ALLOWS'],
    [
      'several ALLOW, one matching',
      [
        ['ALLOW', isLarge],
        ['ALLOW', isSmall],
      ],
      'ALLOW ALLOWED_BY_POLICY',
    ],
    ['one DENY', [['DENY', isSmall]], 'DENY DENIED_BY_POLICY'],
    ['one DENY that does not match', [['DENY', isLarge]], 'DENY NO_POLICY_ALLOWS'],
    [
      'ALLOW and DENY',
      [
        ['ALLOW', null],
        ['DENY', isSmall],
      ],
      'DENY DENIED_BY_POLICY',
    ],
    [
      'ALLOW and a DENY that does not match',
      [
        ['ALLOW', null],
        ['DENY', isLarge],
      ],
      'ALLOW ALLOWED_BY_POLICY',
    ],
    ['ALLOW with a missing value', [['ALLOW', { not: isFinance }]], 'DENY NO_POLICY_ALLOWS'],
    [
      'DENY with a missing value',
      [
        ['ALLOW', null],
        ['DENY', isFinance],
      ],
      'DENY DENIED_BY_POLICY',
    ],
  ])('%s', async (_case, rules, expected) => {
    const policies = rules.map(([effect, condition]) => policy(REFUND, effect, condition));
    expect(await outcome(REFUND, policies)).toBe(expected);
    expect(await outcome(REFUND, policies.toReversed())).toBe(expected);
  });

  it('allows what a role allows when policies are optional, unless one refuses', async () => {
    expect(await outcome(CANCEL)).toBe('ALLOW ALLOWED_BY_ROLE');
    expect(await outcome(CANCEL, [policy(CANCEL, 'DENY', isLarge)])).toBe('ALLOW ALLOWED_BY_ROLE');
    expect(await outcome(CANCEL, [policy(CANCEL, 'DENY', isSmall)])).toBe('DENY DENIED_BY_POLICY');
  });

  it('says which policies decided', async () => {
    const [deny, allow] = [policy(REFUND, 'DENY', isSmall), policy(REFUND, 'ALLOW', null)];
    const result = await decideFor(REFUND, [allow, deny]);
    expect(result).toMatchObject({ hasPermission: true, hasMatchingPolicy: true });
    expect(result.policies).toEqual([{ id: deny.id, version: 3 }]);
    expect(result.evaluatedAt).toBeInstanceOf(Date);
  });
});

describe('policies that cannot be evaluated', () => {
  it.each([
    [
      'an unknown operator',
      { condition: { attribute: 'resource.total', operator: 'x', value: 1 } },
    ],
    ['an unknown attribute', { condition: { attribute: 'resource.secret', operator: 'exists' } }],
    ['no condition', { condition: undefined }],
    ['an unknown effect', { effect: 'PERMIT' }],
    ['another action', { action: 'orders:destroy' }],
    ['the other domain', { domain: DOMAINS.CONTROL_PLANE }],
  ])('refuse: %s', async (_case, overrides) => {
    const broken = policy(REFUND, 'ALLOW', null, overrides);
    const policies = [policy(REFUND, 'ALLOW', null), broken];
    expect(await outcome(REFUND, policies)).toBe('DENY INVALID_POLICY');
  });

  it('refuse when evaluating throws', async () => {
    const access = accessOf('grace');
    access.profile.metadata = Object.defineProperty({}, 'team', {
      get: () => {
        throw new Error('Unreadable');
      },
    });
    const policies = [policy(REFUND, 'ALLOW', null), policy(REFUND, 'ALLOW', isFinance)];
    expect(await outcome(REFUND, policies, { access })).toBe('DENY INVALID_POLICY');
  });

  it('give no answer when they cannot be loaded', async () => {
    const findPolicies = () => Promise.reject(new Error('Database is down'));
    await expect(decideFor(REFUND, [], { findPolicies })).rejects.toThrow('Database is down');
  });
});

describe('the environment', () => {
  it('is the time of the decision in UTC', async () => {
    const inHours = {
      all: [
        { attribute: 'environment.hourUtc', operator: 'gte', value: 8 },
        { attribute: 'environment.hourUtc', operator: 'lt', value: 18 },
        { attribute: 'environment.dayOfWeekUtc', operator: 'lte', value: 5 },
        { attribute: 'environment.time', operator: 'lt', value: '2027-01-01T00:00:00Z' },
      ],
    };
    const at = (time) =>
      outcome(REFUND, [policy(REFUND, 'ALLOW', inHours)], { now: new Date(time) });
    expect(await at('2026-12-30T08:00:00Z')).toBe('ALLOW ALLOWED_BY_POLICY');
    expect(await at('2026-12-30T18:00:00Z')).toBe('DENY NO_POLICY_ALLOWS');
    // A Sunday, which JavaScript counts as 0.
    expect(await at('2026-12-27T10:00:00Z')).toBe('DENY NO_POLICY_ALLOWS');
    expect(await at('2027-01-01T10:00:00Z')).toBe('DENY NO_POLICY_ALLOWS');
  });
});

describe('the operations of IdentityHub', () => {
  it('use member permissions in the control plane only, each once', () => {
    const permissions = Object.values(PERMISSIONS);
    for (const { domain, action } of OPERATIONS) {
      expect(permissions.includes(action)).toBe(domain === DOMAINS.CONTROL_PLANE);
      expect(OPERATIONS.filter((o) => o.domain === domain && o.action === action)).toHaveLength(1);
    }
  });

  it('never let policies control policies', () => {
    expect(OPERATIONS.filter(({ action }) => /^(policies|roles|members):/.test(action))).toEqual(
      [],
    );
  });

  it('refuse an ALLOW that would have no effect', () => {
    const rule = { domain: 'CONTROL_PLANE', action: 'end-users:delete', condition: null };
    expect(validateRule({ ...rule, effect: 'DENY' })).toEqual([]);
    expect(validateRule({ ...rule, effect: 'ALLOW' })).toMatchObject([{ path: 'effect' }]);
  });

  it.each([
    'request.id',
    'constructor.name',
    'subject',
    '',
    'resource.metadata.',
    'subject.roles.0',
  ])('refuse "%s" as an attribute', (attribute) => {
    const rule = { domain: 'CONTROL_PLANE', action: 'end-users:delete', effect: 'DENY' };
    const condition = { attribute, operator: 'exists' };
    expect(validateRule({ ...rule, condition })).toMatchObject([{ path: 'condition.attribute' }]);
  });

  it('do not expose secrets or personal data of a resource', () => {
    const names = OPERATIONS.flatMap(({ resource }) => Object.keys(resource.attributes));
    expect(names.filter((name) => /secret|hash|email$|phone|token|clientId/i.test(name))).toEqual(
      [],
    );
  });

  it('are found by domain and action together', () => {
    expect(findOperation('DATA_PLANE', 'applications:update')).toBeUndefined();
    expect(findOperation('CONTROL_PLANE', 'profiles:read')).toBeUndefined();
  });
});

describe('the API reference', () => {
  it.each(Object.entries(EXAMPLE_POLICIES))('has a valid example %s', (_name, { value }) => {
    expect(validateRule(value)).toEqual([]);
  });

  it('describes every action and operator', () => {
    const { description } = createOpenApiDocument().tags.find(({ name }) => name === 'Policies');
    for (const { action } of OPERATIONS) expect(description).toContain(`\`${action}\``);
    expect(description).toContain('`not_exists`');
    expect(description).toContain('`resource.metadata.<key>`');
  });
});
