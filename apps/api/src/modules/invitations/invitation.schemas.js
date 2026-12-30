import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';
import { emailInput, pageOf, timestamp } from '../../lib/schemas.js';
import { TOKEN_PATTERN } from '../../lib/tokens.js';
import { roleIdsInput, roleSummaryResponse, toRoleSummary } from '../roles/role.schemas.js';

const INVITATION_STATUSES = ['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED'];

export const invitationParams = z.strictObject({
  organizationId: z.uuid(),
  invitationId: z.uuid(),
});

export const invitationTokenParams = z.strictObject({
  token: z.string().regex(TOKEN_PATTERN, 'Invalid token'),
});

export const listInvitationsQuery = z.strictObject({
  ...paginationQuery,
  status: z.enum(INVITATION_STATUSES).optional(),
});

export const createInvitationBody = z.strictObject({ email: emailInput, roleIds: roleIdsInput });

export const invitationResponse = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  status: z.enum(INVITATION_STATUSES),
  roles: z.array(roleSummaryResponse),
  invitedBy: z.strictObject({ id: z.uuid(), name: z.string().nullable() }),
  sendCount: z.number().int(),
  lastSentAt: timestamp,
  expiresAt: timestamp,
  acceptedAt: timestamp.nullable(),
  revokedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const sentInvitationResponse = z.strictObject({
  ...invitationResponse.shape,
  delivered: z
    .boolean()
    .describe('False when the invitation exists but could not be sent. Resend it.'),
  developmentUrl: z.url().optional().describe('Development only. Never present in production.'),
});

export const invitationPageResponse = pageOf(invitationResponse);

export function toInvitationResponse(invitation) {
  const hasRunOut = invitation.status === 'PENDING' && invitation.expiresAt <= new Date();
  return {
    id: invitation.id,
    email: invitation.invitedEmail,
    status: hasRunOut ? 'EXPIRED' : invitation.status,
    roles: invitation.roles.map(toRoleSummary),
    invitedBy: { id: invitation.invitedBy.id, name: invitation.invitedBy.name },
    sendCount: invitation.sendCount,
    lastSentAt: invitation.lastSentAt,
    expiresAt: invitation.expiresAt,
    acceptedAt: invitation.acceptedAt,
    revokedAt: invitation.revokedAt,
    createdAt: invitation.createdAt,
    updatedAt: invitation.updatedAt,
  };
}

export const toSentInvitationResponse = ({ invitation, delivered, developmentUrl }) => ({
  ...toInvitationResponse(invitation),
  delivered,
  developmentUrl,
});
