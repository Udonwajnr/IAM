import { forbiddenError, notFoundError } from '../../lib/errors.js';
import { createRequestMemo, decide, permissionsOf } from './access.js';
import { decideOnResource } from './decision.js';
import { DOMAINS, findOperation } from './operations.js';
import { DECISIONS } from './policies.js';

const oncePerRequest = createRequestMemo();

async function loadAccess(store, { auth, organizationId }) {
  // An end user is not a member, whatever else is in the principal.
  if (!auth?.userId || !organizationId) return null;
  const { userId } = auth;
  const membership = await store.memberships.findActiveAccess({ userId, organizationId });
  return membership && { organizationId, membership, permissions: permissionsOf(membership.roles) };
}

/** `denial` is for the audit log. See `createDenialRecorder`. */
function deniedError({ organizationId }, { permission, reason, ...details }, message) {
  return Object.assign(forbiddenError(message), {
    denial: { organizationId, permission, reason, ...details },
  });
}

/** Policies for members belong to the organization, never to an application. */
function decideForMember(store, { access, organizationId, action, record }) {
  const domain = DOMAINS.CONTROL_PLANE;
  return decideOnResource({
    operation: findOperation(domain, action),
    access,
    tenant: { organizationId },
    record,
    findPolicies: () => store.policies.findInForce({ organizationId, domain, action }),
  });
}

/** Safe to show to members. Which policy it was is for administrators to look up. */
const POLICY_MESSAGES = {
  RESOURCE_NOT_ACTIVE: 'This is disabled, so it cannot be changed.',
  NO_POLICY_ALLOWS: 'No policy of the organization allows you to do this here.',
  DENIED_BY_POLICY: 'A policy of the organization does not allow you to do this here.',
  INVALID_POLICY: 'A policy of the organization is not valid, so this is not allowed.',
};

function requirePermission(access, permission) {
  const { isAllowed, reason } = decide(access, permission);
  if (isAllowed) return access;
  if (!access) throw notFoundError();
  throw deniedError(access, { permission, reason });
}

/**
 * Decides what a member may do in an organization, from their current roles and
 * never from their token. For end users, see application-authorization.service.js.
 *
 * `auth` is always `req.auth`.
 */
export const authorizationService = {
  /** The decision itself, as `{ isAllowed, reason }`. Never throws for a refusal. */
  async evaluate(store, { auth, organizationId, permission }) {
    return decide(await loadAccess(store, { auth, organizationId }), permission);
  },

  /**
   * Requires an active membership with a permission, and returns the access it
   * gives. Outsiders and suspended members get 404, as if the organization did
   * not exist. Members without the permission get 403.
   *
   * For route guards and reads. Access is loaded once for each request, so it
   * does not guard a write: use the two below for those.
   */
  async authorize(store, { auth, organizationId, permission }) {
    const access = auth
      ? await oncePerRequest(auth, organizationId, () =>
          loadAccess(store, { auth, organizationId }),
        )
      : null;
    return requirePermission(access, permission);
  },

  /**
   * Checks again inside a transaction, after locking the organization until it
   * ends. Changes to one organization therefore run one at a time, each seeing
   * the result of the last. This is what makes the final-owner rule and the
   * access check itself safe against concurrent requests.
   */
  async authorizeChange(tx, { auth, organizationId, permission }) {
    if (!(await tx.organizations.lockActive(organizationId))) throw notFoundError();
    return requirePermission(await loadAccess(tx, { auth, organizationId }), permission);
  },

  /**
   * For changes to an organization's data that cannot affect what a role or
   * member may do, such as its end users. The shared lock lets these run at the
   * same time as each other, but not as a change made under `authorizeChange`.
   * So the caller cannot be suspended, or a role deleted, halfway.
   */
  async authorizeDataChange(tx, { auth, organizationId, permission }) {
    if (!(await tx.organizations.lockActiveShared(organizationId))) throw notFoundError();
    return requirePermission(await loadAccess(tx, { auth, organizationId }), permission);
  },

  /**
   * Requires that the active policies allow an action on one resource. Call it
   * after `authorizeChange` or `authorizeDataChange`, whose `access` it needs,
   * and in the same transaction, so that the policies cannot change meanwhile.
   *
   * @param record The resource as it is in the database, locked by the caller.
   */
  async requirePolicies(tx, { access, action, record }) {
    const { organizationId } = access;
    const result = await decideForMember(tx, { access, organizationId, action, record });
    if (result.decision === DECISIONS.ALLOW) return;
    if (result.reason === 'RESOURCE_NOT_FOUND') throw notFoundError();
    const { type } = findOperation(DOMAINS.CONTROL_PLANE, action).resource;
    throw deniedError(
      access,
      {
        permission: action,
        reason: result.reason,
        policies: result.policies,
        resource: { type, id: record.id },
      },
      POLICY_MESSAGES[result.reason],
    );
  },

  /**
   * The full decision about a member and one resource, which it loads itself.
   * Never throws for a refusal. For explaining, not for guarding a change.
   */
  async evaluateOnResource(store, { auth, organizationId, action, resourceId }) {
    const access = await loadAccess(store, { auth, organizationId });
    const operation = findOperation(DOMAINS.CONTROL_PLANE, action);
    const record = await operation.resource.load(store, { organizationId, resourceId });
    return decideForMember(store, { access, organizationId, action, record });
  },

  /**
   * Requires that the caller holds every permission in `roles`. Used for roles
   * being granted or changed, so nobody can hand out more than they have, and
   * for the roles of a member being managed, so administrators cannot act on
   * owners.
   */
  requireCoverage(access, roles) {
    for (const permission of permissionsOf(roles)) {
      if (!access.permissions.has(permission)) {
        throw deniedError(
          access,
          { permission, reason: 'EXCEEDS_CALLER' },
          'This involves a role with more access than you have.',
        );
      }
    }
  },
};
