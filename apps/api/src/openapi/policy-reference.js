import { CONDITION_LIMITS, OPERATORS } from '../modules/authorization/conditions.js';
import { describeAttributes, OPERATIONS } from '../modules/authorization/operations.js';

/** Examples in the API reference. A test checks that each of them is valid. */
export const EXAMPLE_POLICIES = Object.freeze({
  developersUpdateWebApplications: {
    summary: 'Members with the Developer role may update web applications during office hours',
    value: {
      domain: 'CONTROL_PLANE',
      key: 'developers-update-web-applications',
      name: 'Developers update web applications',
      action: 'applications:update',
      effect: 'ALLOW',
      condition: {
        all: [
          { attribute: 'subject.roles', operator: 'contains', value: 'developer' },
          { attribute: 'resource.applicationType', operator: 'in', value: ['WEB', 'SPA'] },
          { attribute: 'environment.hourUtc', operator: 'gte', value: 8 },
          { attribute: 'environment.hourUtc', operator: 'lt', value: 18 },
        ],
      },
    },
  },
  protectImportantCustomers: {
    summary: 'Nobody may delete an end user who is marked as important',
    value: {
      domain: 'CONTROL_PLANE',
      key: 'keep-important-customers',
      name: 'Keep important customers',
      action: 'end-users:delete',
      effect: 'DENY',
      condition: {
        all: [
          { attribute: 'resource.metadata.important', operator: 'exists' },
          { attribute: 'resource.metadata.important', operator: 'eq', value: true },
        ],
      },
    },
  },
  seeOwnTeam: {
    summary: 'End users of one application may see the profiles of their own team',
    value: {
      domain: 'DATA_PLANE',
      applicationId: '0197c2a4-7f1e-7000-8000-000000000000',
      key: 'see-own-team',
      name: 'See your own team',
      action: 'profiles:read',
      effect: 'ALLOW',
      condition: {
        attribute: 'resource.metadata.team',
        operator: 'eq',
        valueFrom: 'subject.metadata.team',
      },
    },
  },
});

const POLICY_USE_TEXT = {
  RESTRICTS: 'Policies are optional and can only restrict (`DENY`).',
  REQUIRED: 'A policy must allow it. Without one, everyone is refused, including owners.',
  REQUIRED_UNLESS_OWNER:
    'Allowed for what is one’s own. For anything else, a policy must allow it.',
};

/** What policies mean for one operation, or null when they have no say. */
export function describePolicyUse(domain, action) {
  const operation = OPERATIONS.find((o) => o.domain === domain && o.action === action);
  return operation ? POLICY_USE_TEXT[operation.policyUse] : null;
}

const table = (header, rows) =>
  [header, header.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');

/** The description of the "Policies" tag, made from what the engine supports. */
export const POLICY_GUIDE = [
  'A policy limits when a permission can be used. **It never gives a permission:** without the role, no policy helps.',
  'A policy starts as a draft, which has no effect. Activating it stores an immutable version, and decisions are made from that. Later edits change only the draft, until it is activated again. Disabling takes effect at once.',
  '**Decision.** The permission, tenant and state of the resource are checked first, and policies cannot override them. Then all active policies for the action are evaluated. A matching `DENY` always wins over any `ALLOW`. If no policy matches, the action decides, as in the table. There is no priority, because the order makes no difference.',
  '**Missing values.** A comparison with a value that is missing, null or of another type is unknown, and `not` keeps it unknown. An `ALLOW` that is unknown does not allow. A `DENY` that is unknown refuses. Use `exists` to say what should happen instead.',
  '**Scope.** `CONTROL_PLANE` policies apply to members in the whole organization. `DATA_PLANE` policies apply to end users of exactly one application. Neither is inherited or shared.',
  '### Actions',
  table(
    ['Action', 'Domain', 'Resource', 'Policies'],
    OPERATIONS.map(({ action, domain, resource, policyUse }) => [
      `\`${action}\``,
      `\`${domain}\``,
      `\`${resource.type}\``,
      POLICY_USE_TEXT[policyUse],
    ]),
  ),
  'All other actions are decided by roles alone, and policies for them are refused.',
  '### Attributes',
  ...OPERATIONS.filter(
    (operation, index) =>
      OPERATIONS.findIndex(({ resource }) => resource === operation.resource) === index,
  ).flatMap((operation) => [
    `For \`${operation.resource.type}\`:`,
    table(
      ['Attribute', 'Type'],
      describeAttributes(operation).map(([path, type]) => [`\`${path}\``, type]),
    ),
  ]),
  '`metadata` is what administrators stored about an end user.',
  '### Operators',
  table(
    ['Operator', 'Meaning', 'For'],
    Object.entries(OPERATORS).map(([name, { meaning, types }]) => [
      `\`${name}\``,
      meaning,
      types.join('; '),
    ]),
  ),
  'Values are never converted: `"100"` is not `100`. Dates are ISO 8601 text with a time zone. Compare with a fixed `value`, or with another attribute through `valueFrom`.',
  `**Limits:** ${CONDITION_LIMITS.nodes} comparisons and groups in ${CONDITION_LIMITS.depth} levels, ${CONDITION_LIMITS.listItems} items in a list, ${CONDITION_LIMITS.textLength} characters in a text, and 200 policies in an organization.`,
].join('\n\n');

const SELF = { $ref: '#/components/schemas/PolicyCondition' };
const group = (name, schema, description) => ({
  type: 'object',
  properties: { [name]: schema },
  required: [name],
  additionalProperties: false,
  description,
});
const list = { type: 'array', items: SELF, minItems: 1, maxItems: CONDITION_LIMITS.nodes };
const scalar = {
  anyOf: [
    { type: 'string', maxLength: CONDITION_LIMITS.textLength },
    { type: 'number' },
    { type: 'boolean' },
  ],
};

/** The shape only. `POST .../policies/validate` checks everything else. */
export const POLICY_CONDITION_SCHEMA = {
  description: 'A comparison, or a group of conditions.',
  oneOf: [
    group('all', list, 'Every condition is met.'),
    group('any', list, 'At least one condition is met.'),
    group('not', SELF, 'The condition is not met.'),
    {
      type: 'object',
      description:
        'One comparison. Has either `value` or `valueFrom`, or neither for `exists` and `not_exists`.',
      properties: {
        attribute: { type: 'string' },
        operator: { type: 'string', enum: Object.keys(OPERATORS) },
        value: {
          anyOf: [
            ...scalar.anyOf,
            {
              type: 'array',
              items: { anyOf: scalar.anyOf.slice(0, 2) },
              minItems: 1,
              maxItems: CONDITION_LIMITS.listItems,
            },
          ],
        },
        valueFrom: { type: 'string', description: 'Another attribute.' },
      },
      required: ['attribute', 'operator'],
      additionalProperties: false,
    },
  ],
};
