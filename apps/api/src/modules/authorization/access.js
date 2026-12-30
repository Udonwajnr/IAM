/**
 * Access is what someone may do in one place: a member in an organization, or
 * an end user in an application. Null means that they have no place there.
 */

export const permissionsOf = (roles) => new Set(roles.flatMap(({ permissions }) => permissions));

/**
 * Decides whether access includes a permission. The only place that does, for
 * members and end users alike. Anything that is not plainly allowed is refused,
 * including permissions that do not exist.
 */
export function decide(access, permission) {
  if (!access) return { isAllowed: false, reason: 'NO_ACCESS' };
  if (!access.permissions.has(permission)) {
    return { isAllowed: false, reason: 'MISSING_PERMISSION' };
  }
  return { isAllowed: true, reason: null };
}

/**
 * Remembers what was loaded for a principal. Every request creates a new
 * principal object, so nothing is remembered longer than one request.
 */
export function createRequestMemo() {
  const memo = new WeakMap();
  return (principal, key, load) => {
    if (!memo.has(principal)) memo.set(principal, new Map());
    const loaded = memo.get(principal);
    if (!loaded.has(key)) loaded.set(key, load());
    return loaded.get(key);
  };
}
