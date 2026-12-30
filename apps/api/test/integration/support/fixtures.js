import { createHash, randomBytes, randomUUID } from 'node:crypto';

/** A digest of a random value, as stored for tokens, codes and secrets. */
export function randomHash() {
  return createHash('sha256').update(randomBytes(32)).digest('hex');
}

export function minutesFromNow(minutes) {
  return new Date(Date.now() + minutes * 60_000);
}

/** Without an idle limit of its own, a session ends when it expires. */
function withExpiry({ expiresAt = minutesFromNow(60), ...overrides } = {}) {
  return { expiresAt, idleExpiresAt: expiresAt, ...overrides };
}

/**
 * Creates valid rows with unique values, so tests share one database without
 * depending on each other. Pass overrides to make a specific field matter.
 */
export function createFixtures(client) {
  const fixtures = {
    user(overrides) {
      const email = `${randomUUID()}@example.com`;
      return client.user.create({ data: { email, normalizedEmail: email, ...overrides } });
    },

    organization(overrides) {
      return client.organization.create({
        data: { name: 'Example', slug: `org-${randomUUID()}`, ...overrides },
      });
    },

    membership(overrides) {
      return client.membership.create({
        data: { status: 'ACTIVE', joinedAt: new Date(), ...overrides },
      });
    },

    application({ applicationType = 'WEB', ...overrides }) {
      const isPublic = ['SPA', 'NATIVE'].includes(applicationType);
      return client.application.create({
        data: {
          name: 'Portal',
          clientId: randomUUID(),
          applicationType,
          tokenEndpointAuthMethod: isPublic ? 'NONE' : 'CLIENT_SECRET_BASIC',
          ...overrides,
        },
      });
    },

    oauthScope(overrides) {
      return client.oAuthScope.create({
        data: { key: `orders:read-${randomUUID()}`, description: 'Read orders', ...overrides },
      });
    },

    oauthConsent(overrides) {
      return client.oAuthConsent.create({ data: { grantedAt: new Date(), ...overrides } });
    },

    role(overrides) {
      return client.role.create({ data: { name: 'Viewer', key: 'viewer', ...overrides } });
    },

    permission(overrides) {
      return client.permission.create({
        data: { name: 'Read users', key: `users:read-${randomUUID()}`, ...overrides },
      });
    },

    applicationRole(overrides) {
      return client.applicationRole.create({
        data: { name: 'Editor', key: `editor-${randomUUID()}`, ...overrides },
      });
    },

    applicationPermission(overrides) {
      return client.applicationPermission.create({
        data: { name: 'Read orders', key: `orders:read-${randomUUID()}`, ...overrides },
      });
    },

    /** A policy with its first version, in force unless a status is given. */
    async policy({ status = 'ACTIVE', organizationId, userId, ...overrides }) {
      const rule = { effect: 'ALLOW', ...overrides };
      const { id } = await client.authorizationPolicy.create({
        data: {
          organizationId,
          domain: 'CONTROL_PLANE',
          key: `policy-${randomUUID()}`,
          name: 'Policy',
          action: 'applications:update',
          createdByUserId: userId,
          updatedByUserId: userId,
          ...rule,
        },
      });
      const { id: versionId } = await client.authorizationPolicyVersion.create({
        data: {
          organizationId,
          policyId: id,
          version: 1,
          effect: rule.effect,
          condition: rule.condition,
          activatedByUserId: userId,
        },
      });
      return client.authorizationPolicy.update({
        where: { id },
        data: { status, activeVersionId: status === 'ACTIVE' ? versionId : null },
      });
    },

    session(overrides) {
      return client.session.create({ data: withExpiry(overrides) });
    },

    refreshToken(overrides) {
      return client.refreshToken.create({
        data: { tokenHash: randomHash(), expiresAt: minutesFromNow(60), ...overrides },
      });
    },

    endUser(overrides) {
      const email = `${randomUUID()}@customer.example`;
      return client.endUser.create({ data: { email, normalizedEmail: email, ...overrides } });
    },

    endUserIdentity(overrides) {
      return client.endUserIdentity.create({
        data: { provider: 'google', providerSubject: randomUUID(), ...overrides },
      });
    },

    /** Without a provider, unless the fields of one are given. */
    ssoConnection({ userId, protocol = 'OIDC', ...overrides }) {
      return client.ssoConnection.create({
        data: {
          name: `Provider ${randomUUID()}`,
          protocol,
          ...(protocol === 'OIDC' && {
            clientAuthMethod: 'CLIENT_SECRET_BASIC',
            scopes: ['openid'],
          }),
          createdByUserId: userId,
          updatedByUserId: userId,
          ...overrides,
        },
      });
    },

    domain({ userId, ...overrides }) {
      return client.organizationDomain.create({
        data: {
          domain: `${randomUUID()}.example`,
          verificationToken: randomBytes(32).toString('base64url'),
          createdByUserId: userId,
          ...overrides,
        },
      });
    },

    securityAlert(overrides) {
      const now = new Date();
      return client.securityAlert.create({
        data: {
          rule: 'denied-changes',
          severity: 'WARNING',
          subjectType: 'user',
          subjectId: randomUUID(),
          eventCount: 5,
          firstEventAt: now,
          lastEventAt: now,
          ...overrides,
        },
      });
    },

    endUserSession(overrides) {
      return client.endUserSession.create({ data: withExpiry(overrides) });
    },

    endUserRefreshToken(overrides) {
      return client.endUserRefreshToken.create({
        data: { tokenHash: randomHash(), expiresAt: minutesFromNow(60), ...overrides },
      });
    },

    authorizationCode(overrides) {
      return client.oAuthAuthorizationCode.create({
        data: {
          codeHash: randomHash(),
          redirectUri: 'https://app.example.com/callback',
          scopes: ['openid'],
          codeChallenge: randomBytes(32).toString('base64url'),
          expiresAt: minutesFromNow(1),
          ...overrides,
        },
      });
    },

    /** An organization with one member, an application, a role and an end user. */
    async tenant() {
      const [user, organization] = await Promise.all([fixtures.user(), fixtures.organization()]);
      const organizationId = organization.id;
      const [membership, application, role, endUser] = await Promise.all([
        fixtures.membership({ userId: user.id, organizationId }),
        fixtures.application({ organizationId }),
        fixtures.role({ organizationId }),
        fixtures.endUser({ organizationId }),
      ]);
      return { user, organization, membership, application, role, endUser };
    },
  };
  return fixtures;
}
