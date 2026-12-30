import { isDeepStrictEqual } from 'node:util';
import { ERROR_CODES } from '@identityhub/shared';
import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { conflictError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { OWNER_ROLE_KEY, SYSTEM_ROLES } from '../roles/system-roles.js';
import { slugify, withRandomSuffix } from './slug.js';

const MAX_SLUG_ATTEMPTS = 3;

const isSlugTaken = (err) => isUniqueViolation(err, 'organizations_slug_key');

const slugTakenError = (cause) =>
  conflictError(ERROR_CODES.SLUG_TAKEN, 'This slug is already in use. Choose another.', cause);

export function createOrganizationService({ store, authorization }) {
  /** Creates everything an organization needs, or nothing. */
  function createWithOwner({ auth, name, slug, metadata }) {
    return store.transaction(async (tx) => {
      const organization = await tx.organizations.create({ name, slug, metadata });
      const roles = await tx.roles.createSystemRoles({
        organizationId: organization.id,
        definitions: SYSTEM_ROLES,
      });
      const ownerRole = roles.find(({ key }) => key === OWNER_ROLE_KEY);
      await tx.memberships.createActive({
        organizationId: organization.id,
        userId: auth.userId,
        roleIds: [ownerRole.id],
      });
      await tx.auditEvents.record({
        auth,
        organizationId: organization.id,
        eventType: AUDIT_EVENTS.ORGANIZATION_CREATED,
        resourceType: 'organization',
        resourceId: organization.id,
        metadata: { name, slug },
      });
      const membership = await tx.memberships.findActiveAccess({
        organizationId: organization.id,
        userId: auth.userId,
      });
      return { organization, membership };
    });
  }

  return {
    async create({ auth, name, slug, metadata }) {
      if (slug) {
        try {
          return await createWithOwner({ auth, name, slug, metadata });
        } catch (err) {
          throw isSlugTaken(err) ? slugTakenError(err) : err;
        }
      }

      const base = slugify(name);
      for (let attempt = 1; ; attempt += 1) {
        const candidate = attempt === 1 ? base : withRandomSuffix(base);
        try {
          return await createWithOwner({ auth, name, slug: candidate, metadata });
        } catch (err) {
          // A failed statement ends its transaction, so each attempt is a new one.
          if (!isSlugTaken(err) || attempt === MAX_SLUG_ATTEMPTS) throw err;
        }
      }
    },

    /** Memberships with their organization, for the signed-in user only. */
    list({ auth, cursor, limit }) {
      return store.memberships.findPageForUser({ userId: auth.userId, cursor, limit });
    },

    async get({ auth, organizationId }) {
      const { membership } = await authorization.authorize(store, {
        auth,
        organizationId,
        permission: PERMISSIONS.ORGANIZATIONS_READ,
      });
      const organization = await store.organizations.findActiveById(organizationId);
      return { organization, membership };
    },

    async update({ auth, organizationId, changes }) {
      try {
        return await store.transaction(async (tx) => {
          const { membership } = await authorization.authorizeChange(tx, {
            auth,
            organizationId,
            permission: PERMISSIONS.ORGANIZATIONS_UPDATE,
          });
          const before = await tx.organizations.findActiveById(organizationId);
          const changedFields = Object.keys(changes).filter(
            (field) => !isDeepStrictEqual(changes[field], before[field]),
          );
          if (changedFields.length === 0) return { organization: before, membership };

          const organization = await tx.organizations.update({ organizationId, changes });
          // Metadata is customer content, so only the fact that it changed is kept.
          const values = Object.fromEntries(
            changedFields
              .filter((field) => field !== 'metadata')
              .map((field) => [field, { before: before[field], after: organization[field] }]),
          );
          await tx.auditEvents.record({
            auth,
            organizationId,
            eventType: AUDIT_EVENTS.ORGANIZATION_UPDATED,
            resourceType: 'organization',
            resourceId: organizationId,
            metadata: { changedFields, values },
          });
          return { organization, membership };
        });
      } catch (err) {
        throw isSlugTaken(err) ? slugTakenError(err) : err;
      }
    },

    deactivate({ auth, organizationId }) {
      return store.transaction(async (tx) => {
        await authorization.authorizeChange(tx, {
          auth,
          organizationId,
          permission: PERMISSIONS.ORGANIZATIONS_DEACTIVATE,
        });
        if (await tx.organizations.hasActiveApplications(organizationId)) {
          throw conflictError(
            ERROR_CODES.ORGANIZATION_HAS_ACTIVE_APPLICATIONS,
            'Disable the organization’s applications first. People may still be signing in to them.',
          );
        }

        await tx.organizations.deactivate(organizationId);
        const reason = 'ORGANIZATION_DEACTIVATED';
        await tx.sessions.revokeForOrganization({ organizationId, reason });
        const revokedEndUserSessions = await tx.endUserSessions.revokeForOrganization({
          organizationId,
          reason,
        });
        const revokedInvitations = await tx.invitations.revokeAllPending({ organizationId });
        await tx.auditEvents.record({
          auth,
          organizationId,
          eventType: AUDIT_EVENTS.ORGANIZATION_DEACTIVATED,
          resourceType: 'organization',
          resourceId: organizationId,
          metadata: { revokedInvitations, revokedEndUserSessions },
        });
      });
    },
  };
}
