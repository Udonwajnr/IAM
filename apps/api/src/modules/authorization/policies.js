import { evaluateCondition, UNKNOWN, validateCondition } from './conditions.js';
import { findOperation, POLICY_USE, readAttribute, typeOfAttribute } from './operations.js';

export const EFFECTS = Object.freeze({ ALLOW: 'ALLOW', DENY: 'DENY' });

export const DECISIONS = Object.freeze({
  ALLOW: 'ALLOW',
  DENY: 'DENY',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
});

export const UNSUPPORTED_ACTION = Object.freeze({
  path: 'action',
  message: 'Policies cannot control this action in this domain',
});

/**
 * Finds every problem in the rule of a policy, as `{ path, message }`. Used
 * before storing one, before activating it, and before relying on it.
 */
export function validateRule({ domain, action, effect, condition }, operations) {
  const operation = findOperation(domain, action, operations);
  if (!operation) {
    return [UNSUPPORTED_ACTION];
  }
  const issues = validateCondition(condition, {
    typeOf: (path) => typeOfAttribute(operation, path),
  });
  if (effect === EFFECTS.ALLOW && operation.policyUse === POLICY_USE.RESTRICTS) {
    issues.unshift({
      path: 'effect',
      message: 'Roles already allow this action, so only DENY has an effect',
    });
  } else if (!Object.hasOwn(EFFECTS, effect)) {
    issues.unshift({ path: 'effect', message: 'Must be ALLOW or DENY' });
  }
  return issues;
}

/**
 * What one policy says about a request:
 *
 * - `MATCHED`: its condition is met.
 * - `UNKNOWN`: a value it needs is missing or of the wrong type.
 * - `NOT_MATCHED`: its condition is not met.
 * - `INVALID`: it could not be evaluated.
 */
function evaluatePolicy(policy, context, operations) {
  try {
    if (validateRule(policy, operations).length > 0) return 'INVALID';
    const answer = evaluateCondition(policy.condition, (path) => readAttribute(context, path));
    if (answer === UNKNOWN) return 'UNKNOWN';
    return answer ? 'MATCHED' : 'NOT_MATCHED';
  } catch {
    // The refusal that follows names the policy.
    return 'INVALID';
  }
}

/**
 * Combines the active policies of one operation. The order does not matter:
 *
 * 1. A policy that cannot be evaluated refuses, because it may be a DENY.
 * 2. A DENY refuses when it matches, or when that is unknown.
 * 3. An ALLOW allows only when it matches.
 * 4. Otherwise no policy applies.
 */
export function evaluatePolicies(policies, context, operations) {
  const results = policies.map((policy) => ({
    policy,
    outcome: evaluatePolicy(policy, context, operations),
  }));
  const isDeny = ({ policy, outcome }) =>
    policy.effect === EFFECTS.DENY && ['MATCHED', 'UNKNOWN'].includes(outcome);
  const isAllow = ({ policy, outcome }) => policy.effect === EFFECTS.ALLOW && outcome === 'MATCHED';

  for (const [decision, reason, applies] of [
    [DECISIONS.DENY, 'INVALID_POLICY', ({ outcome }) => outcome === 'INVALID'],
    [DECISIONS.DENY, 'DENIED_BY_POLICY', isDeny],
    [DECISIONS.ALLOW, 'ALLOWED_BY_POLICY', isAllow],
  ]) {
    const deciding = results.filter(applies);
    if (deciding.length > 0) return { decision, reason, deciding, results };
  }
  return { decision: DECISIONS.NOT_APPLICABLE, reason: null, deciding: [], results };
}
