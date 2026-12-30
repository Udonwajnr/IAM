import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';
import { pageOf, text, timestamp } from '../../lib/schemas.js';
import { OPERATORS } from '../authorization/conditions.js';
import {
  describeAttributes,
  DOMAINS,
  findOperation,
  OPERATIONS,
  POLICY_USE,
} from '../authorization/operations.js';
import { DECISIONS, EFFECTS } from '../authorization/policies.js';
import { organizationParams } from '../organizations/organization.schemas.js';
import { permissionKeyInput, roleKeyInput } from '../roles/role.schemas.js';

const domain = z.enum(Object.values(DOMAINS));
const effect = z.enum(Object.values(EFFECTS));
const status = z.enum(['DRAFT', 'ACTIVE', 'DISABLED']);

/**
 * Accepts anything here. `validateCondition` checks it in the service, because
 * what is valid depends on the action. The description is in the document.
 */
const conditionInput = z.unknown().meta({
  anyOf: [{ $ref: '#/components/schemas/PolicyCondition' }, { type: 'null' }],
  description: 'When the policy applies. `null` means always.',
});

const action = permissionKeyInput.describe(
  'The permission whose use this policy limits, such as `applications:update`.',
);
const applicationId = z
  .uuid()
  .nullable()
  .describe('Required for `DATA_PLANE`. Must be left out for `CONTROL_PLANE`.');

/** The part of a policy that decides something. */
const rule = { domain, applicationId: applicationId.default(null), action, effect };

const hasRightScope = (body) => (body.domain === 'DATA_PLANE') === (body.applicationId !== null);
const scopeError = {
  path: ['applicationId'],
  message: 'Give an application for DATA_PLANE, and none for CONTROL_PLANE',
};
/** An unknown value may be left out, which must not be read as "always". */
const hasCondition = (body) => body.condition !== undefined;
const conditionError = {
  path: ['condition'],
  message: 'Required. Use null for a policy that always applies',
};

export const createPolicyBody = z
  .strictObject({
    ...rule,
    key: roleKeyInput,
    name: text({ max: 100 }),
    description: text({ max: 500 }).nullable().default(null),
    condition: conditionInput,
  })
  .refine(hasRightScope, scopeError)
  .refine(hasCondition, conditionError);

export const validatePolicyBody = z
  .strictObject({ ...rule, condition: conditionInput })
  .refine(hasRightScope, scopeError)
  .refine(hasCondition, conditionError);

const expectedRevision = z
  .int()
  .min(1)
  .optional()
  .describe('The `revision` you have seen. If it has changed since, the answer is 409.');

export const updatePolicyBody = z
  .strictObject({
    name: text({ max: 100 }).optional(),
    description: text({ max: 500 }).nullable().optional(),
    effect: effect.optional(),
    condition: conditionInput.optional(),
    expectedRevision,
  })
  .refine(
    ({ expectedRevision: _, ...changes }) => Object.keys(changes).length > 0,
    'Provide at least one field to update',
  );

export const activatePolicyBody = z.strictObject({ expectedRevision });

export const policyParams = organizationParams.extend({ policyId: z.uuid() });

export const listPoliciesQuery = z.strictObject({
  ...paginationQuery,
  domain: domain.optional(),
  applicationId: z.uuid().optional(),
  status: status.optional(),
  action: permissionKeyInput.optional(),
});

/** The question is about someone else, so everything about them is looked up. */
export const evaluateBody = z.discriminatedUnion('domain', [
  z.strictObject({
    domain: z.literal('CONTROL_PLANE'),
    membershipId: z.uuid(),
    action,
    resourceId: z.uuid(),
  }),
  z.strictObject({
    domain: z.literal('DATA_PLANE'),
    applicationId: z.uuid(),
    endUserId: z.uuid(),
    action,
    resourceId: z.uuid(),
  }),
]);

const conditionResponse = z.unknown().meta({
  anyOf: [{ $ref: '#/components/schemas/PolicyCondition' }, { type: 'null' }],
});

export const policyResponse = z.strictObject({
  id: z.uuid(),
  domain,
  applicationId: z.uuid().nullable(),
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  resourceType: z.string().nullable().describe('What the action is done to.'),
  action: z.string(),
  status,
  effect: effect.describe('Of the draft.'),
  condition: conditionResponse.describe('Of the draft.'),
  revision: z.int(),
  activeVersion: z
    .strictObject({ version: z.int(), effect, condition: conditionResponse })
    .nullable()
    .describe('What decisions are made from.'),
  createdByUserId: z.uuid(),
  updatedByUserId: z.uuid(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export const policyPageResponse = pageOf(policyResponse);

export const policyVersionResponse = z.strictObject({
  id: z.uuid(),
  version: z.int(),
  effect,
  condition: conditionResponse,
  activatedByUserId: z.uuid(),
  createdAt: timestamp.describe('When it was first activated.'),
});
export const policyVersionPageResponse = pageOf(policyVersionResponse);

export const validationResponse = z.strictObject({
  isValid: z.boolean(),
  issues: z.array(z.strictObject({ path: z.string(), message: z.string() })),
});

export const evaluationResponse = z.strictObject({
  decision: z.enum([DECISIONS.ALLOW, DECISIONS.DENY]),
  reason: z.enum([
    'NO_ACCESS',
    'MISSING_PERMISSION',
    'RESOURCE_NOT_FOUND',
    'RESOURCE_NOT_ACTIVE',
    'INVALID_POLICY',
    'DENIED_BY_POLICY',
    'NO_POLICY_ALLOWS',
    'ALLOWED_BY_POLICY',
    'ALLOWED_BY_OWNERSHIP',
    'ALLOWED_BY_ROLE',
  ]),
  hasPermission: z.boolean().describe('Whether a role gives the permission.'),
  hasMatchingPolicy: z.boolean(),
  policies: z
    .array(
      z.strictObject({
        id: z.uuid(),
        key: z.string(),
        version: z.int(),
        effect,
        outcome: z.enum(['MATCHED', 'NOT_MATCHED', 'UNKNOWN', 'INVALID']),
        isDeciding: z.boolean(),
      }),
    )
    .describe('Every policy that was evaluated.'),
  evaluatedAt: timestamp,
});

export const toPolicyResponse = (policy) => ({
  id: policy.id,
  domain: policy.domain,
  applicationId: policy.applicationId,
  key: policy.key,
  name: policy.name,
  description: policy.description,
  resourceType: findOperation(policy.domain, policy.action)?.resource.type ?? null,
  action: policy.action,
  status: policy.status,
  effect: policy.effect,
  condition: policy.condition,
  revision: policy.revision,
  activeVersion: policy.activeVersion && {
    version: policy.activeVersion.version,
    effect: policy.activeVersion.effect,
    condition: policy.activeVersion.condition,
  },
  createdByUserId: policy.createdByUserId,
  updatedByUserId: policy.updatedByUserId,
  createdAt: policy.createdAt,
  updatedAt: policy.updatedAt,
});

export const toPolicyVersionResponse = (version) => ({
  id: version.id,
  version: version.version,
  effect: version.effect,
  condition: version.condition,
  activatedByUserId: version.activatedByUserId,
  createdAt: version.createdAt,
});

/** Says which policies count and why, but not the values they were given. */
export function toEvaluationResponse(result) {
  const deciding = new Set(result.policies.map(({ id }) => id));
  return {
    decision: result.decision,
    reason: result.reason,
    hasPermission: result.hasPermission,
    hasMatchingPolicy: result.hasMatchingPolicy,
    policies: result.results.map(({ policy, outcome }) => ({
      id: policy.id,
      key: policy.key,
      version: policy.version,
      effect: policy.effect,
      outcome,
      isDeciding: deciding.has(policy.id),
    })),
    evaluatedAt: result.evaluatedAt,
  };
}

/** What policies can control, so that an interface can offer exactly that. */
export const policyOperationsResponse = z.strictObject({
  data: z.array(
    z.strictObject({
      domain: z.enum(Object.keys(DOMAINS)),
      action: z.string(),
      resourceType: z.string(),
      policyUse: z
        .enum(Object.keys(POLICY_USE))
        .describe('What applies to someone with the permission when no policy matches.'),
      attributes: z.array(z.strictObject({ name: z.string(), type: z.string() })),
    }),
  ),
  operators: z.array(
    z.strictObject({
      name: z.string(),
      meaning: z.string(),
      types: z.array(z.string()).describe('The attributes it works on.'),
      operand: z.enum(['same', 'list', 'text', 'none']).describe('What it compares with.'),
    }),
  ),
});

export const toPolicyOperations = () => ({
  data: OPERATIONS.map((operation) => ({
    domain: operation.domain,
    action: operation.action,
    resourceType: operation.resource.type,
    policyUse: operation.policyUse,
    attributes: describeAttributes(operation).map(([name, type]) => ({ name, type })),
  })),
  operators: Object.entries(OPERATORS).map(([name, { meaning, types, operand }]) => ({
    name,
    meaning,
    types,
    operand,
  })),
});
