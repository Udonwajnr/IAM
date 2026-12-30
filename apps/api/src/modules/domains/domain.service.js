import { ERROR_CODES } from '@identityhub/shared';
import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { conflictError, notFoundError } from '../../lib/errors.js';
import { generateToken } from '../../lib/tokens.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { PERMISSIONS } from '../authorization/permissions.js';
import { verificationRecordOf } from './domain.schemas.js';

const MAX_DOMAINS = 50;

/**
 * The email domains of an organization. One counts only after the organization
 * has shown in the DNS that it controls it, and then for no other organization.
 *
 * @param resolveTxt Returns the TXT records of a name, as `dns.resolveTxt` does.
 */
export function createDomainService({ store, authorization, resolveTxt }) {
  const record = (repositories, { auth, domain, eventType, metadata }) =>
    repositories.auditEvents.record({
      auth,
      organizationId: domain.organizationId,
      eventType,
      resourceType: 'domain',
      resourceId: domain.id,
      metadata: { domain: domain.domain, ...metadata },
    });

  async function authorizeChange(tx, { auth, organizationId, domainId }) {
    const permission = PERMISSIONS.DOMAINS_MANAGE;
    await authorization.authorizeChange(tx, { auth, organizationId, permission });
    const domain = await tx.domains.findById({ organizationId, domainId });
    if (!domain) throw notFoundError();
    return domain;
  }

  /** Any failure of the DNS counts as not published. */
  async function isPublished(domain) {
    const { name, value } = verificationRecordOf(domain);
    try {
      const records = await resolveTxt(name);
      return records.some((parts) => parts.join('') === value);
    } catch {
      return false;
    }
  }

  return {
    async list({ auth, organizationId, cursor, limit }) {
      const permission = PERMISSIONS.DOMAINS_READ;
      await authorization.authorize(store, { auth, organizationId, permission });
      return store.domains.findPage({ organizationId, cursor, limit });
    },

    async get({ auth, organizationId, domainId }) {
      const permission = PERMISSIONS.DOMAINS_READ;
      await authorization.authorize(store, { auth, organizationId, permission });
      const domain = await store.domains.findById({ organizationId, domainId });
      if (!domain) throw notFoundError();
      return domain;
    },

    async create({ auth, organizationId, domain: name }) {
      try {
        return await store.transaction(async (tx) => {
          const permission = PERMISSIONS.DOMAINS_MANAGE;
          await authorization.authorizeChange(tx, { auth, organizationId, permission });
          if ((await tx.domains.count({ organizationId })) >= MAX_DOMAINS) {
            throw conflictError(
              ERROR_CODES.DOMAIN_LIMIT_REACHED,
              `An organization can have at most ${MAX_DOMAINS} domains.`,
            );
          }
          const domain = await tx.domains.create({
            organizationId,
            userId: auth.userId,
            domain: name,
            verificationToken: generateToken(),
          });
          await record(tx, { auth, domain, eventType: AUDIT_EVENTS.DOMAIN_ADDED });
          return domain;
        });
      } catch (err) {
        if (isUniqueViolation(err, 'organization_domains_organization_id_domain_key')) {
          throw conflictError(
            ERROR_CODES.DOMAIN_ALREADY_ADDED,
            'The organization already has this domain.',
            err,
          );
        }
        throw err;
      }
    },

    /** Looks for the record in the DNS. Repeating it for a verified domain changes nothing. */
    async verify({ auth, organizationId, domainId }) {
      const ids = { auth, organizationId, domainId };
      const found = await store.transaction((tx) => authorizeChange(tx, ids));
      if (found.verifiedAt) return found;

      // Outside of any transaction, because it waits for other servers.
      if (!(await isPublished(found))) {
        await record(store, {
          auth,
          domain: found,
          eventType: AUDIT_EVENTS.DOMAIN_VERIFICATION_FAILED,
        });
        throw conflictError(
          ERROR_CODES.DOMAIN_VERIFICATION_FAILED,
          'The TXT record was not found. New records can take a while to appear.',
        );
      }
      try {
        return await store.transaction(async (tx) => {
          const before = await authorizeChange(tx, ids);
          if (before.verifiedAt) return before;
          const domain = await tx.domains.markVerified({ organizationId, domainId });
          await record(tx, { auth, domain, eventType: AUDIT_EVENTS.DOMAIN_VERIFIED });
          return domain;
        });
      } catch (err) {
        if (isUniqueViolation(err, 'organization_domains_verified_idx')) {
          throw conflictError(
            ERROR_CODES.DOMAIN_TAKEN,
            'Another organization has verified this domain, and must remove it first.',
            err,
          );
        }
        throw err;
      }
    },

    /** Chooses the connection for people with an address in the domain. */
    updateRoute({ auth, organizationId, domainId, ssoConnectionId }) {
      return store.transaction(async (tx) => {
        const before = await authorizeChange(tx, { auth, organizationId, domainId });
        if (before.ssoConnectionId === ssoConnectionId) return before;
        if (!before.verifiedAt) {
          throw conflictError(
            ERROR_CODES.DOMAIN_NOT_VERIFIED,
            'Verify the domain before it leads to a connection.',
          );
        }
        const connectionId = ssoConnectionId;
        if (connectionId && !(await tx.ssoConnections.findById({ organizationId, connectionId }))) {
          throw conflictError(
            ERROR_CODES.INVALID_SSO_CONNECTION,
            'The organization has no such connection.',
          );
        }
        const domain = await tx.domains.updateRoute({ organizationId, domainId, connectionId });
        await record(tx, {
          auth,
          domain,
          eventType: AUDIT_EVENTS.DOMAIN_UPDATED,
          metadata: {
            values: {
              ssoConnectionId: { before: before.ssoConnectionId, after: ssoConnectionId },
            },
          },
        });
        return domain;
      });
    },

    /** Another organization can verify the domain from then on. */
    async remove({ auth, organizationId, domainId }) {
      await store.transaction(async (tx) => {
        const domain = await authorizeChange(tx, { auth, organizationId, domainId });
        await tx.domains.remove({ organizationId, domainId });
        await record(tx, { auth, domain, eventType: AUDIT_EVENTS.DOMAIN_REMOVED });
      });
    },
  };
}
