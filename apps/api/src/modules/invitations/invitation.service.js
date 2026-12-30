import { ERROR_CODES } from '@identityhub/shared';
import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { AppError, conflictError, notFoundError, rateLimitedError } from '../../lib/errors.js';
import { generateToken, hashToken } from '../../lib/tokens.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { findGrantableRoles } from '../roles/role.service.js';

const LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_SENDS = 5;

const isExpired = ({ expiresAt }) => expiresAt <= new Date();

const alreadyMemberError = (cause) =>
  conflictError(
    ERROR_CODES.ALREADY_A_MEMBER,
    'This person already belongs to the organization.',
    cause,
  );

const alreadyPendingError = (cause) =>
  conflictError(
    ERROR_CODES.INVITATION_ALREADY_PENDING,
    'This address already has a pending invitation. Resend or revoke it instead.',
    cause,
  );

function requirePending({ status }) {
  if (status !== 'PENDING') {
    throw conflictError(
      ERROR_CODES.INVITATION_NOT_PENDING,
      'This invitation has already been accepted, revoked or replaced.',
    );
  }
}

export function createInvitationService({ store, authorization, delivery, webAppUrl, logger }) {
  function requireDelivery() {
    if (!delivery.isAvailable) {
      throw new AppError({
        statusCode: 503,
        code: ERROR_CODES.INVITATION_DELIVERY_UNAVAILABLE,
        message: 'Invitations cannot be sent because email delivery is not set up.',
      });
    }
  }

  /**
   * Runs after the transaction commits, so nobody is sent a link that does not
   * work. If it fails the invitation remains, and can be sent again.
   */
  async function deliver(invitation, token) {
    // The token goes in the fragment, which browsers do not send to servers.
    const url = `${webAppUrl}/invitations/accept#token=${token}`;
    try {
      const { developmentUrl } = await delivery.deliver({
        to: invitation.invitedEmail,
        organizationName: invitation.organization.name,
        inviterName: invitation.invitedBy.name,
        url,
        expiresAt: invitation.expiresAt,
      });
      return { invitation, delivered: true, developmentUrl };
    } catch (err) {
      logger.error({ err, invitationId: invitation.id }, 'Invitation could not be delivered');
      return { invitation, delivered: false };
    }
  }

  async function findInvitation(tx, { organizationId, invitationId }) {
    const invitation = await tx.invitations.findById({ organizationId, invitationId });
    if (!invitation) throw notFoundError();
    return invitation;
  }

  const record = (tx, { auth, eventType, organizationId, invitationId, metadata }) =>
    tx.auditEvents.record({
      auth,
      organizationId,
      eventType,
      resourceType: 'invitation',
      resourceId: invitationId,
      metadata,
    });

  return {
    async create({ auth, organizationId, email, roleIds }) {
      const token = generateToken();

      const createInvitation = async (tx) => {
        const access = await authorization.authorizeChange(tx, {
          auth,
          organizationId,
          permission: PERMISSIONS.INVITATIONS_CREATE,
        });
        requireDelivery();
        const roles = await findGrantableRoles(tx, {
          authorization,
          access,
          organizationId,
          roleIds,
        });
        if (await tx.memberships.existsForEmail({ organizationId, normalizedEmail: email })) {
          throw alreadyMemberError();
        }

        await tx.invitations.closeExpired({ organizationId, invitedEmail: email });
        const invitationId = await tx.invitations.create({
          organizationId,
          invitedEmail: email,
          tokenHash: hashToken(token),
          invitedByUserId: auth.userId,
          expiresAt: new Date(Date.now() + LIFETIME_MS),
          roleIds,
        });
        await record(tx, {
          auth,
          eventType: AUDIT_EVENTS.INVITATION_CREATED,
          organizationId,
          invitationId,
          metadata: { roles: roles.map(({ key }) => key) },
        });
        return tx.invitations.findById({ organizationId, invitationId });
      };

      let invitation;
      try {
        invitation = await store.transaction(createInvitation);
      } catch (err) {
        throw isUniqueViolation(err, 'invitations_one_pending_per_email_idx')
          ? alreadyPendingError(err)
          : err;
      }
      return deliver(invitation, token);
    },

    async list({ auth, organizationId, ...query }) {
      await authorization.authorize(store, {
        auth,
        organizationId,
        permission: PERMISSIONS.INVITATIONS_READ,
      });
      return store.invitations.findPage({ organizationId, ...query });
    },

    async accept({ auth, token }) {
      const tokenHash = hashToken(token);
      const found = await store.invitations.findByTokenHash(tokenHash);
      if (!found) throw notFoundError();
      const { organizationId } = found;

      return store.transaction(async (tx) => {
        if (!(await tx.organizations.lockActive(organizationId))) throw notFoundError();
        // Read again under the lock. It may have been accepted, revoked or
        // resent, in which case this token no longer matches anything.
        const invitation = await tx.invitations.findByTokenHash(tokenHash);
        if (!invitation) throw notFoundError();

        // Checked first, so other people learn nothing about the invitation.
        if (invitation.invitedEmail !== auth.normalizedEmail) {
          throw new AppError({
            statusCode: 403,
            code: ERROR_CODES.INVITATION_EMAIL_MISMATCH,
            message: 'This invitation was sent to a different email address.',
          });
        }
        if (!auth.isEmailVerified) {
          throw new AppError({
            statusCode: 403,
            code: ERROR_CODES.EMAIL_NOT_VERIFIED,
            message: 'Verify your email address before accepting this invitation.',
          });
        }
        requirePending(invitation);
        if (isExpired(invitation)) {
          throw new AppError({
            statusCode: 410,
            code: ERROR_CODES.INVITATION_EXPIRED,
            message: 'This invitation has expired. Ask for a new one.',
          });
        }
        if (invitation.roles.length === 0) {
          throw conflictError(
            ERROR_CODES.INVALID_ROLES,
            'The roles in this invitation no longer exist. Ask for a new one.',
          );
        }
        if (
          await tx.memberships.existsForEmail({
            organizationId,
            normalizedEmail: auth.normalizedEmail,
          })
        ) {
          // Includes suspended members, who must not get back in this way.
          throw alreadyMemberError();
        }

        const membershipId = await tx.memberships.createActive({
          organizationId,
          userId: auth.userId,
          roleIds: invitation.roles.map(({ id }) => id),
        });
        await tx.invitations.markAccepted({ organizationId, invitationId: invitation.id });
        await record(tx, {
          auth,
          eventType: AUDIT_EVENTS.INVITATION_ACCEPTED,
          organizationId,
          invitationId: invitation.id,
          metadata: { membershipId, roles: invitation.roles.map(({ key }) => key) },
        });

        const [organization, membership] = [
          await tx.organizations.findActiveById(organizationId),
          await tx.memberships.findById({ organizationId, membershipId }),
        ];
        return { organization, membership };
      });
    },

    revoke({ auth, organizationId, invitationId }) {
      return store.transaction(async (tx) => {
        await authorization.authorizeChange(tx, {
          auth,
          organizationId,
          permission: PERMISSIONS.INVITATIONS_REVOKE,
        });
        requirePending(await findInvitation(tx, { organizationId, invitationId }));

        await tx.invitations.markRevoked({ organizationId, invitationId });
        await record(tx, {
          auth,
          eventType: AUDIT_EVENTS.INVITATION_REVOKED,
          organizationId,
          invitationId,
        });
        return findInvitation(tx, { organizationId, invitationId });
      });
    },

    async resend({ auth, organizationId, invitationId }) {
      const token = generateToken();
      const renewed = await store.transaction(async (tx) => {
        const access = await authorization.authorizeChange(tx, {
          auth,
          organizationId,
          permission: PERMISSIONS.INVITATIONS_CREATE,
        });
        requireDelivery();
        const invitation = await findInvitation(tx, { organizationId, invitationId });
        requirePending(invitation);
        // Resending offers the roles again, so it needs the same authority.
        authorization.requireCoverage(access, invitation.roles);

        if (invitation.sendCount >= MAX_SENDS) {
          throw conflictError(
            ERROR_CODES.INVITATION_RESEND_LIMIT,
            'This invitation has been sent too many times. Revoke it and create a new one.',
          );
        }
        const waitMs = invitation.lastSentAt.getTime() + RESEND_COOLDOWN_MS - Date.now();
        if (waitMs > 0) throw rateLimitedError(Math.ceil(waitMs / 1000));

        await tx.invitations.renew({
          organizationId,
          invitationId,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + LIFETIME_MS),
        });
        await record(tx, {
          auth,
          eventType: AUDIT_EVENTS.INVITATION_RESENT,
          organizationId,
          invitationId,
          metadata: { sendCount: invitation.sendCount + 1 },
        });
        return findInvitation(tx, { organizationId, invitationId });
      });
      return deliver(renewed, token);
    },
  };
}
