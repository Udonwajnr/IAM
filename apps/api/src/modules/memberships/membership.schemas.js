import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';
import { pageOf, text, timestamp } from '../../lib/schemas.js';
import { roleIdsInput, roleSummaryResponse, toRoleSummary } from '../roles/role.schemas.js';

const MEMBERSHIP_STATUSES = ['INVITED', 'ACTIVE', 'SUSPENDED'];

export const memberParams = z.strictObject({ organizationId: z.uuid(), membershipId: z.uuid() });

export const memberRoleParams = memberParams.extend({ roleId: z.uuid() });

export const listMembersQuery = z.strictObject({
  ...paginationQuery,
  status: z.enum(MEMBERSHIP_STATUSES).optional(),
  search: text({ max: 100 }).optional(),
});

export const updateMemberBody = z
  .strictObject({
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
    roleIds: roleIdsInput.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');

/** A membership without its user, for showing beside an organization. */
export const membershipSummaryResponse = z.strictObject({
  id: z.uuid(),
  status: z.enum(MEMBERSHIP_STATUSES),
  joinedAt: timestamp.nullable(),
  roles: z.array(roleSummaryResponse),
});

export const memberResponse = z.strictObject({
  ...membershipSummaryResponse.shape,
  user: z.strictObject({ id: z.uuid(), name: z.string().nullable(), email: z.string() }),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const memberPageResponse = pageOf(memberResponse);

export const toMembershipSummary = ({ id, status, joinedAt, roles }) => ({
  id,
  status,
  joinedAt,
  roles: roles.map(toRoleSummary),
});

export const toMemberResponse = (member) => ({
  ...toMembershipSummary(member),
  user: { id: member.user.id, name: member.user.name, email: member.user.email },
  createdAt: member.createdAt,
  updatedAt: member.updatedAt,
});

export const memberAccountResponse = z.strictObject({
  membershipId: z.uuid(),
  user: memberResponse.shape.user,
  status: z.enum(['ACTIVE', 'SUSPENDED']).describe('Of the account, not of the membership.'),
  isEmailVerified: z.boolean(),
  identityProviders: z.array(z.string()).describe('The ways this person can sign in.'),
});

export const toMemberAccountResponse = ({ id, user }) => ({
  membershipId: id,
  user: { id: user.id, name: user.name, email: user.email },
  status: user.status,
  isEmailVerified: user.emailVerifiedAt !== null,
  identityProviders: [...new Set(user.identities.map(({ provider }) => provider))],
});
