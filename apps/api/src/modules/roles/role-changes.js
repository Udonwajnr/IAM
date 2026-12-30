import { isDeepStrictEqual } from 'node:util';

/** What an update really changes, with the values before and after. */
export function findChanges(before, changes) {
  return Object.fromEntries(
    Object.entries(changes)
      .filter(([field, value]) => !isDeepStrictEqual(value, before[field]))
      .map(([field, value]) => [field, { before: before[field], after: value }]),
  );
}

/** Compares two lists of permission keys. */
export function comparePermissions(before, after) {
  return {
    added: after.filter((key) => !before.includes(key)),
    removed: before.filter((key) => !after.includes(key)),
  };
}
