import { notFoundError } from '../../lib/errors.js';

/**
 * Requires that a member may change the settings of an application, and returns
 * it, locked. It also locks the whole organization: these changes are rare, and
 * so they never meet a client that is just receiving a code or a token.
 */
export async function requireApplicationChange(tx, { authorization, auth, context, action }) {
  const { organizationId } = context;
  const access = await authorization.authorizeChange(tx, {
    auth,
    organizationId,
    permission: action,
  });
  const application = await tx.applications.findByIdForUpdate(context);
  if (!application) throw notFoundError();
  await authorization.requirePolicies(tx, { access, action, record: application });
  return application;
}
