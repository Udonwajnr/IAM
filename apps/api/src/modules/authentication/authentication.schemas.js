import { z } from 'zod';
import { emailInput, timestamp } from '../../lib/schemas.js';
import { currentUserResponse, toCurrentUserResponse } from '../users/user.schemas.js';
import { currentPasswordInput, newPasswordInput } from './password-policy.js';

/** What signing in takes for either kind of account. */
export const credentialsBody = z.strictObject({
  email: emailInput,
  password: currentPasswordInput,
});

export const tokenTransportField = {
  tokenTransport: z
    .enum(['cookie', 'body'])
    .default('cookie')
    .describe(
      'How the refresh token is returned. Browsers must use `cookie`, which scripts cannot read. Use `body` only in clients that can keep a secret, such as a command-line tool.',
    ),
};
export const loginBody = z.strictObject({ ...credentialsBody.shape, ...tokenTransportField });

export const changePasswordBody = z.strictObject({
  currentPassword: currentPasswordInput,
  newPassword: newPasswordInput,
});

/** Bounded, but not checked further: anything unknown gets the same 401. */
export const refreshTokenInput = z.string().min(1).max(200);

export const refreshBody = z.strictObject({
  refreshToken: refreshTokenInput
    .optional()
    .describe('Leave out in a browser, where the cookie is used.'),
});

/** What both signing in and refreshing return, for either kind of account. */
export const tokenResponse = z.strictObject({
  accessToken: z.string().describe('Send it as `Authorization: Bearer <token>`.'),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().describe('Seconds until the access token expires.'),
  refreshToken: z
    .string()
    .optional()
    .describe('Works once. Absent when it was set as a cookie. Store it like a password.'),
  refreshTokenExpiresAt: timestamp.describe('When the session ends unless it is refreshed.'),
  sessionId: z.uuid(),
  sessionExpiresAt: timestamp.describe('When the session ends in any case.'),
});

export const toTokenResponse = ({
  accessToken,
  expiresIn,
  refreshToken,
  refreshTokenExpiresAt,
  session,
}) => ({
  accessToken,
  tokenType: 'Bearer',
  expiresIn,
  // Omitted from the JSON when undefined.
  refreshToken,
  refreshTokenExpiresAt,
  sessionId: session.id,
  sessionExpiresAt: session.expiresAt,
});

export const loginResponse = z.strictObject({
  ...tokenResponse.shape,
  user: currentUserResponse,
});

export const toLoginResponse = ({ user, tokens }) => ({
  ...toTokenResponse(tokens),
  user: toCurrentUserResponse(user),
});
