import { request } from './session';

/**
 * The management API of one organization. The only place that knows its paths.
 * Everything that reads takes `(…, options)` with an abort `signal`.
 */
export function createOrganizationApi(organizationId) {
  const base = `/organizations/${encodeURIComponent(organizationId)}`;
  // IDs come from the address bar too, and must stay one segment.
  const at = (...segments) => [base, ...segments.map(encodeURIComponent)].join('/');
  const get = (path, options) => request('GET', path, options);
  const list = (path, query, options) => request('GET', path, { query, ...options });
  const post = (path, body) => request('POST', path, { body });
  const patch = (path, body) => request('PATCH', path, { body });
  const put = (path, body) => request('PUT', path, { body });
  const remove = (path) => request('DELETE', path);

  return {
    update: (body) => patch(base, body),
    deactivate: () => remove(base),
    statistics: (query, options) => list(at('statistics'), query, options),
    authenticationSettings: (options) => get(at('authentication-settings'), options),

    members: {
      list: (query, options) => list(at('members'), query, options),
      get: (id, options) => get(at('members', id), options),
      getAccount: (id, options) => get(at('members', id, 'account'), options),
      update: (id, body) => patch(at('members', id), body),
      remove: (id) => remove(at('members', id)),
    },
    invitations: {
      list: (query, options) => list(at('invitations'), query, options),
      create: (body) => post(at('invitations'), body),
      revoke: (id) => post(at('invitations', id, 'revoke')),
      resend: (id) => post(at('invitations', id, 'resend')),
    },
    permissions: { list: (options) => get(at('permissions'), options) },
    roles: {
      list: (query, options) => list(at('roles'), query, options),
      create: (body) => post(at('roles'), body),
      update: (id, body) => patch(at('roles', id), body),
      setPermissions: (id, permissionIds) => put(at('roles', id, 'permissions'), { permissionIds }),
      remove: (id) => remove(at('roles', id)),
    },

    endUsers: {
      list: (query, options) => list(at('end-users'), query, options),
      get: (id, options) => get(at('end-users', id), options),
      create: (body) => post(at('end-users'), body),
      update: (id, body) => patch(at('end-users', id), body),
      remove: (id) => remove(at('end-users', id)),
      suspend: (id) => post(at('end-users', id, 'suspend')),
      reactivate: (id) => post(at('end-users', id, 'reactivate')),
      resetMfa: (id) => post(at('end-users', id, 'reset-mfa')),
      removeIdentity: (id, identityId) => remove(at('end-users', id, 'identities', identityId)),
      listSessions: (id, query, options) => list(at('end-users', id, 'sessions'), query, options),
      revokeSession: (id, sessionId) => remove(at('end-users', id, 'sessions', sessionId)),
      revokeAllSessions: (id) => post(at('end-users', id, 'sessions', 'revoke-all')),
      listConsents: (id, query, options) => list(at('end-users', id, 'consents'), query, options),
      revokeConsent: (id, consentId) => remove(at('end-users', id, 'consents', consentId)),
    },

    applications: {
      list: (query, options) => list(at('applications'), query, options),
      get: (id, options) => get(at('applications', id), options),
      create: (body) => post(at('applications'), body),
      rename: (id, name) => patch(at('applications', id), { name }),
      updateOAuth: (id, body) => patch(at('applications', id, 'oauth'), body),
      disable: (id) => post(at('applications', id, 'disable')),
      enable: (id) => post(at('applications', id, 'enable')),
      createSecret: (id, body) => post(at('applications', id, 'client-secret'), body),
      removeSecret: (id) => remove(at('applications', id, 'client-secret')),
      getMfaPolicy: (id, options) => get(at('applications', id, 'mfa-policy'), options),
      setMfaPolicy: (id, body) => put(at('applications', id, 'mfa-policy'), body),
    },
    /** What an application defines for its own end users. */
    application(id) {
      const under = (...segments) => at('applications', id, ...segments);
      return {
        scopes: {
          list: (query, options) => list(under('scopes'), query, options),
          create: (body) => post(under('scopes'), body),
          update: (scopeId, body) => patch(under('scopes', scopeId), body),
          remove: (scopeId) => remove(under('scopes', scopeId)),
        },
        roles: {
          list: (query, options) => list(under('roles'), query, options),
          create: (body) => post(under('roles'), body),
          update: (roleId, body) => patch(under('roles', roleId), body),
          setPermissions: (roleId, permissionIds) =>
            put(under('roles', roleId, 'permissions'), { permissionIds }),
          remove: (roleId) => remove(under('roles', roleId)),
        },
        permissions: {
          list: (query, options) => list(under('permissions'), query, options),
          create: (body) => post(under('permissions'), body),
          update: (permissionId, body) => patch(under('permissions', permissionId), body),
          remove: (permissionId) => remove(under('permissions', permissionId)),
        },
        endUserRoles: {
          list: (endUserId, options) => get(under('end-users', endUserId, 'roles'), options),
          assign: (endUserId, roleId) => post(under('end-users', endUserId, 'roles'), { roleId }),
          remove: (endUserId, roleId) => remove(under('end-users', endUserId, 'roles', roleId)),
        },
      };
    },

    policies: {
      operations: (options) => get(at('policies', 'operations'), options),
      list: (query, options) => list(at('policies'), query, options),
      get: (id, options) => get(at('policies', id), options),
      create: (body) => post(at('policies'), body),
      update: (id, body) => patch(at('policies', id), body),
      remove: (id) => remove(at('policies', id)),
      validate: (body) => post(at('policies', 'validate'), body),
      evaluate: (body) => post(at('policies', 'evaluate'), body),
      activate: (id, body) => post(at('policies', id, 'activate'), body),
      disable: (id) => post(at('policies', id, 'disable')),
      listVersions: (id, query, options) => list(at('policies', id, 'versions'), query, options),
    },

    mfaPolicy: {
      get: (options) => get(at('mfa-policy'), options),
      set: (body) => put(at('mfa-policy'), body),
    },
    ssoPolicy: {
      get: (options) => get(at('sso-policy'), options),
      update: (body) => patch(at('sso-policy'), body),
    },
    ssoConnections: {
      list: (query, options) => list(at('sso-connections'), query, options),
      get: (id, options) => get(at('sso-connections', id), options),
      create: (body) => post(at('sso-connections'), body),
      update: (id, body) => patch(at('sso-connections', id), body),
      remove: (id) => remove(at('sso-connections', id)),
      test: (id) => post(at('sso-connections', id, 'test')),
      activate: (id) => post(at('sso-connections', id, 'activate')),
      disable: (id) => post(at('sso-connections', id, 'disable')),
      getMetadata: (id) => request('GET', at('sso-connections', id, 'metadata'), { as: 'blob' }),
    },
    domains: {
      list: (query, options) => list(at('domains'), query, options),
      create: (domain) => post(at('domains'), { domain }),
      verify: (id) => post(at('domains', id, 'verify')),
      setConnection: (id, ssoConnectionId) => patch(at('domains', id), { ssoConnectionId }),
      remove: (id) => remove(at('domains', id)),
    },

    auditLogs: {
      list: (query, options) => list(at('audit-logs'), query, options),
      get: (id, options) => get(at('audit-logs', id), options),
      export: (query, options) =>
        request('GET', at('audit-logs', 'export'), { query, as: 'blob', ...options }),
    },
    alerts: {
      list: (query, options) => list(at('security-alerts'), query, options),
      acknowledge: (id) => post(at('security-alerts', id, 'acknowledge')),
      resolve: (id) => post(at('security-alerts', id, 'resolve')),
    },
  };
}
