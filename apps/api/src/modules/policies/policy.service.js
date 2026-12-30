import { isDeepStrictEqual } from 'node:util';
import { ERROR_CODES } from '@identityhub/shared';
import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { AppError, conflictError, notFoundError, validationError } from '../../lib/errors.js';
import { OUTCOMES } from '../audit/audit-catalog.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { findOperation } from '../authorization/operations.js';
import { UNSUPPORTED_ACTION, validateRule } from '../authorization/policies.js';
import { keyTakenError } from '../roles/role.service.js';

const MAX_POLICIES = 200;

const isSameRule = (a, b) => a.effect === b.effect && isDeepStrictEqual(a.condition, b.condition);

/**
 * Manages policies. All of it is decided by roles alone, never by policies, so
 * that a mistake in a policy cannot lock everyone out of correcting it.
 *
 * Every change takes the exclusive lock on the organization. A change to its
 * data that is decided by policies holds the shared one, so it sees the
 * policies from either before or after, and is finished before they change.
 */
export function createPolicyService({ store, authorization, applicationAuthorization }) {
  const authorizeRead = ({ auth, organizationId }) =>
    authorization.authorize(store, { auth, organizationId, permission: PERMISSIONS.POLICIES_READ });

  async function findPolicy(repositories, { organizationId, policyId }) {
    const policy = await repositories.policies.findById({ organizationId, policyId });
    if (!policy) throw notFoundError();
    return policy;
  }

  /** Authorizes a change to a policy, and returns the policy as it is now. */
  async function authorizePolicyChange(tx, input) {
    const { auth, organizationId, policyId, permission, expectedRevision } = input;
    await authorization.authorizeChange(tx, { auth, organizationId, permission });
    const policy = await findPolicy(tx, { organizationId, policyId });
    if (expectedRevision !== undefined && expectedRevision !== policy.revision) {
      throw conflictError(
        ERROR_CODES.POLICY_CHANGED,
        'Someone has changed this policy since. Look at it again first.',
      );
    }
    return policy;
  }

  async function requireOwnApplication(repositories, { organizationId, applicationId }) {
    if (applicationId === null) return;
    if (!(await repositories.applications.exists({ organizationId, applicationId }))) {
      throw new AppError({
        statusCode: 400,
        code: ERROR_CODES.INVALID_APPLICATION,
        message: 'The application does not exist here.',
      });
    }
  }

  // Conditions are left out: they may name people. The versions keep them.
  const record = (repositories, { auth, organizationId, policy, eventType, metadata }) =>
    repositories.auditEvents.record({
      auth,
      organizationId,
      eventType,
      resourceType: 'policy',
      resourceId: policy.id,
      metadata: {
        key: policy.key,
        domain: policy.domain,
        action: policy.action,
        ...(policy.applicationId && { applicationId: policy.applicationId }),
        ...metadata,
      },
    });

  return {
    async list({ auth, organizationId, ...query }) {
      await authorizeRead({ auth, organizationId });
      return store.policies.findPage({ organizationId, ...query });
    },

    async get({ auth, organizationId, policyId }) {
      await authorizeRead({ auth, organizationId });
      return findPolicy(store, { organizationId, policyId });
    },

    async listVersions({ auth, organizationId, policyId, cursor, limit }) {
      await authorizeRead({ auth, organizationId });
      await findPolicy(store, { organizationId, policyId });
      return store.policies.findVersionPage({ organizationId, policyId, cursor, limit });
    },

    /** Checks a rule without storing it, and returns what is wrong with it. */
    async validate({ auth, organizationId, rule }) {
      const permission = PERMISSIONS.POLICIES_CREATE;
      await authorization.authorize(store, { auth, organizationId, permission });
      await requireOwnApplication(store, { organizationId, applicationId: rule.applicationId });
      const issues = validateRule(rule);
      await record(store, {
        auth,
        organizationId,
        policy: rule,
        eventType: AUDIT_EVENTS.POLICY_VALIDATED,
        outcome: issues.length === 0 ? OUTCOMES.SUCCESS : OUTCOMES.FAILURE,
        metadata: { isValid: issues.length === 0 },
      });
      return issues;
    },

    async create({ auth, organizationId, fields }) {
      try {
        return await store.transaction(async (tx) => {
          const permission = PERMISSIONS.POLICIES_CREATE;
          await authorization.authorizeChange(tx, { auth, organizationId, permission });
          await requireOwnApplication(tx, { organizationId, applicationId: fields.applicationId });
          const issues = validateRule(fields);
          if (issues.length > 0) throw validationError(issues);
          if ((await tx.policies.count({ organizationId })) >= MAX_POLICIES) {
            throw conflictError(
              ERROR_CODES.POLICY_LIMIT_REACHED,
              `An organization can have at most ${MAX_POLICIES} policies.`,
            );
          }
          const policyId = await tx.policies.create({
            ...fields,
            organizationId,
            userId: auth.userId,
          });
          const policy = await findPolicy(tx, { organizationId, policyId });
          await record(tx, {
            auth,
            organizationId,
            policy,
            eventType: AUDIT_EVENTS.POLICY_CREATED,
            metadata: { effect: policy.effect },
          });
          return policy;
        });
      } catch (err) {
        throw isUniqueViolation(err, 'authorization_policies_organization_id_key_key')
          ? keyTakenError(err)
          : err;
      }
    },

    /** Changes the draft. Decisions stay the same until it is activated. */
    update({ auth, organizationId, policyId, changes, expectedRevision }) {
      return store.transaction(async (tx) => {
        const policy = await authorizePolicyChange(tx, {
          auth,
          organizationId,
          policyId,
          permission: PERMISSIONS.POLICIES_UPDATE,
          expectedRevision,
        });
        const issues = validateRule({ ...policy, ...changes });
        if (issues.length > 0) throw validationError(issues);
        const changedFields = Object.keys(changes).filter(
          (field) => !isDeepStrictEqual(changes[field], policy[field]),
        );
        if (changedFields.length === 0) return policy;

        await tx.policies.updateDraft({ organizationId, policyId, userId: auth.userId, changes });
        const updated = await findPolicy(tx, { organizationId, policyId });
        await record(tx, {
          auth,
          organizationId,
          policy: updated,
          eventType: AUDIT_EVENTS.POLICY_UPDATED,
          metadata: { changedFields, revision: updated.revision },
        });
        return updated;
      });
    },

    /**
     * Puts the draft into force as a new version. A draft that is the same as
     * the latest version uses that one again, so versions show real changes.
     */
    activate({ auth, organizationId, policyId, expectedRevision }) {
      return store.transaction(async (tx) => {
        const policy = await authorizePolicyChange(tx, {
          auth,
          organizationId,
          policyId,
          permission: PERMISSIONS.POLICIES_ACTIVATE,
          expectedRevision,
        });
        // It was valid when it was stored, but what is supported may have changed.
        const issues = validateRule(policy);
        if (issues.length > 0) {
          throw new AppError({
            statusCode: 409,
            code: ERROR_CODES.INVALID_POLICY,
            message: 'This policy is not valid and cannot be activated.',
            details: issues,
          });
        }

        const latest = await tx.policies.findLatestVersion({ organizationId, policyId });
        const isUnchanged = latest !== null && isSameRule(latest, policy);
        if (isUnchanged && policy.status === 'ACTIVE') return policy;
        const { id: versionId, version } = isUnchanged
          ? latest
          : await tx.policies.createVersion({
              organizationId,
              policyId,
              userId: auth.userId,
              version: (latest?.version ?? 0) + 1,
              effect: policy.effect,
              condition: policy.condition,
            });
        await tx.policies.activate({ organizationId, policyId, versionId });
        await record(tx, {
          auth,
          organizationId,
          policy,
          eventType: AUDIT_EVENTS.POLICY_ACTIVATED,
          metadata: {
            effect: policy.effect,
            version,
            replacedVersion: policy.activeVersion?.version ?? null,
          },
        });
        return findPolicy(tx, { organizationId, policyId });
      });
    },

    disable({ auth, organizationId, policyId }) {
      return store.transaction(async (tx) => {
        const policy = await authorizePolicyChange(tx, {
          auth,
          organizationId,
          policyId,
          permission: PERMISSIONS.POLICIES_DISABLE,
        });
        if (policy.status !== 'ACTIVE') {
          throw conflictError(
            ERROR_CODES.INVALID_STATUS_CHANGE,
            'Only an active policy can be disabled.',
          );
        }
        await tx.policies.disable({ organizationId, policyId });
        await record(tx, {
          auth,
          organizationId,
          policy,
          eventType: AUDIT_EVENTS.POLICY_DISABLED,
          metadata: { effect: policy.activeVersion.effect, version: policy.activeVersion.version },
        });
        return findPolicy(tx, { organizationId, policyId });
      });
    },

    /** Refused while active, so that deleting is never a way around disabling. */
    remove({ auth, organizationId, policyId }) {
      return store.transaction(async (tx) => {
        const policy = await authorizePolicyChange(tx, {
          auth,
          organizationId,
          policyId,
          permission: PERMISSIONS.POLICIES_DELETE,
        });
        if (policy.status === 'ACTIVE') {
          throw conflictError(ERROR_CODES.POLICY_ACTIVE, 'Disable this policy first.');
        }
        await tx.policies.markDeleted({ organizationId, policyId });
        await record(tx, {
          auth,
          organizationId,
          policy,
          eventType: AUDIT_EVENTS.POLICY_DELETED,
        });
      });
    },

    /**
     * Explains what a member or end user may do, with the same code that
     * decides it for real. Changes nothing and gives nobody access.
     */
    async evaluate({ auth, organizationId, question }) {
      const permission = PERMISSIONS.POLICIES_EVALUATE;
      await authorization.authorize(store, { auth, organizationId, permission });
      const { domain, action, resourceId } = question;
      if (!findOperation(domain, action)) throw validationError([UNSUPPORTED_ACTION]);

      if (domain === 'CONTROL_PLANE') {
        const { membershipId } = question;
        const member = await store.memberships.findById({ organizationId, membershipId });
        if (!member) throw notFoundError();
        return authorization.evaluateOnResource(store, {
          auth: { userId: member.user.id },
          organizationId,
          action,
          resourceId,
        });
      }

      const { applicationId, endUserId } = question;
      const owner = { organizationId, applicationId, endUserId };
      const profile = await store.endUsers.findById(owner);
      if (!profile || !(await store.applications.exists(owner))) throw notFoundError();
      return applicationAuthorization.evaluateOnResource(store, {
        endUser: { owner, profile },
        action,
        resourceId,
      });
    },
  };
}
