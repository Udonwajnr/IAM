import { notFoundError } from '../../lib/errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';

/**
 * The signed-in administrator's own account. A user is shared by all their
 * organizations, so no organization's administrator may edit it for them.
 */
export function createUserService({ store }) {
  async function findAccount(repositories, auth) {
    const account = await repositories.users.findAccount(auth.userId);
    if (!account) throw notFoundError();
    return account;
  }

  return {
    get: ({ auth }) => findAccount(store, auth),

    update({ auth, changes }) {
      return store.transaction(async (tx) => {
        const before = await findAccount(tx, auth);
        if (changes.name === before.name) return before;

        const account = await tx.users.updateName({ id: auth.userId, name: changes.name });
        // Concerns no single organization, so it is a platform event.
        await tx.auditEvents.record({
          auth,
          eventType: AUDIT_EVENTS.USER_PROFILE_UPDATED,
          resourceType: 'user',
          resourceId: auth.userId,
          metadata: { changedFields: ['name'] },
        });
        return account;
      });
    },
  };
}
