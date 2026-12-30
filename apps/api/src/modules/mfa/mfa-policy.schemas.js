import { z } from 'zod';
import { timestamp } from '../../lib/schemas.js';

/** Long enough to tell everyone, and short enough that it is not forgotten. */
const LONGEST_GRACE_MS = 90 * 24 * 60 * 60 * 1000;

const MEMBER_REQUIREMENTS = ['OPTIONAL', 'ADMINISTRATORS', 'EVERYONE'];
const END_USER_REQUIREMENTS = ['OPTIONAL', 'REQUIRED'];

const graceInput = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .refine(
    (date) => date.getTime() <= Date.now() + LONGEST_GRACE_MS,
    'Must be at most 90 days from now',
  )
  .nullable()
  .default(null)
  .describe('Until then nobody has to. Null applies it at once.');

const ruleInput = (requirements) =>
  z
    .strictObject({ requirement: z.enum(requirements), graceEndsAt: graceInput })
    .refine(({ requirement, graceEndsAt }) => requirement !== 'OPTIONAL' || graceEndsAt === null, {
      path: ['graceEndsAt'],
      message: 'Has no meaning when nothing is required',
    });

const endUsersInput = ruleInput(END_USER_REQUIREMENTS).describe(
  'The people who sign in to applications.',
);

/** PUT replaces the whole policy, so no part of it can be left out by mistake. */
export const organizationMfaPolicyBody = z.strictObject({
  members: ruleInput(MEMBER_REQUIREMENTS).describe(
    'The people who manage the organization. `ADMINISTRATORS` are those with any permission that changes something.',
  ),
  endUsers: endUsersInput,
});
export const applicationMfaPolicyBody = z.strictObject({ endUsers: endUsersInput });

const rule = (requirements) =>
  z.strictObject({ requirement: z.enum(requirements), graceEndsAt: timestamp.nullable() });
const updatedAt = timestamp.nullable().describe('Null when it was never changed.');

export const organizationMfaPolicyResponse = z.strictObject({
  members: rule(MEMBER_REQUIREMENTS),
  endUsers: rule(END_USER_REQUIREMENTS),
  updatedAt,
});
export const applicationMfaPolicyResponse = z.strictObject({
  endUsers: rule(END_USER_REQUIREMENTS),
  effective: rule(END_USER_REQUIREMENTS).describe(
    'What applies in this application, together with the policy of the organization.',
  ),
  updatedAt,
});

const toEndUsers = ({ endUserRequirement, endUserGraceEndsAt }) => ({
  requirement: endUserRequirement,
  graceEndsAt: endUserGraceEndsAt,
});
const toEndUserColumns = ({ requirement, graceEndsAt }) => ({
  endUserRequirement: requirement,
  endUserGraceEndsAt: graceEndsAt,
});

export const toOrganizationColumns = ({ members, endUsers }) => ({
  memberRequirement: members.requirement,
  memberGraceEndsAt: members.graceEndsAt,
  ...toEndUserColumns(endUsers),
});
export const toApplicationColumns = ({ endUsers }) => toEndUserColumns(endUsers);

export const toOrganizationMfaPolicyResponse = (policy) => ({
  members: { requirement: policy.memberRequirement, graceEndsAt: policy.memberGraceEndsAt },
  endUsers: toEndUsers(policy),
  updatedAt: policy.updatedAt,
});
export const toApplicationMfaPolicyResponse = ({ policy, effective }) => ({
  endUsers: toEndUsers(policy),
  effective: toEndUsers(effective),
  updatedAt: policy.updatedAt,
});
