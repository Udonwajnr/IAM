import { permissionsOf } from '../authorization/access.js';

const MAX_REQUESTED = 50;
/** RFC 6749 section 3.3: separated by single spaces, in any order. */
const SCOPE_VALUE = /^[\x21\x23-\x5B\x5D-\x7E]{1,100}( [\x21\x23-\x5B\x5D-\x7E]{1,100})*$/;

/** The scopes in a `scope` parameter without duplicates, or null when it is malformed. */
export function parseScope(value) {
  if (!SCOPE_VALUE.test(value)) return null;
  const keys = [...new Set(value.split(' '))];
  return keys.length <= MAX_REQUESTED ? keys : null;
}

/**
 * Of some scopes, those that the end user can grant now. A scope can require a
 * permission, and nobody can hand a client what they may not do themselves.
 *
 * @param owner `{ organizationId, applicationId, endUserId }`
 * @param isConsented Return only those that the end user has approved as well.
 */
export async function findGrantableScopes(repositories, { owner, keys, isConsented = false }) {
  const scopes = await repositories.oauthScopes.findByKeys({ owner, keys, isConsented });
  if (scopes.every(({ permission }) => permission === null)) return scopes;

  const roles = await repositories.endUserRoles.findActiveAccess(owner);
  const permissions = permissionsOf(roles ?? []);
  return scopes.filter(({ permission }) => permission === null || permissions.has(permission.key));
}
