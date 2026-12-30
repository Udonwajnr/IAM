import { z } from 'zod';
import { roleSummaryResponse, toRoleSummary } from '../roles/role.schemas.js';
import { emailInput, text, timestamp } from '../../lib/schemas.js';
import {
  refreshTokenInput,
  tokenResponse,
  toTokenResponse,
} from '../authentication/authentication.schemas.js';
import { newPasswordInput } from '../authentication/password-policy.js';

export const applicationParams = z.strictObject({
  organizationId: z.uuid(),
  applicationId: z.uuid(),
});

/**
 * Always in the body. The callers are customers' servers and native apps, and a
 * cookie of IdentityHub would be a third-party cookie on a customer's site.
 */
export const endUserRefreshBody = z.strictObject({ refreshToken: refreshTokenInput });

export const registerBody = z.strictObject({
  email: emailInput,
  password: newPasswordInput,
  name: text({ max: 200 }).optional(),
  givenName: text({ max: 100 }).optional(),
  familyName: text({ max: 100 }).optional(),
});

/**
 * What end users see of themselves. Leaves out `metadata`, which holds the
 * organization's own notes, and the status.
 */
export const endUserProfileResponse = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  isEmailVerified: z.boolean(),
  username: z.string().nullable(),
  name: z.string().nullable(),
  givenName: z.string().nullable(),
  familyName: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  isPhoneNumberVerified: z.boolean(),
  profile: z.record(z.string(), z.unknown()),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const toEndUserProfileResponse = (endUser) => ({
  id: endUser.id,
  email: endUser.email,
  isEmailVerified: endUser.emailVerifiedAt !== null,
  username: endUser.username,
  name: endUser.name,
  givenName: endUser.givenName,
  familyName: endUser.familyName,
  phoneNumber: endUser.phoneNumber,
  isPhoneNumberVerified: endUser.phoneNumberVerifiedAt !== null,
  profile: endUser.profile,
  createdAt: endUser.createdAt,
  updatedAt: endUser.updatedAt,
});

export const endUserLoginResponse = z.strictObject({
  ...tokenResponse.shape,
  endUser: endUserProfileResponse,
});

export const toEndUserLoginResponse = ({ endUser, tokens }) => ({
  ...toTokenResponse(tokens),
  endUser: toEndUserProfileResponse(endUser),
});

export const endUserAccessResponse = z.strictObject({
  roles: z.array(roleSummaryResponse),
  permissions: z.array(z.string()).describe('From all roles together, in alphabetical order.'),
});

export const toEndUserAccessResponse = ({ roles, permissions }) => ({
  roles: roles.map(toRoleSummary),
  permissions: [...permissions].sort(),
});

export const profileParams = applicationParams.extend({ endUserId: z.uuid() });

/** What end users can see of each other: no way to contact or sign in as them. */
export const publicProfileResponse = z.strictObject({
  id: z.uuid(),
  username: z.string().nullable(),
  name: z.string().nullable(),
  givenName: z.string().nullable(),
  familyName: z.string().nullable(),
});

export const toPublicProfileResponse = ({ id, username, name, givenName, familyName }) => ({
  id,
  username,
  name,
  givenName,
  familyName,
});
