import { ERROR_CODES } from '@identityhub/shared';
import { conflictError, notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { isOwnerRole } from '../roles/role.repository.js';
import { MAX_ROLES } from '../roles/role.schemas.js';
import { alreadyAssignedError, findGrantableRoles } from '../roles/role.service.js';

const isActiveOwner = ({ status, roles }) => status === 'ACTIVE' && roles.some(isOwnerRole);

/** Call only while the organization is locked, or two requests could both pass. */
async function requireAnotherOwner(store, { organizationId, membershipId }) {
  if ((await store.memberships.countOtherActiveOwners({ organizationId, membershipId })) === 0) {
    throw conflictError(
      ERROR_CODES.LAST_OWNER,
      'An organization needs at least one active owner. Make someone else an owner first.',
    );
  }
}

export function createMembershipService({ store, authorization }) {
  async function findMember(repositories, { organizationId, membershipId }) {
    const member = await repositories.memberships.findById({ organizationId, membershipId });
    if (!member) throw notFoundError();
    return member;
  }

  /** Authorizes a change to a member and returns the member as it is now. */
  async function authorizeMemberChange(tx, { auth, organizationId, membershipId, permission }) {
    const access = await authorization.authorizeChange(tx, {
      auth,
      organizationId,
      permission,
    });
    const member = await findMember(tx, { organizationId, membershipId });
    authorization.requireCoverage(access, member.roles);
    return { access, member };
  }

  const recordRoleChange = (tx, { auth, organizationId, member, role, eventType }) =>
    tx.auditEvents.record({
      auth,
      organizationId,
      eventType,
      resourceType: 'membership',
      resourceId: member.id,
      metadata: { userId: member.user.id, roleId: role.id, role: role.key },
    });

  return {
    async list({ auth, organizationId, ...query }) {
      await authorization.authorize(store, {
        auth,
        organizationId,
        permission: PERMISSIONS.MEMBERS_READ,
      });
      return store.memberships.findPage({ organizationId, ...query });
    },

    async get({ auth, organizationId, membershipId }) {
      await authorization.authorize(store, {
        auth,
        organizationId,
        permission: PERMISSIONS.MEMBERS_READ,
      });
      return findMember(store, { organizationId, membershipId });
    },

    async getAccount({ auth, organizationId, membershipId }) {
      await authorization.authorize(store, {
        auth,
        organizationId,
        permission: PERMISSIONS.MEMBERS_READ_ACCOUNT,
      });
      const account = await store.memberships.findAccount({ organizationId, membershipId });
      if (!account) throw notFoundError();
      return account;
    },

    update({ auth, organizationId, membershipId, changes }) {
      return store.transaction(async (tx) => {
        const { access, member } = await authorizeMemberChange(tx, {
          auth,
          organizationId,
          membershipId,
          permission: PERMISSIONS.MEMBERS_UPDATE,
        });
        const record = (eventType, metadata) =>
          tx.auditEvents.record({
            auth,
            organizationId,
            eventType,
            resourceType: 'membership',
            resourceId: membershipId,
            metadata: { ...metadata, userId: member.user.id },
          });

        const status = changes.status ?? member.status;
        const roles = changes.roleIds
          ? await findGrantableRoles(tx, {
              authorization,
              access,
              organizationId,
              roleIds: changes.roleIds,
            })
          : member.roles;

        if (member.status === 'INVITED' && status !== member.status) {
          throw conflictError(
            ERROR_CODES.INVALID_STATUS_CHANGE,
            'This person has not joined the organization yet.',
          );
        }
        if (isActiveOwner(member) && !isActiveOwner({ status, roles })) {
          await requireAnotherOwner(tx, { organizationId, membershipId });
        }

        const keysBefore = member.roles.map(({ key }) => key).sort();
        const keysAfter = roles.map(({ key }) => key).sort();
        if (keysBefore.join() !== keysAfter.join()) {
          await tx.memberships.replaceRoles({
            organizationId,
            membershipId,
            roleIds: changes.roleIds,
          });
          await record(AUDIT_EVENTS.MEMBERSHIP_ROLES_CHANGED, {
            before: keysBefore,
            after: keysAfter,
          });
        }

        if (status !== member.status) {
          await tx.memberships.updateStatus({ organizationId, membershipId, status });
          if (status === 'SUSPENDED') {
            await tx.sessions.revokeForMember({
              organizationId,
              userId: member.user.id,
              reason: 'MEMBERSHIP_SUSPENDED',
            });
          }
          await record(
            status === 'SUSPENDED'
              ? AUDIT_EVENTS.MEMBERSHIP_SUSPENDED
              : AUDIT_EVENTS.MEMBERSHIP_REACTIVATED,
          );
        }

        return findMember(tx, { organizationId, membershipId });
      });
    },

    addRole({ auth, organizationId, membershipId, roleId }) {
      return store.transaction(async (tx) => {
        const { access, member } = await authorizeMemberChange(tx, {
          auth,
          organizationId,
          membershipId,
          permission: PERMISSIONS.MEMBERS_UPDATE,
        });
        const [role] = await findGrantableRoles(tx, {
          authorization,
          access,
          organizationId,
          roleIds: [roleId],
        });
        if (member.roles.some(({ id }) => id === role.id)) throw alreadyAssignedError();
        if (member.roles.length >= MAX_ROLES) {
          throw conflictError(
            ERROR_CODES.ROLE_LIMIT_REACHED,
            `A member can have at most ${MAX_ROLES} roles.`,
          );
        }

        await tx.memberships.addRole({ organizationId, membershipId, roleId: role.id });
        const eventType = AUDIT_EVENTS.MEMBERSHIP_ROLE_ASSIGNED;
        await recordRoleChange(tx, { auth, organizationId, member, role, eventType });
        return role;
      });
    },

    removeRole({ auth, organizationId, membershipId, roleId }) {
      return store.transaction(async (tx) => {
        const { member } = await authorizeMemberChange(tx, {
          auth,
          organizationId,
          membershipId,
          permission: PERMISSIONS.MEMBERS_UPDATE,
        });
        const role = member.roles.find(({ id }) => id === roleId.toLowerCase());
        if (!role) throw notFoundError();
        if (isActiveOwner(member) && isOwnerRole(role)) {
          await requireAnotherOwner(tx, { organizationId, membershipId });
        }
        if (member.roles.length === 1) {
          throw conflictError(
            ERROR_CODES.LAST_ROLE,
            'A member needs at least one role. Assign another first, or remove the member.',
          );
        }

        await tx.memberships.removeRole({ organizationId, membershipId, roleId: role.id });
        const eventType = AUDIT_EVENTS.MEMBERSHIP_ROLE_REMOVED;
        await recordRoleChange(tx, { auth, organizationId, member, role, eventType });
      });
    },

    remove({ auth, organizationId, membershipId }) {
      return store.transaction(async (tx) => {
        const { member } = await authorizeMemberChange(tx, {
          auth,
          organizationId,
          membershipId,
          permission: PERMISSIONS.MEMBERS_REMOVE,
        });
        if (isActiveOwner(member)) {
          await requireAnotherOwner(tx, { organizationId, membershipId });
        }

        await tx.memberships.remove({ organizationId, membershipId });
        await tx.auditEvents.record({
          auth,
          organizationId,
          eventType: AUDIT_EVENTS.MEMBERSHIP_REMOVED,
          resourceType: 'membership',
          resourceId: membershipId,
          metadata: { userId: member.user.id, roles: member.roles.map(({ key }) => key) },
        });
      });
    },
  };
}
