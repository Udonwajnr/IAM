import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { AUDIT_EVENTS } from '../audit/audit-events.js';
import { ssoProviderOf } from '../end-users/end-user-identity.repository.js';
import { mapAttributes } from './attribute-mapping.js';
import { FederationError } from './federation-error.js';

const MAX_SUBJECT_LENGTH = 255;
const NO_CONTROL_CHARACTERS = /^\P{Cc}+$/u;
const PROFILE_FIELDS = ['name', 'givenName', 'familyName'];
const RACES = [
  'end_users_normalized_email_idx',
  'end_users_username_idx',
  'end_user_identities_organization_id_provider_provider_subje_key',
];

const refuse = (reason, details) => {
  throw new FederationError(reason, { details });
};
const domainOf = (email) => email.slice(email.lastIndexOf('@') + 1);

/** Whether creating failed because another request was faster. */
export const isProvisioningRace = (err) => RACES.some((index) => isUniqueViolation(err, index));

/**
 * Finds out which end user someone is after an identity provider vouched for
 * them. Only the provider's permanent identifier counts, within one connection
 * of one organization. An email address never decides it: whoever controls the
 * provider could claim any address.
 *
 * Call it in a transaction that holds the lock on the organization.
 *
 * @param external What the provider said, verified. See the providers.
 */
export async function resolveAccount(tx, { connection, external, applicationId, request }) {
  const { organizationId, id: ssoConnectionId } = connection;
  const { issuer, subject: providerSubject } = external;
  if (providerSubject.length > MAX_SUBJECT_LENGTH || !NO_CONTROL_CHARACTERS.test(providerSubject)) {
    refuse('SUBJECT_INVALID');
  }

  const { fields, ignored } = mapAttributes(external.attributes, connection.attributeMapping);
  const { email, picture, ...names } = fields;
  // The provider's word counts only for addresses in a domain that is proven to
  // be the organization's, and that this connection is responsible for.
  const isEmailVerified =
    Boolean(email) &&
    external.isEmailVerified &&
    (await tx.domains.isRouted({
      organizationId,
      domain: domainOf(email),
      connectionId: ssoConnectionId,
    }));
  const emailVerifiedAt = isEmailVerified ? new Date() : null;

  const known = await tx.endUserIdentities.findForSso({
    organizationId,
    ssoConnectionId,
    issuer,
    providerSubject,
  });
  if (known) {
    const { id: identityId, endUserId } = known;
    // Locked for the change below, so that two sign-ins at once do not wait for
    // each other forever.
    const endUser = await tx.endUsers.findByIdForUpdate({ organizationId, endUserId });
    if (!endUser) refuse('ACCOUNT_DELETED', { endUserId });
    if (endUser.status !== 'ACTIVE') refuse('ACCOUNT_SUSPENDED', { endUserId });
    await tx.endUserIdentities.recordSignIn({ organizationId, identityId, email, emailVerifiedAt });
    if (connection.updatesProfiles) {
      await updateProfile(tx, { endUser, names, picture, ssoConnectionId, request });
    }
    return { endUserId, identityId, ignored };
  }

  if (!connection.createsEndUsers) refuse('NO_ACCOUNT');
  if (!email) refuse('EMAIL_MISSING', { ignored });
  if (await tx.endUsers.isEmailTaken({ organizationId, email })) refuse('EMAIL_IN_USE');
  const { username, ...otherNames } = names;
  const isUsernameFree =
    username && !(await tx.endUsers.isUsernameTaken({ organizationId, username }));
  const { id: endUserId } = await tx.endUsers.create({
    organizationId,
    fields: {
      ...otherNames,
      ...(isUsernameFree && { username }),
      email,
      normalizedEmail: email,
      emailVerifiedAt,
      profile: picture ? { picture } : {},
    },
  });
  const { id: identityId } = await tx.endUserIdentities.create({
    organizationId,
    endUserId,
    provider: ssoProviderOf(ssoConnectionId),
    ssoConnectionId,
    issuer,
    providerSubject,
    email,
    emailVerifiedAt,
    lastAuthenticatedAt: new Date(),
  });
  await tx.auditEvents.record({
    auth: { request },
    organizationId,
    eventType: AUDIT_EVENTS.END_USER_PROVISIONED,
    resourceType: 'end_user',
    resourceId: endUserId,
    metadata: { applicationId, ssoConnectionId, identityId, isEmailVerified },
  });
  return { endUserId, identityId, ignored };
}

/** Never the email address or username, which other systems may rely on. */
async function updateProfile(tx, { endUser, names, picture, ssoConnectionId, request }) {
  const { id: endUserId, organizationId } = endUser;
  const fields = Object.fromEntries(
    PROFILE_FIELDS.filter((field) => names[field] && names[field] !== endUser[field]).map(
      (field) => [field, names[field]],
    ),
  );
  if (picture && picture !== endUser.profile.picture) {
    fields.profile = { ...endUser.profile, picture };
  }
  const changedFields = Object.keys(fields);
  if (changedFields.length === 0) return;
  await tx.endUsers.updateFields({ organizationId, endUserId, fields });
  await tx.auditEvents.record({
    auth: { request },
    organizationId,
    eventType: AUDIT_EVENTS.END_USER_UPDATED,
    resourceType: 'end_user',
    resourceId: endUserId,
    metadata: { changedFields, ssoConnectionId },
  });
}
