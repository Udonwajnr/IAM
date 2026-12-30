import { decide } from './access.js';
import { buildContext, POLICY_USE } from './operations.js';
import { DECISIONS, evaluatePolicies } from './policies.js';

/** Used when no policy applies. */
function decideWithoutPolicy({ policyUse }, { subject, resource }) {
  if (policyUse === POLICY_USE.RESTRICTS) return [DECISIONS.ALLOW, 'ALLOWED_BY_ROLE'];
  const isOwner = resource.ownerId !== undefined && resource.ownerId === subject.id;
  if (policyUse === POLICY_USE.REQUIRED_UNLESS_OWNER && isOwner) {
    return [DECISIONS.ALLOW, 'ALLOWED_BY_OWNERSHIP'];
  }
  return [DECISIONS.DENY, 'NO_POLICY_ALLOWS'];
}

/**
 * The full decision about one operation on one resource. Members and end users
 * share it, each with their own `access`, `tenant` and policies.
 *
 * Every step can only refuse, and the first refusal is final. A policy is
 * looked at last, so it cannot make up for a missing permission, a record of
 * another tenant or a resource that is not usable.
 *
 * @param access What roles give, from one of the two evaluators, or null.
 * @param tenant `{ organizationId }`, and `applicationId` for end users.
 * @param record The resource as stored, or null when there is none. Load it
 *   from the database: nothing in it may come from the request.
 * @param findPolicies Loads the active policies. Called only when needed.
 */
export async function decideOnResource({
  operation,
  access,
  tenant,
  record,
  findPolicies,
  now = new Date(),
  operations,
}) {
  const refuse = (reason, hasPermission) => ({
    decision: DECISIONS.DENY,
    reason,
    hasPermission,
    hasMatchingPolicy: false,
    policies: [],
    results: [],
    evaluatedAt: now,
  });

  const role = decide(access, operation.action);
  if (!role.isAllowed) return refuse(role.reason, false);

  const isInTenant =
    record?.organizationId === tenant.organizationId &&
    // Only for resources that belong to one application.
    (record.applicationId === undefined || record.applicationId === tenant.applicationId);
  if (!isInTenant) return refuse('RESOURCE_NOT_FOUND', true);
  if (!operation.resource.isUsable(record)) return refuse('RESOURCE_NOT_ACTIVE', true);

  const context = buildContext(operation, { access, tenant, record, now });
  const combined = evaluatePolicies(await findPolicies(), context, operations);
  const [decision, reason] =
    combined.decision === DECISIONS.NOT_APPLICABLE
      ? decideWithoutPolicy(operation, context)
      : [combined.decision, combined.reason];
  return {
    decision,
    reason,
    hasPermission: true,
    hasMatchingPolicy: combined.results.some(({ outcome }) => outcome === 'MATCHED'),
    /** Those that decided it. */
    policies: combined.deciding.map(({ policy: { id, version } }) => ({ id, version })),
    /** Every policy that was evaluated. For administrators only. */
    results: combined.results,
    evaluatedAt: now,
  };
}
