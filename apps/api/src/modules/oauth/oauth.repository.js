import { pageArguments } from '../../lib/pagination.js';
import { OIDC_SCOPES } from '../oidc/oidc-scopes.js';

const contextOf = ({ organizationId, applicationId }) => ({ organizationId, applicationId });
const ownerOf = ({ endUserId, ...context }) => ({ ...contextOf(context), endUserId });

const inContext = (context, id) => ({
  organizationId_applicationId_id: { ...contextOf(context), id },
});

const scopeSelect = {
  id: true,
  key: true,
  description: true,
  createdAt: true,
  updatedAt: true,
  permission: { select: { id: true, key: true } },
};

/** What the clients of one application can ask for. */
export function createOAuthScopeRepository(client) {
  return {
    findPage({ context, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      return client.oAuthScope.findMany({
        where: { ...where, ...contextOf(context) },
        select: scopeSelect,
        ...page,
      });
    },

    findById: ({ context, scopeId }) =>
      client.oAuthScope.findUnique({ where: inContext(context, scopeId), select: scopeSelect }),

    /** Leaves out unknown ones, and with `isConsented` those not approved by the owner. */
    findByKeys: ({ owner, keys, isConsented = false }) =>
      client.oAuthScope.findMany({
        where: {
          ...contextOf(owner),
          key: { in: keys },
          ...(isConsented && {
            consents: { some: { consent: { ...ownerOf(owner), revokedAt: null } } },
          }),
        },
        select: scopeSelect,
        orderBy: { key: 'asc' },
      }),

    /** How many the application defined itself. */
    countCustom: ({ context }) =>
      client.oAuthScope.count({ where: { ...contextOf(context), key: { notIn: OIDC_SCOPES } } }),

    /**
     * Makes these the only scopes of OpenID Connect that the application has.
     * Those that go also leave every consent, and do not come back with it.
     */
    async replaceStandard({ context, scopes }) {
      const owner = contextOf(context);
      const kept = scopes.map(({ key }) => key);
      await client.oAuthScope.deleteMany({
        where: { ...owner, key: { in: OIDC_SCOPES.filter((key) => !kept.includes(key)) } },
      });
      await client.oAuthScope.createMany({
        data: scopes.map((scope) => ({ ...owner, ...scope })),
        skipDuplicates: true,
      });
    },

    create: ({ context, key, description, permissionId }) =>
      client.oAuthScope.create({
        data: { ...contextOf(context), key, description, permissionId },
        select: scopeSelect,
      }),

    update: ({ context, scopeId, changes: { description, permissionId } }) =>
      client.oAuthScope.update({
        where: inContext(context, scopeId),
        data: { description, permissionId },
        select: scopeSelect,
      }),

    /** Also takes it out of every consent. */
    async remove({ context, scopeId }) {
      await client.oAuthScope.delete({
        where: inContext(context, scopeId),
        select: { id: true },
      });
    },
  };
}

const consentInclude = {
  application: { select: { id: true, name: true } },
  scopes: {
    select: { scope: { select: { id: true, key: true, description: true } } },
    orderBy: { scope: { key: 'asc' } },
  },
};
const toConsent = ({ scopes, ...consent }) => ({
  ...consent,
  scopes: scopes.map(({ scope }) => scope),
});

/** What end users have allowed clients to do. */
export function createOAuthConsentRepository(client) {
  return {
    /** The consent of one end user for one client, also when it was revoked. */
    async find(owner) {
      const { endUserId, applicationId } = owner;
      const consent = await client.oAuthConsent.findUnique({
        where: { endUserId_applicationId: { endUserId, applicationId }, ...ownerOf(owner) },
        include: consentInclude,
      });
      return consent && toConsent(consent);
    },

    async findById({ organizationId, endUserId, consentId }) {
      const consent = await client.oAuthConsent.findUnique({
        where: { id: consentId, organizationId, endUserId },
        include: consentInclude,
      });
      return consent && toConsent(consent);
    },

    async findPage({ organizationId, endUserId, cursor, limit }) {
      const { where, ...page } = pageArguments({ cursor, limit });
      const consents = await client.oAuthConsent.findMany({
        where: { ...where, organizationId, endUserId },
        include: consentInclude,
        ...page,
      });
      return consents.map(toConsent);
    },

    /**
     * Adds scopes to a consent, or starts it. After a revocation it starts
     * empty: what was approved before does not come back.
     */
    async grant({ owner, scopeIds }) {
      const { endUserId, applicationId } = owner;
      const now = new Date();
      // Also locks the record, so that two approvals at once run one by one.
      const { id: consentId } = await client.oAuthConsent.upsert({
        where: { endUserId_applicationId: { endUserId, applicationId } },
        create: { ...ownerOf(owner), grantedAt: now },
        update: { grantedAt: now },
        select: { id: true },
      });
      const { count: restarted } = await client.oAuthConsent.updateMany({
        where: { id: consentId, revokedAt: { not: null } },
        data: { revokedAt: null },
      });
      if (restarted > 0) await client.oAuthConsentScope.deleteMany({ where: { consentId } });
      await client.oAuthConsentScope.createMany({
        data: scopeIds.map((scopeId) => ({ ...contextOf(owner), consentId, scopeId })),
        skipDuplicates: true,
      });
      return consentId;
    },

    /** Returns false when it was not in force. */
    async revoke({ organizationId, consentId }) {
      const { count } = await client.oAuthConsent.updateMany({
        where: { id: consentId, organizationId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return count === 1;
    },
  };
}

/** Codes are found by digest, and only by the client they were issued to. */
export function createAuthorizationCodeRepository(client) {
  const find = ({ codeHash, organizationId, applicationId }) =>
    client.oAuthAuthorizationCode.findUnique({
      where: { codeHash, organizationId, applicationId },
    });

  return {
    find,

    async create({ owner, ...fields }) {
      await client.oAuthAuthorizationCode.create({
        data: { ...fields, ...ownerOf(owner) },
        select: { id: true },
      });
    },

    /**
     * Uses up a code. Of any number of requests at once, one gets true. The
     * others wait for its transaction, and then find the code used. The nonce is
     * not needed any more, so it goes.
     */
    async consume({ id, now }) {
      const { count } = await client.oAuthAuthorizationCode.updateMany({
        where: { id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now, nonce: null },
      });
      return count === 1;
    },

    async linkSession({ id, sessionId }) {
      await client.oAuthAuthorizationCode.update({
        where: { id },
        data: { sessionId },
        select: { id: true },
      });
    },
  };
}
