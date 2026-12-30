import { randomUUID } from 'node:crypto';
import { ERROR_CODES } from '@identityhub/shared';
import { conflictError, notFoundError, validationError } from '../../lib/errors.js';
import { generateToken, hashToken } from '../../lib/tokens.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { describeOidcScope } from '../oidc/oidc-scopes.js';
import { describeSubject } from '../oidc/subjects.js';
import { findRedirectUriProblem } from '../oauth/redirect-uris.js';
import { findChanges } from '../roles/role-changes.js';
import { requireApplicationChange } from './application-access.js';

// A recognizable start lets secret scanners find leaked secrets.
const SECRET_PREFIX = 'ihub_cs_';

/** SPA and native applications run on people's devices, where nothing stays secret. */
const isPublic = ({ applicationType }) => ['SPA', 'NATIVE'].includes(applicationType);

/** Rules that depend on the type, which the shape of a request cannot show. */
function requireValidOAuth(application) {
  const { applicationType, redirectUris, tokenEndpointAuthMethod } = application;
  const details = redirectUris.flatMap((uri, index) => {
    const message = findRedirectUriProblem(uri, applicationType);
    return message ? [{ path: `redirectUris.${index}`, message }] : [];
  });
  if (isPublic(application) !== (tokenEndpointAuthMethod === 'NONE')) {
    details.push({
      path: 'tokenEndpointAuthMethod',
      message: isPublic(application)
        ? 'Must be NONE, because this application cannot keep a secret'
        : 'Must be CLIENT_SECRET_BASIC or CLIENT_SECRET_POST',
    });
  }
  if (details.length > 0) throw validationError(details);
}

function requireOAuthClient({ applicationType }) {
  if (applicationType === 'MACHINE_TO_MACHINE') {
    throw conflictError(
      ERROR_CODES.UNSUPPORTED_APPLICATION_TYPE,
      'Machine-to-machine applications cannot use OAuth yet.',
    );
  }
}

/** Registers applications, which are the OAuth clients, and manages their settings. */
export function createApplicationService({ store, authorization }) {
  const record = (tx, { auth, application, eventType, metadata }) =>
    tx.auditEvents.record({
      auth,
      organizationId: application.organizationId,
      eventType,
      resourceType: 'application',
      resourceId: application.id,
      metadata,
    });

  /** The application, locked, when the caller may change it in this way. */
  const authorizeChange = (tx, { auth, organizationId, applicationId, action }) =>
    requireApplicationChange(tx, {
      authorization,
      auth,
      context: { organizationId, applicationId },
      action,
    });

  /**
   * Disabling and enabling. Repeating one changes nothing. Disabling also ends
   * all sessions in the application, so that enabling it brings none back.
   */
  const changeStatus = ({ auth, organizationId, applicationId, status, eventType }) =>
    store.transaction(async (tx) => {
      const action = PERMISSIONS.APPLICATIONS_DISABLE;
      const before = await authorizeChange(tx, { auth, organizationId, applicationId, action });
      if (before.status === status) return before;
      const application = await tx.applications.updateStatus({
        organizationId,
        applicationId,
        status,
      });
      const isDisabling = status === 'DISABLED';
      const reason = 'APPLICATION_DISABLED';
      const revokedSessions =
        isDisabling &&
        (await tx.endUserSessions.revokeForApplication({ organizationId, applicationId, reason }));
      await record(tx, {
        auth,
        application,
        eventType,
        metadata: isDisabling ? { revokedSessions } : undefined,
      });
      return application;
    });

  const setOidcScopes = (tx, { organizationId, applicationId, oidcScopes }) =>
    tx.oauthScopes.replaceStandard({
      context: { organizationId, applicationId },
      scopes: oidcScopes.map((key) => ({ key, description: describeOidcScope(key) })),
    });

  return {
    async list({ auth, organizationId, cursor, limit }) {
      const permission = PERMISSIONS.APPLICATIONS_READ;
      await authorization.authorize(store, { auth, organizationId, permission });
      return store.applications.findPage({ organizationId, cursor, limit });
    },

    async get({ auth, organizationId, applicationId }) {
      const permission = PERMISSIONS.APPLICATIONS_READ;
      await authorization.authorize(store, { auth, organizationId, permission });
      const application = await store.applications.findById({ organizationId, applicationId });
      if (!application) throw notFoundError();
      return application;
    },

    /** A confidential client gets its secret in a separate step. */
    create({ auth, organizationId, input }) {
      const { oidcScopes, subjectType, sectorIdentifier, ...oauth } = input;
      const fields = {
        ...oauth,
        tokenEndpointAuthMethod:
          input.tokenEndpointAuthMethod ?? (isPublic(input) ? 'NONE' : 'CLIENT_SECRET_BASIC'),
      };
      requireValidOAuth(fields);
      return store.transaction(async (tx) => {
        const permission = PERMISSIONS.APPLICATIONS_CREATE;
        await authorization.authorizeDataChange(tx, { auth, organizationId, permission });
        const clientId = randomUUID();
        const sector =
          subjectType === 'PAIRWISE' &&
          (await tx.subjectSectors.findOrCreate({
            organizationId,
            identifier: sectorIdentifier ?? clientId,
            secret: generateToken(),
          }));
        const { id: applicationId } = await tx.applications.create({
          organizationId,
          clientId,
          subjectSectorId: sector ? sector.id : null,
          ...fields,
        });
        await setOidcScopes(tx, { organizationId, applicationId, oidcScopes });
        const application = await tx.applications.findById({ organizationId, applicationId });
        const { applicationType, redirectUris, grantTypes, tokenEndpointAuthMethod } = application;
        await record(tx, {
          auth,
          application,
          eventType: AUDIT_EVENTS.APPLICATION_REGISTERED,
          metadata: {
            name: application.name,
            applicationType,
            redirectUris,
            grantTypes,
            tokenEndpointAuthMethod,
            oidcScopes,
            ...describeSubject(application),
          },
        });
        return application;
      });
    },

    /** Needs a policy that allows it, besides the permission. */
    update({ auth, organizationId, applicationId, changes }) {
      return store.transaction(async (tx) => {
        const action = PERMISSIONS.APPLICATIONS_UPDATE;
        const access = await authorization.authorizeDataChange(tx, {
          auth,
          organizationId,
          permission: action,
        });
        const before = await tx.applications.findByIdForUpdate({ organizationId, applicationId });
        if (!before) throw notFoundError();
        await authorization.requirePolicies(tx, { access, action, record: before });
        if (changes.name === before.name) return before;

        const application = await tx.applications.updateName({
          organizationId,
          applicationId,
          name: changes.name,
        });
        await record(tx, {
          auth,
          application,
          eventType: AUDIT_EVENTS.APPLICATION_UPDATED,
          metadata: { values: { name: { before: before.name, after: application.name } } },
        });
        return application;
      });
    },

    updateOAuth({ auth, organizationId, applicationId, changes }) {
      return store.transaction(async (tx) => {
        const action = PERMISSIONS.APPLICATIONS_MANAGE_OAUTH;
        const before = await authorizeChange(tx, { auth, organizationId, applicationId, action });
        requireOAuthClient(before);
        requireValidOAuth({ ...before, ...changes });
        const values = findChanges(before, changes);
        if (Object.keys(values).length === 0) return before;

        const { oidcScopes } = changes;
        if (oidcScopes) await setOidcScopes(tx, { organizationId, applicationId, oidcScopes });
        const application = await tx.applications.updateOAuth({
          organizationId,
          applicationId,
          ...changes,
        });
        await record(tx, {
          auth,
          application,
          eventType: AUDIT_EVENTS.APPLICATION_OAUTH_UPDATED,
          metadata: { values },
        });
        return application;
      });
    },

    /**
     * Generates the client secret, or a new one. Returns it this once: only its
     * digest is stored.
     */
    createSecret({ auth, organizationId, applicationId, previousExpiresInSeconds }) {
      return store.transaction(async (tx) => {
        const action = PERMISSIONS.APPLICATIONS_MANAGE_SECRETS;
        const before = await authorizeChange(tx, { auth, organizationId, applicationId, action });
        requireOAuthClient(before);
        if (isPublic(before)) {
          throw conflictError(
            ERROR_CODES.UNSUPPORTED_APPLICATION_TYPE,
            'This application runs on people’s devices, so it cannot have a secret.',
          );
        }

        const clientSecret = SECRET_PREFIX + generateToken();
        const now = new Date();
        const isRotation = before.clientSecretCreatedAt !== null;
        const application = await tx.applications.replaceSecret({
          organizationId,
          applicationId,
          secretHash: hashToken(clientSecret),
          now,
          previousExpiresAt:
            previousExpiresInSeconds > 0
              ? new Date(now.getTime() + previousExpiresInSeconds * 1000)
              : null,
        });
        await record(tx, {
          auth,
          application,
          eventType: isRotation
            ? AUDIT_EVENTS.APPLICATION_SECRET_ROTATED
            : AUDIT_EVENTS.APPLICATION_SECRET_GENERATED,
          metadata: isRotation ? { previousExpiresInSeconds } : undefined,
        });
        return { clientSecret, application };
      });
    },

    /** The client cannot authenticate until it gets a new secret. */
    revokeSecret({ auth, organizationId, applicationId }) {
      return store.transaction(async (tx) => {
        const action = PERMISSIONS.APPLICATIONS_MANAGE_SECRETS;
        const before = await authorizeChange(tx, { auth, organizationId, applicationId, action });
        if (before.clientSecretCreatedAt === null) return;
        const application = await tx.applications.removeSecrets({ organizationId, applicationId });
        await record(tx, {
          auth,
          application,
          eventType: AUDIT_EVENTS.APPLICATION_SECRET_REVOKED,
        });
      });
    },

    disable: (input) =>
      changeStatus({
        ...input,
        status: 'DISABLED',
        eventType: AUDIT_EVENTS.APPLICATION_DISABLED,
      }),
    enable: (input) =>
      changeStatus({ ...input, status: 'ACTIVE', eventType: AUDIT_EVENTS.APPLICATION_ENABLED }),
  };
}
