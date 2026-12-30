import { createRequireAuthentication } from '../../src/modules/authentication/require-authentication.js';

const USER = { id: 'user', normalizedEmail: 'a@example.com', emailVerifiedAt: null };
const PRINCIPAL = { userId: 'user', sessionId: 'session' };

function authenticate({ principal = PRINCIPAL, isUsable = async () => true, user = USER }) {
  const req = { get: () => undefined };
  const middleware = createRequireAuthentication({
    accessTokens: { verifyUser: async () => principal },
    sessionService: { isUsable },
    users: { findActiveById: async () => user },
  });
  return middleware(req, {}, () => {}).then(() => req.auth);
}

it('identifies the user and session', async () => {
  expect(await authenticate({})).toMatchObject(PRINCIPAL);
});

it.each([
  ['the token is not valid', { principal: null }],
  ['the session has ended', { isUsable: async () => false }],
  ['the user is not active', { user: null }],
])('refuses when %s', async (_case, options) => {
  await expect(authenticate(options)).rejects.toMatchObject({ statusCode: 401 });
});

it('does not let anyone in when the session cannot be checked', async () => {
  const isUsable = async () => {
    throw new Error('Database is down');
  };
  await expect(authenticate({ isUsable })).rejects.toThrow('Database is down');
});
