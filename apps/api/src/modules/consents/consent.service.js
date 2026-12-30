import { notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';

/**
 * Shows and revokes what end users allowed clients to do. Revoking also ends
 * everything that the client received, and codes it has not used yet. Tokens
 * that an API verifies by itself stay valid until they expire.
 */
export function createConsentService({ store, authorization }) {
  async function revoke(tx, { consent, auth, revokedBy }) {
    const { organizationId, endUserId, applicationId, id: consentId } = consent;
    if (!(await tx.oauthConsents.revoke({ organizationId, consentId }))) return;
    const revokedSessions = await tx.endUserSessions.revokeForClient({
      organizationId,
      applicationId,
      endUserId,
      reason: 'CONSENT_REVOKED',
    });
    await tx.auditEvents.record({
      auth,
      organizationId,
      eventType: AUDIT_EVENTS.OAUTH_CONSENT_REVOKED,
      resourceType: 'oauth_consent',
      resourceId: consentId,
      metadata: { applicationId, endUserId, revokedBy, revokedSessions },
    });
  }

  return {
    async list({ auth, organizationId, endUserId, cursor, limit }) {
      const permission = PERMISSIONS.END_USERS_MANAGE_CONSENTS;
      await authorization.authorize(store, { auth, organizationId, permission });
      if (!(await store.endUsers.findById({ organizationId, endUserId }))) throw notFoundError();
      return store.oauthConsents.findPage({ organizationId, endUserId, cursor, limit });
    },

    /** By an administrator. */
    revokeForMember({ auth, organizationId, endUserId, consentId }) {
      return store.transaction(async (tx) => {
        const permission = PERMISSIONS.END_USERS_MANAGE_CONSENTS;
        await authorization.authorizeDataChange(tx, { auth, organizationId, permission });
        // Locked, so that this cannot meet a client that is receiving tokens.
        if (!(await tx.endUsers.findByIdForUpdate({ organizationId, endUserId }))) {
          throw notFoundError();
        }
        const consent = await tx.oauthConsents.findById({ organizationId, endUserId, consentId });
        if (!consent) throw notFoundError();
        await revoke(tx, { consent, auth, revokedBy: 'ADMINISTRATOR' });
      });
    },

    /** The consent of the caller for the application they are signed in to. */
    async getOwn({ endUser }) {
      const consent = await store.oauthConsents.find(endUser.owner);
      if (!consent || consent.revokedAt) throw notFoundError();
      return consent;
    },

    revokeOwn({ endUser }) {
      const { owner, request } = endUser;
      return store.transaction(async (tx) => {
        const { organizationId, endUserId } = owner;
        if (!(await tx.organizations.lockActiveShared(organizationId))) throw notFoundError();
        await tx.endUsers.findByIdForUpdate({ organizationId, endUserId });
        const consent = await tx.oauthConsents.find(owner);
        if (!consent || consent.revokedAt) throw notFoundError();
        await revoke(tx, { consent, auth: { request }, revokedBy: 'END_USER' });
      });
    },
  };
}
