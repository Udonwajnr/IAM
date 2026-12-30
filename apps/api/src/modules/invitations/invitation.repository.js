import { pageArguments } from '../../lib/pagination.js';
import { roleSelect, toRole } from '../roles/role.repository.js';

// The token hash is left out, so it cannot reach a response by accident.
const invitationSelect = {
  id: true,
  organizationId: true,
  invitedEmail: true,
  status: true,
  sendCount: true,
  lastSentAt: true,
  expiresAt: true,
  acceptedAt: true,
  revokedAt: true,
  createdAt: true,
  updatedAt: true,
  organization: { select: { name: true } },
  invitedBy: { select: { id: true, name: true } },
  roles: { select: { role: { select: roleSelect } } },
};

const toInvitation = ({ roles, ...invitation }) => ({
  ...invitation,
  roles: roles.map(({ role }) => toRole(role)),
});

/** An invitation past its date counts as expired even while stored as PENDING. */
function statusFilter(status) {
  const now = new Date();
  if (status === 'PENDING') return { status, expiresAt: { gt: now } };
  if (status === 'EXPIRED') {
    return { OR: [{ status }, { status: 'PENDING', expiresAt: { lte: now } }] };
  }
  return { status };
}

export function createInvitationRepository(client) {
  return {
    async findPage({ organizationId, status, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit, order: 'desc' });
      const invitations = await client.invitation.findMany({
        where: { ...where, ...statusFilter(status), organizationId },
        select: invitationSelect,
        ...page,
      });
      return invitations.map(toInvitation);
    },

    async findById({ organizationId, invitationId }) {
      const invitation = await client.invitation.findUnique({
        where: { organizationId_id: { organizationId, id: invitationId } },
        select: invitationSelect,
      });
      return invitation && toInvitation(invitation);
    },

    /** Not limited to a tenant: the token itself identifies the invitation. */
    async findByTokenHash(tokenHash) {
      const invitation = await client.invitation.findUnique({
        where: { tokenHash },
        select: invitationSelect,
      });
      return invitation && toInvitation(invitation);
    },

    /** Closes a PENDING invitation that ran out, making room for a new one. */
    async closeExpired({ organizationId, invitedEmail }) {
      await client.invitation.updateMany({
        where: {
          organizationId,
          invitedEmail,
          status: 'PENDING',
          expiresAt: { lte: new Date() },
        },
        data: { status: 'EXPIRED' },
      });
    },

    async create({ organizationId, invitedEmail, tokenHash, invitedByUserId, expiresAt, roleIds }) {
      const { id } = await client.invitation.create({
        data: { organizationId, invitedEmail, tokenHash, invitedByUserId, expiresAt },
        select: { id: true },
      });
      await client.invitationRole.createMany({
        data: roleIds.map((roleId) => ({ organizationId, invitationId: id, roleId })),
      });
      return id;
    },

    /** Replaces the token, so the previous link stops working. */
    async renew({ organizationId, invitationId, tokenHash, expiresAt }) {
      await client.invitation.update({
        where: { organizationId_id: { organizationId, id: invitationId } },
        data: { tokenHash, expiresAt, lastSentAt: new Date(), sendCount: { increment: 1 } },
      });
    },

    async markAccepted({ organizationId, invitationId }) {
      await client.invitation.update({
        where: { organizationId_id: { organizationId, id: invitationId } },
        data: { status: 'ACCEPTED', acceptedAt: new Date() },
      });
    },

    async markRevoked({ organizationId, invitationId }) {
      await client.invitation.update({
        where: { organizationId_id: { organizationId, id: invitationId } },
        data: { status: 'REVOKED', revokedAt: new Date() },
      });
    },

    async revokeAllPending({ organizationId }) {
      const { count } = await client.invitation.updateMany({
        where: { organizationId, status: 'PENDING' },
        data: { status: 'REVOKED', revokedAt: new Date() },
      });
      return count;
    },
  };
}
