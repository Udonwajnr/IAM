/** What policies can control, in the words of the interface. */
export const ACTIONS = {
  'applications:update': 'Renaming an application',
  'applications:manage-oauth': 'Changing the sign-in settings of an application',
  'applications:manage-secrets': 'Managing client secrets',
  'applications:disable': 'Disabling and enabling an application',
  'end-users:update': 'Changing an end user',
  'end-users:suspend': 'Suspending and reactivating an end user',
  'end-users:delete': 'Deactivating an end user',
  'end-users:reset-mfa': 'Resetting the second factor of an end user',
  'sso-connections:manage': 'Changing a single sign-on connection',
  'profiles:read': 'End users reading the profiles of others',
};

/** What applies when no policy matches. */
export const POLICY_USES = {
  RESTRICTS:
    'Without a policy, everyone whose roles include it may do this. So use Deny policies here.',
  REQUIRED: 'Without a matching Allow policy nobody may do this, whatever their roles are.',
  REQUIRED_UNLESS_OWNER:
    'Without a matching Allow policy, end users can read only their own profile.',
};

export const EFFECTS = { ALLOW: 'Allow', DENY: 'Deny' };

/** Why a decision came out as it did. */
export const REASONS = {
  NO_ACCESS: 'They have no access here, for example because they are suspended.',
  MISSING_PERMISSION: 'None of their roles includes this.',
  RESOURCE_NOT_FOUND: 'There is no such record in this organization.',
  RESOURCE_NOT_ACTIVE: 'The record is not active.',
  INVALID_POLICY: 'A policy could not be evaluated, so the answer is no.',
  DENIED_BY_POLICY: 'A policy denies it.',
  NO_POLICY_ALLOWS: 'Their roles include it, but no active policy allows it.',
  ALLOWED_BY_POLICY: 'Their roles include it, and a policy allows it.',
  ALLOWED_BY_OWNERSHIP: 'It is their own record.',
  ALLOWED_BY_ROLE: 'Their roles include it, and no policy denies it.',
};

export const POLICY_OUTCOMES = {
  MATCHED: 'Applies',
  NOT_MATCHED: 'Does not apply',
  UNKNOWN: 'A value is missing',
  INVALID: 'Not valid',
};
