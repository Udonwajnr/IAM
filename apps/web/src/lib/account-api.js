import { send } from './api';
import { request, session } from './session';

const COOKIE = { tokenTransport: 'cookie' };

/** Keeps the tokens when there are any, and returns the rest. */
function acceptTokens(result) {
  if (!result.accessToken) return result;
  session.accept(result);
  return { recoveryCodes: result.recoveryCodes };
}

/** Signing in to the dashboard. */
export const signIn = {
  start: async (credentials) =>
    acceptTokens(await send('POST', '/auth/login', { body: { ...credentials, ...COOKIE } })),
  verify: async (challengeToken, code) =>
    acceptTokens(
      await send('POST', '/auth/mfa/challenge/verify', {
        body: { challengeToken, ...code, ...COOKIE },
      }),
    ),
  setUp: (challengeToken) =>
    send('POST', '/auth/mfa/challenge/setup', { body: { challengeToken } }),
  verifySetup: async (challengeToken, { totpCode }) =>
    acceptTokens(
      await send('POST', '/auth/mfa/challenge/setup/verify', {
        body: { challengeToken, totpCode, ...COOKIE },
      }),
    ),
};

/** The account of the person who is signed in. */
export const account = {
  get: (options) => request('GET', '/me', options),
  update: (body) => request('PATCH', '/me', { body }),
  changePassword: (body) => request('POST', '/auth/password', { body }),
  acceptInvitation: (token) => request('POST', `/invitations/${encodeURIComponent(token)}/accept`),

  sessions: {
    list: (query, options) => request('GET', '/auth/sessions', { query, ...options }),
    revoke: (id) => request('DELETE', `/auth/sessions/${id}`),
    revokeAll: () => request('POST', '/auth/sessions/revoke-all'),
  },

  mfa: {
    get: (options) => request('GET', '/auth/mfa/factors', options),
    enroll: () => request('POST', '/auth/mfa/enroll/totp'),
    confirm: (totpCode) => request('POST', '/auth/mfa/enroll/totp/verify', { body: { totpCode } }),
    regenerateCodes: () => request('POST', '/auth/mfa/recovery-codes/regenerate'),
    disable: () => request('POST', '/auth/mfa/disable'),
  },

  stepUp: {
    start: () => request('POST', '/auth/mfa/step-up'),
    verify: (body) => request('POST', '/auth/mfa/step-up/verify', { body }),
  },
};

export const organizations = {
  list: (query, options) => request('GET', '/organizations', { query, ...options }),
  get: (id, options) => request('GET', `/organizations/${encodeURIComponent(id)}`, options),
  create: (body) => request('POST', '/organizations', { body }),
};
