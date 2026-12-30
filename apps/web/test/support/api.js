import { session } from '@/lib/session';

const TOKENS = {
  accessToken: 'token-1',
  tokenType: 'Bearer',
  expiresIn: 900,
  sessionId: 'session-1',
};

export const page = (data, nextCursor = null) => ({ data, nextCursor });
export const refuse = (status, code, more = {}) => ({
  isRefusal: true,
  status,
  error: { code, message: `Refused: ${code}`, requestId: 'request-1', ...more },
});

export const OWNER_PERMISSIONS = [
  'applications:create',
  'applications:disable',
  'applications:manage-oauth',
  'applications:manage-secrets',
  'applications:read',
  'applications:update',
  'audit-logs:export',
  'audit-logs:read',
  'end-users:create',
  'end-users:manage-sessions',
  'end-users:read',
  'end-users:suspend',
  'invitations:create',
  'invitations:read',
  'members:read',
  'members:remove',
  'members:update',
  'roles:read',
  'security-alerts:read',
];
export const anOrganization = (id, name, permissions = OWNER_PERMISSIONS) => ({
  id,
  name,
  slug: name.toLowerCase(),
  status: 'ACTIVE',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  membership: {
    id: `membership-${id}`,
    status: 'ACTIVE',
    roles: [{ id: 'role-owner', key: 'owner', name: 'Owner' }],
    permissions,
  },
});

/** What someone signed in to one organization gets. */
const SIGNED_IN = {
  'POST /auth/refresh': TOKENS,
  'GET /me': { id: 'user-1', email: 'ada@example.com', name: 'Ada', isEmailVerified: true },
  'GET /organizations': page([anOrganization('org-1', 'Acme')]),
  'GET /organizations/org-1/security-alerts': page([]),
};

/**
 * Answers `fetch` like the API. An answer is a body, a `refuse(…)`, or a
 * function of the request that returns one. Anything not listed fails the test.
 * It checks what the interface asks for. That the API answers like this is
 * checked against the real one, in its own tests and in a browser.
 *
 * @returns The requests so far, as `{ route, query, body, token }`.
 */
export function answerWith(answers = {}) {
  const all = { ...SIGNED_IN, ...answers };
  const requests = [];
  global.fetch = jest.fn(async (input, { method = 'GET', body, headers, signal } = {}) => {
    const url = new URL(input);
    const path = url.pathname.replace('/api/v1', '');
    const request = {
      route: `${method} ${path}`,
      query: Object.fromEntries(url.searchParams),
      body: body && JSON.parse(body),
      token: headers?.Authorization?.replace('Bearer ', ''),
    };
    requests.push(request);
    if (!Object.hasOwn(all, request.route)) throw new Error(`No answer for ${request.route}`);
    const planned = all[request.route];
    const answer = await (typeof planned === 'function' ? planned(request) : planned);
    signal?.throwIfAborted();
    if (answer?.isRefusal) {
      return { ok: false, status: answer.status, json: async () => ({ error: answer.error }) };
    }
    return { ok: true, status: answer === null ? 204 : 200, json: async () => answer };
  });
  return requests;
}

export const requestsTo = (requests, route) => requests.filter((one) => one.route === route);

export function forgetEverything() {
  session.reset();
  localStorage.clear();
  sessionStorage.clear();
}
