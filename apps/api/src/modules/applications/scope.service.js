import { ERROR_CODES } from '@identityhub/shared';
import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { conflictError, notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { isOidcScope } from '../oidc/oidc-scopes.js';
import { requireApplication } from '../application-roles/application-role.service.js';
import { findChanges } from '../roles/role-changes.js';
import { invalidPermissionsError, keyTakenError } from '../roles/role.service.js';
import { requireApplicationChange } from './application-access.js';

const MAX_SCOPES = 100;

/**
 * The scopes that the client of an application can ask for. A scope limits what
 * a client may do for an end user. It never gives the end user more access.
 */
export function createScopeService({ store, authorization }) {
  const authorizeChange = (tx, { auth, context }) =>
    requireApplicationChange(tx, {
      authorization,
      auth,
      context,
      action: PERMISSIONS.APPLICATIONS_MANAGE_OAUTH,
    });

  /** Those of OpenID Connect have a fixed meaning, and are switched on as a set. */
  async function findCustomScope(tx, { context, scopeId }) {
    const scope = await tx.oauthScopes.findById({ context, scopeId });
    if (!scope) throw notFoundError();
    if (isOidcScope(scope.key)) {
      throw conflictError(
        ERROR_CODES.STANDARD_SCOPE_PROTECTED,
        'Change this scope with the oidcScopes of the application.',
      );
    }
    return scope;
  }

  async function requirePermissionOf(tx, { context, permissionId }) {
    if (!permissionId) return;
    const permission = await tx.applicationRoles.findPermissionById({ context, permissionId });
    if (!permission) throw invalidPermissionsError();
  }

  const record = (tx, { auth, context, scopeId, eventType, metadata }) =>
    tx.auditEvents.record({
      auth,
      organizationId: context.organizationId,
      eventType,
      resourceType: 'oauth_scope',
      resourceId: scopeId,
      metadata: { applicationId: context.applicationId, ...metadata },
    });

  return {
    async list({ auth, context, cursor, limit }) {
      const { organizationId } = context;
      const permission = PERMISSIONS.APPLICATIONS_READ;
      await authorization.authorize(store, { auth, organizationId, permission });
      await requireApplication(store, context);
      return store.oauthScopes.findPage({ context, cursor, limit });
    },

    async create({ auth, context, key, description, permissionId }) {
      try {
        return await store.transaction(async (tx) => {
          await authorizeChange(tx, { auth, context });
          await requirePermissionOf(tx, { context, permissionId });
          if ((await tx.oauthScopes.countCustom({ context })) >= MAX_SCOPES) {
            throw conflictError(
              ERROR_CODES.SCOPE_LIMIT_REACHED,
              `An application can have at most ${MAX_SCOPES} scopes.`,
            );
          }
          const scope = await tx.oauthScopes.create({ context, key, description, permissionId });
          await record(tx, {
            auth,
            context,
            scopeId: scope.id,
            eventType: AUDIT_EVENTS.OAUTH_SCOPE_CREATED,
            metadata: { key, permission: scope.permission?.key ?? null },
          });
          return scope;
        });
      } catch (err) {
        throw isUniqueViolation(err, 'oauth_scopes_application_id_key_key')
          ? keyTakenError(err)
          : err;
      }
    },

    update({ auth, context, scopeId, changes }) {
      return store.transaction(async (tx) => {
        await authorizeChange(tx, { auth, context });
        const before = await findCustomScope(tx, { context, scopeId });
        await requirePermissionOf(tx, { context, permissionId: changes.permissionId });
        const values = findChanges(
          { description: before.description, permissionId: before.permission?.id ?? null },
          changes,
        );
        if (Object.keys(values).length === 0) return before;
        await record(tx, {
          auth,
          context,
          scopeId,
          eventType: AUDIT_EVENTS.OAUTH_SCOPE_UPDATED,
          metadata: { key: before.key, values },
        });
        return tx.oauthScopes.update({ context, scopeId, changes });
      });
    },

    /** Clients that have the scope lose it when they next refresh. */
    remove({ auth, context, scopeId }) {
      return store.transaction(async (tx) => {
        await authorizeChange(tx, { auth, context });
        const { key } = await findCustomScope(tx, { context, scopeId });
        await tx.oauthScopes.remove({ context, scopeId });
        await record(tx, {
          auth,
          context,
          scopeId,
          eventType: AUDIT_EVENTS.OAUTH_SCOPE_DELETED,
          metadata: { key },
        });
      });
    },
  };
}
