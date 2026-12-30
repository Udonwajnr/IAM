import { ERROR_CODES } from '@identityhub/shared';
import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { AppError, conflictError, notFoundError, validationError } from '../../lib/errors.js';
import { OUTCOMES } from '../audit/audit-catalog.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { findChanges } from '../roles/role-changes.js';
import {
  describeCertificate,
  findValidCertificates,
  normalizeCertificate,
} from './certificates.js';
import { readIdpMetadata } from './saml-metadata.js';

const MAX_CONNECTIONS = 20;
const DEFAULT_OIDC = {
  clientAuthMethod: 'CLIENT_SECRET_BASIC',
  scopes: ['openid', 'email', 'profile'],
};
/** What decides who vouches for people. It cannot change under those who sign in. */
const FIXED_WHILE_ACTIVE = ['issuer', 'clientId', 'clientAuthMethod', 'ssoUrl', 'subjectAttribute'];
/** What the known identifiers of people depend on. */
const FIXED_WITH_IDENTITIES = ['issuer', 'subjectAttribute'];

/** Ties the encrypted secret to one connection. */
export const secretContextOf = ({ organizationId, id }) =>
  `sso-connection:${organizationId}:${id}:client-secret`;

const invalid = (path, message) => validationError([{ path, message }]);

/** Manages the connections of an organization to its identity providers. */
export function createSsoConnectionService({
  store,
  authorization,
  secretBox,
  checkConnection,
  samlProvider,
  allowLocal,
}) {
  function requireSecureUrl(url, path) {
    const { protocol, username, password } = new URL(url);
    const isSecure = protocol === 'https:' || (allowLocal && protocol === 'http:');
    if (!isSecure) throw invalid(path, 'Must use https');
    if (username || password) throw invalid(path, 'Must not contain credentials');
  }

  function readSaml({ metadataXml, ...fields }) {
    let saml = fields;
    if (metadataXml !== undefined) {
      try {
        saml = { ...fields, ...readIdpMetadata(metadataXml) };
      } catch (err) {
        throw invalid('saml.metadataXml', err.message);
      }
      if (!saml.issuer || saml.issuer.length > 1024) {
        throw invalid('saml.metadataXml', 'Has no usable entity ID');
      }
      if (!URL.canParse(saml.ssoUrl) || saml.ssoUrl.length > 2000) {
        throw invalid('saml.metadataXml', 'Has no usable sign-on address');
      }
    } else if (saml.signingCertificates) {
      const certificates = saml.signingCertificates.map((text, index) => {
        try {
          return normalizeCertificate(text);
        } catch (err) {
          throw invalid(`saml.signingCertificates.${index}`, err.message);
        }
      });
      saml = { ...fields, signingCertificates: [...new Set(certificates)] };
    }
    if (saml.ssoUrl) requireSecureUrl(saml.ssoUrl, 'saml.ssoUrl');
    return { fields: saml };
  }

  function readOidc({ clientSecret, ...fields }) {
    if (fields.issuer) requireSecureUrl(fields.issuer, 'oidc.issuer');
    return { fields, clientSecret };
  }

  /** Splits a request into columns, and the secret that is stored differently. */
  function readInput({ oidc, saml, ...common }) {
    const { fields, clientSecret } = saml ? readSaml(saml) : readOidc(oidc ?? {});
    return { fields: { ...common, ...fields }, clientSecret };
  }

  const toSecretFields = (connection, clientSecret) =>
    clientSecret === null
      ? { clientSecretEncrypted: null, clientSecretUpdatedAt: null }
      : {
          clientSecretEncrypted: secretBox.encrypt(clientSecret, secretContextOf(connection)),
          clientSecretUpdatedAt: new Date(),
        };

  const record = (tx, { auth, connection, eventType, metadata }) =>
    tx.auditEvents.record({
      auth,
      organizationId: connection.organizationId,
      eventType,
      resourceType: 'sso_connection',
      resourceId: connection.id,
      metadata,
    });

  /**
   * Authorizes a change, and returns the connection. Holds the organization, so
   * nobody is signing in through it, or changing it, until this is done.
   */
  async function authorizeChange(tx, { auth, organizationId, connectionId, find = 'findById' }) {
    const action = PERMISSIONS.SSO_CONNECTIONS_MANAGE;
    const access = await authorization.authorizeChange(tx, {
      auth,
      organizationId,
      permission: action,
    });
    const connection = await tx.ssoConnections[find]({ organizationId, connectionId });
    if (!connection) throw notFoundError();
    await authorization.requirePolicies(tx, { access, action, record: connection });
    return connection;
  }

  async function translateConflicts(write) {
    try {
      return await write();
    } catch (err) {
      if (isUniqueViolation(err, 'sso_connections_name_idx')) {
        throw conflictError(
          ERROR_CODES.SSO_NAME_TAKEN,
          'Another connection of this organization has this name.',
          err,
        );
      }
      throw err;
    }
  }

  async function requireChangeable(tx, { before, changedFields }) {
    const isActive = before.status === 'ACTIVE';
    if (isActive && changedFields.some((field) => FIXED_WHILE_ACTIVE.includes(field))) {
      throw conflictError(
        ERROR_CODES.SSO_CONNECTION_ACTIVE,
        `Disable the connection to change ${FIXED_WHILE_ACTIVE.join(', ')}.`,
      );
    }
    const { organizationId, id: ssoConnectionId } = before;
    if (
      changedFields.some((field) => FIXED_WITH_IDENTITIES.includes(field)) &&
      (await tx.endUserIdentities.countForSsoConnection({ organizationId, ssoConnectionId })) > 0
    ) {
      throw conflictError(
        ERROR_CODES.SSO_CONNECTION_IN_USE,
        `End users are linked through this connection. Their identifiers depend on ${FIXED_WITH_IDENTITIES.join(' and ')}, so add another connection instead.`,
      );
    }
  }

  /** Runs the checks outside of any transaction, because they wait for others. */
  async function check({ auth, organizationId, connectionId }) {
    const connection = await store.transaction((tx) =>
      authorizeChange(tx, { auth, organizationId, connectionId, find: 'findForCheck' }),
    );
    return { connection, result: await checkConnection(connection) };
  }

  const read = (input) =>
    authorization.authorize(store, { ...input, permission: PERMISSIONS.SSO_CONNECTIONS_READ });

  async function get({ auth, organizationId, connectionId }) {
    await read({ auth, organizationId });
    const connection = await store.ssoConnections.findById({ organizationId, connectionId });
    if (!connection) throw notFoundError();
    return connection;
  }

  return {
    get,

    async list({ auth, organizationId, cursor, limit }) {
      await read({ auth, organizationId });
      return store.ssoConnections.findPage({ organizationId, cursor, limit });
    },

    /** Starts as a draft, which may be incomplete: the provider needs its ID first. */
    create({ auth, organizationId, input }) {
      const protocol = input.saml ? 'SAML' : 'OIDC';
      const { fields, clientSecret } = readInput(input);
      return translateConflicts(() =>
        store.transaction(async (tx) => {
          const permission = PERMISSIONS.SSO_CONNECTIONS_CREATE;
          await authorization.authorizeChange(tx, { auth, organizationId, permission });
          if ((await tx.ssoConnections.count({ organizationId })) >= MAX_CONNECTIONS) {
            throw conflictError(
              ERROR_CODES.SSO_CONNECTION_LIMIT_REACHED,
              `An organization can have at most ${MAX_CONNECTIONS} connections.`,
            );
          }
          const { userId } = auth;
          let connection = await tx.ssoConnections.create({
            organizationId,
            userId,
            fields: { protocol, ...(protocol === 'OIDC' && DEFAULT_OIDC), ...fields },
          });
          // The secret is tied to the ID, which exists only now.
          if (clientSecret) {
            connection = await tx.ssoConnections.update({
              organizationId,
              connectionId: connection.id,
              userId,
              fields: toSecretFields(connection, clientSecret),
            });
          }
          const { name, providerType, createsEndUsers, updatesProfiles } = connection;
          const { trustedMfaMethods, trustedMfaContexts } = connection;
          await record(tx, {
            auth,
            connection,
            eventType: AUDIT_EVENTS.SSO_CONNECTION_CREATED,
            metadata: {
              name,
              protocol,
              providerType,
              createsEndUsers,
              updatesProfiles,
              trustedMfaMethods,
              trustedMfaContexts,
            },
          });
          return connection;
        }),
      );
    },

    update({ auth, organizationId, connectionId, changes }) {
      const { fields, clientSecret: givenSecret } = readInput(changes);
      return translateConflicts(() =>
        store.transaction(async (tx) => {
          const before = await authorizeChange(tx, { auth, organizationId, connectionId });
          if (before.protocol === 'OIDC' ? changes.saml : changes.oidc) {
            throw conflictError(
              ERROR_CODES.SSO_PROTOCOL_MISMATCH,
              `This connection uses ${before.protocol}, which cannot be changed.`,
            );
          }

          const changed = findChanges(before, fields);
          const changedFields = Object.keys(changed);
          // Or whoever changes the issuer could have the secret sent to themselves.
          const clientSecret = givenSecret ?? (changed.issuer ? null : givenSecret);
          const changesSecret =
            clientSecret !== undefined &&
            !(clientSecret === null && before.clientSecretUpdatedAt === null);
          if (changedFields.length === 0 && !changesSecret) return before;
          await requireChangeable(tx, { before, changedFields });
          if (before.status === 'ACTIVE') {
            if (clientSecret === null) {
              throw conflictError(
                ERROR_CODES.SSO_CONNECTION_ACTIVE,
                'Disable the connection to remove its secret. To replace it, send the new one.',
              );
            }
            if (
              changed.signingCertificates &&
              findValidCertificates(fields.signingCertificates).length === 0
            ) {
              throw invalid('saml.signingCertificates', 'At least one must be valid now');
            }
          }

          const connection = await tx.ssoConnections.update({
            organizationId,
            connectionId,
            userId: auth.userId,
            fields: { ...fields, ...(changesSecret && toSecretFields(before, clientSecret)) },
          });
          const { createsEndUsers, updatesProfiles, signingCertificates } = changed;
          const { trustedMfaMethods, trustedMfaContexts } = changed;
          await record(tx, {
            auth,
            connection,
            eventType: AUDIT_EVENTS.SSO_CONNECTION_UPDATED,
            metadata: {
              changedFields: [...changedFields, ...(changesSecret ? ['clientSecret'] : [])],
              // Whoever controls these decides who gets in, so they are kept.
              ...(createsEndUsers && { createsEndUsers: createsEndUsers.after }),
              ...(updatesProfiles && { updatesProfiles: updatesProfiles.after }),
              ...(trustedMfaMethods && { trustedMfaMethods: trustedMfaMethods.after }),
              ...(trustedMfaContexts && { trustedMfaContexts: trustedMfaContexts.after }),
              ...(signingCertificates && {
                certificates: signingCertificates.after.map(
                  (pem) => describeCertificate(pem).fingerprint256,
                ),
              }),
            },
          });
          return connection;
        }),
      );
    },

    /** Checks a connection of any status, and changes nothing. */
    async test({ auth, organizationId, connectionId }) {
      const { connection, result } = await check({ auth, organizationId, connectionId });
      const failed = result.checks.filter(({ status }) => status === 'FAILED');
      await record(store, {
        auth,
        connection,
        eventType: AUDIT_EVENTS.SSO_CONNECTION_TESTED,
        outcome: result.isUsable ? OUTCOMES.SUCCESS : OUTCOMES.FAILURE,
        metadata: { isUsable: result.isUsable, failed: failed.map(({ name }) => name) },
      });
      return result;
    },

    /** Lets people sign in through it, if the same checks find no problem. */
    async activate({ auth, organizationId, connectionId }) {
      const { connection: checked, result } = await check({ auth, organizationId, connectionId });
      if (checked.status === 'ACTIVE') return checked;
      if (!result.isUsable) {
        throw new AppError({
          statusCode: 409,
          code: ERROR_CODES.SSO_CONNECTION_NOT_USABLE,
          message: 'The connection does not work yet.',
          details: result.checks
            .filter(({ status }) => status === 'FAILED')
            .map(({ name, message }) => ({ path: name, message })),
        });
      }
      return store.transaction(async (tx) => {
        const before = await authorizeChange(tx, { auth, organizationId, connectionId });
        if (before.updatedAt.getTime() !== checked.updatedAt.getTime()) {
          throw conflictError(
            ERROR_CODES.SSO_CONNECTION_CHANGED,
            'The connection was changed while it was checked. Activate it again.',
          );
        }
        const connection = await tx.ssoConnections.update({
          organizationId,
          connectionId,
          userId: auth.userId,
          fields: { status: 'ACTIVE' },
        });
        await record(tx, { auth, connection, eventType: AUDIT_EVENTS.SSO_CONNECTION_ACTIVATED });
        return connection;
      });
    },

    /** Also ends the sessions that began through it. Repeating it changes nothing. */
    disable({ auth, organizationId, connectionId }) {
      return store.transaction(async (tx) => {
        const before = await authorizeChange(tx, { auth, organizationId, connectionId });
        if (before.status === 'DISABLED') return before;
        const connection = await tx.ssoConnections.update({
          organizationId,
          connectionId,
          userId: auth.userId,
          fields: { status: 'DISABLED' },
        });
        const revokedSessions = await tx.endUserSessions.revokeForSsoConnection({
          organizationId,
          ssoConnectionId: connectionId,
          reason: 'SSO_CONNECTION_DISABLED',
        });
        await record(tx, {
          auth,
          connection,
          eventType: AUDIT_EVENTS.SSO_CONNECTION_DISABLED,
          metadata: { revokedSessions },
        });
        return connection;
      });
    },

    /** Also unlinks everyone who signed in through it. Their accounts stay. */
    async remove({ auth, organizationId, connectionId }) {
      await store.transaction(async (tx) => {
        const before = await authorizeChange(tx, { auth, organizationId, connectionId });
        if (before.status === 'ACTIVE') {
          throw conflictError(
            ERROR_CODES.SSO_CONNECTION_ACTIVE,
            'Disable the connection before you delete it.',
          );
        }
        const removedIdentities = await tx.endUserIdentities.removeForSsoConnection({
          organizationId,
          ssoConnectionId: connectionId,
        });
        await tx.domains.removeRoutes({ organizationId, connectionId });
        await tx.ssoPolicies.clearDefault({ organizationId, connectionId });
        const connection = await tx.ssoConnections.markDeleted({
          organizationId,
          connectionId,
          userId: auth.userId,
        });
        await record(tx, {
          auth,
          connection,
          eventType: AUDIT_EVENTS.SSO_CONNECTION_DELETED,
          metadata: { name: before.name, removedIdentities },
        });
      });
    },

    /** The SAML metadata of IdentityHub for one connection. */
    async getMetadata(input) {
      const connection = await get(input);
      if (connection.protocol !== 'SAML') {
        throw conflictError(
          ERROR_CODES.SSO_PROTOCOL_MISMATCH,
          'Only SAML connections have metadata. Register the redirect URI instead.',
        );
      }
      return samlProvider.getMetadata(connection);
    },
  };
}
