import { randomUUID } from 'node:crypto';
import { createPasswordPolicy } from '../../../src/modules/authentication/password-policy.js';
import { createUserAccountService } from '../../../src/modules/users/user-account.service.js';
import { TEST_LIFETIMES } from './test-api.js';

export const PASSWORD = 'correct horse battery staple';

/**
 * The two kinds of sessions behind one interface, so that every rule they share
 * is tested for both. `getApi` is a function because tests create it later.
 */
export function createSessionDomains(getApi) {
  const accountsOf = (api) =>
    createUserAccountService({
      store: api.store,
      passwordHasher: api.passwordHasher,
      passwordPolicy: createPasswordPolicy({ minLength: 15 }),
    });

  /** Adds what works the same way for both. */
  function toAccount({ authPath, owner, loginBody, sessions, tokens, ...rest }) {
    const api = getApi();
    return {
      ...rest,
      authPath,
      owner,
      sessions,
      tokens,
      login: (address) => api.asStranger(address).post(`${authPath}/login`, loginBody),
      async signIn() {
        const res = await this.login();
        if (res.status !== 200) throw new Error(`Setup failed: ${res.text}`);
        return res.body;
      },
      refresh: (refreshToken) => api.asStranger().post(`${authPath}/refresh`, { refreshToken }),
      with: (accessToken) => {
        const client = api.withToken(accessToken);
        return {
          me: () => client.get(`${authPath}/me`),
          logout: () => client.post(`${authPath}/logout`),
          list: (query = '') => client.get(`${authPath}/sessions${query}`),
          revoke: (id) => client.delete(`${authPath}/sessions/${id}`),
          revokeAll: () => client.post(`${authPath}/sessions/revoke-all`),
        };
      },
      getSession: (id) => sessions.findUnique({ where: { id }, include: { refreshTokens: true } }),
      eventsOf: async (sessionId) => {
        const events = await api.db.auditEvent.findMany({
          where: { resourceId: sessionId },
          orderBy: { id: 'asc' },
        });
        return events;
      },
    };
  }

  const user = {
    name: 'administrative user',
    prefix: 'user',
    lifetimes: TEST_LIFETIMES.user,
    async createAccount() {
      const api = getApi();
      const email = `${randomUUID()}@example.com`;
      const accounts = accountsOf(api);
      const { userId } = await accounts.create({ email, password: PASSWORD });
      return toAccount({
        authPath: '/auth',
        owner: { userId },
        loginBody: { email, password: PASSWORD, tokenTransport: 'body' },
        sessions: api.db.session,
        tokens: api.db.refreshToken,
        email,
        accounts,
        suspend: () => accounts.suspend({ email }),
        reactivate: () => accounts.reactivate({ email }),
      });
    },
  };

  const endUser = {
    name: 'end user',
    prefix: 'end_user',
    lifetimes: TEST_LIFETIMES.endUser,
    async createAccount() {
      const api = getApi();
      const organization = await api.createOrganization();
      const organizationId = organization.id;
      const { id: applicationId } = await api.create.application({ organizationId });
      const authPath = `${organization.path}/applications/${applicationId}/auth`;
      const loginBody = { email: `${randomUUID()}@customer.example`, password: PASSWORD };
      const registered = await api.asStranger().post(`${authPath}/register`, loginBody);
      const endUserPath = `${organization.path}/end-users/${registered.body.id}`;
      const change = async (action) => {
        const res = await api.as(organization.owner).post(`${endUserPath}/${action}`);
        if (res.status !== 200) throw new Error(`Setup failed: ${res.text}`);
      };
      return toAccount({
        authPath,
        owner: { organizationId, endUserId: registered.body.id, applicationId },
        loginBody,
        sessions: api.db.endUserSession,
        tokens: api.db.endUserRefreshToken,
        organization,
        endUserPath,
        suspend: () => change('suspend'),
        reactivate: () => change('reactivate'),
      });
    },
  };

  return { user, endUser };
}
