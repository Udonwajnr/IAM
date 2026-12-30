import { ERROR_CODES } from '@identityhub/shared';
import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { conflictError, notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { ssoProviderOf } from './end-user-identity.repository.js';

const MAX_IDENTITIES = 20;

/**
 * Manages which external accounts belong to an end user. An identity is only
 * ever attached to the end user an administrator names. A matching email never
 * links, suggests or merges anything.
 */
export function createEndUserIdentityService({ store, authorization }) {
  async function authorizeIdentityChange(tx, { auth, organizationId, endUserId }) {
    await authorization.authorizeDataChange(tx, {
      auth,
      organizationId,
      permission: PERMISSIONS.END_USERS_MANAGE_IDENTITIES,
    });
    if (!(await tx.endUsers.findByIdForUpdate({ organizationId, endUserId }))) {
      throw notFoundError();
    }
  }

  /** Who vouches for the accounts of a connection. It cannot change afterwards. */
  async function readConnection(tx, { organizationId, ssoConnectionId }) {
    const connection = await tx.ssoConnections.findById({
      organizationId,
      connectionId: ssoConnectionId,
    });
    if (!connection?.issuer) {
      throw conflictError(
        ERROR_CODES.INVALID_SSO_CONNECTION,
        'The organization has no such connection, or it has no issuer yet.',
      );
    }
    return { provider: ssoProviderOf(ssoConnectionId), ssoConnectionId, issuer: connection.issuer };
  }

  const record = (tx, { auth, organizationId, endUserId, eventType, metadata }) =>
    tx.auditEvents.record({
      auth,
      organizationId,
      eventType,
      resourceType: 'end_user',
      resourceId: endUserId,
      metadata,
    });

  return {
    async list({ auth, organizationId, endUserId, cursor, limit }) {
      await authorization.authorize(store, {
        auth,
        organizationId,
        permission: PERMISSIONS.END_USERS_READ,
      });
      if (!(await store.endUsers.findById({ organizationId, endUserId }))) throw notFoundError();
      return store.endUserIdentities.findPage({ organizationId, endUserId, cursor, limit });
    },

    /**
     * Links an external account. For one of a connection this is the only way to
     * link an account that exists: signing in never does it.
     */
    async add({ auth, organizationId, endUserId, ssoConnectionId, providerSubject, ...input }) {
      const { email } = input;
      try {
        return await store.transaction(async (tx) => {
          await authorizeIdentityChange(tx, { auth, organizationId, endUserId });
          const count = await tx.endUserIdentities.count({ organizationId, endUserId });
          if (count >= MAX_IDENTITIES) {
            throw conflictError(
              ERROR_CODES.IDENTITY_LIMIT_REACHED,
              `An end user can have at most ${MAX_IDENTITIES} identities.`,
            );
          }

          const source = ssoConnectionId
            ? await readConnection(tx, { organizationId, ssoConnectionId })
            : { provider: input.provider };
          const { provider } = source;
          await tx.endUserIdentities.removeOfDeletedEndUser({
            organizationId,
            provider,
            providerSubject,
          });
          const identity = await tx.endUserIdentities.create({
            organizationId,
            endUserId,
            ...source,
            providerSubject,
            email,
          });
          await record(tx, {
            auth,
            organizationId,
            endUserId,
            eventType: AUDIT_EVENTS.END_USER_IDENTITY_ADDED,
            metadata: { identityId: identity.id, provider },
          });
          return identity;
        });
      } catch (err) {
        if (
          isUniqueViolation(err, 'end_user_identities_organization_id_provider_provider_subje_key')
        ) {
          throw conflictError(
            ERROR_CODES.IDENTITY_ALREADY_LINKED,
            'This external account already belongs to an end user of this organization.',
            err,
          );
        }
        throw err;
      }
    },

    /**
     * Also ends the end user's sessions. An identity is often removed because
     * the external account is no longer trusted, and a session does not record
     * which identity started it.
     */
    remove({ auth, organizationId, endUserId, identityId }) {
      return store.transaction(async (tx) => {
        await authorizeIdentityChange(tx, { auth, organizationId, endUserId });
        const identity = await tx.endUserIdentities.remove({
          organizationId,
          endUserId,
          identityId,
        });
        if (!identity) throw notFoundError();

        const revokedSessions = await tx.endUserSessions.revokeForEndUser({
          organizationId,
          endUserId,
          reason: 'IDENTITY_REMOVED',
        });
        await record(tx, {
          auth,
          organizationId,
          endUserId,
          eventType: AUDIT_EVENTS.END_USER_IDENTITY_REMOVED,
          metadata: { identityId, provider: identity.provider, revokedSessions },
        });
      });
    },
  };
}
