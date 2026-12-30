import { forbiddenError, notFoundError, unauthenticatedError } from '../../lib/errors.js';
import { createRequestMemo, decide, permissionsOf } from './access.js';
import { decideOnResource } from './decision.js';
import { DOMAINS, findOperation } from './operations.js';
import { DECISIONS } from './policies.js';

const oncePerRequest = createRequestMemo();

/** Null unless the end user, application and organization are active and belong together. */
async function loadAccess(store, endUser) {
  const { organizationId, applicationId, endUserId } = endUser?.owner ?? {};
  // A member of an organization is not an end user, and has none of these.
  if (!organizationId || !applicationId || !endUserId) return null;
  const roles = await store.endUserRoles.findActiveAccess({
    organizationId,
    applicationId,
    endUserId,
  });
  return roles && { roles, permissions: permissionsOf(roles) };
}

/** Uses the policies of the end user's own application, and no others. */
async function decideForEndUser(store, { access, endUser, action, resourceId }) {
  const domain = DOMAINS.DATA_PLANE;
  const { organizationId, applicationId } = endUser.owner;
  const operation = findOperation(domain, action);
  const tenant = { organizationId, applicationId };
  const record = await operation.resource.load(store, { ...tenant, resourceId });
  const decision = await decideOnResource({
    operation,
    access: access && { ...access, profile: endUser.profile },
    tenant,
    record,
    findPolicies: () => store.policies.findInForce({ ...tenant, domain, action }),
  });
  return { decision, record };
}

/**
 * Decides what an end user may do in the application they signed in to, from
 * the roles they have there now. Shares nothing with the authorization of
 * members except the final decision.
 *
 * `endUser` is always `req.endUser`.
 */
export const applicationAuthorizationService = {
  /** The decision itself, as `{ isAllowed, reason }`. Never throws for a refusal. */
  async evaluate(store, { endUser, permission }) {
    return decide(await loadAccess(store, endUser), permission);
  },

  /** The current roles and permissions. An end user without a role has none. */
  async getAccess(store, { endUser }) {
    const access = endUser
      ? await oncePerRequest(endUser, 'access', () => loadAccess(store, endUser))
      : null;
    // No longer active, which `createRequireEndUser` answers in the same way.
    if (!access) throw unauthenticatedError();
    return access;
  },

  async authorize(store, { endUser, permission }) {
    const access = await applicationAuthorizationService.getAccess(store, { endUser });
    if (!decide(access, permission).isAllowed) throw forbiddenError();
    return access;
  },

  /**
   * Requires that an end user may do something to one resource, and returns the
   * resource. Every refusal that depends on the resource is a 404, so that
   * trying IDs does not reveal which of them exist.
   */
  async authorizeOnResource(store, { endUser, action, resourceId }) {
    const access = await applicationAuthorizationService.getAccess(store, { endUser });
    if (!decide(access, action).isAllowed) throw forbiddenError();
    const { decision, record } = await decideForEndUser(store, {
      access,
      endUser,
      action,
      resourceId,
    });
    if (decision.decision !== DECISIONS.ALLOW) throw notFoundError();
    return record;
  },

  /** As in authorization.service.js, for an end user. */
  async evaluateOnResource(store, { endUser, action, resourceId }) {
    const access = await loadAccess(store, endUser);
    return (await decideForEndUser(store, { access, endUser, action, resourceId })).decision;
  },
};
