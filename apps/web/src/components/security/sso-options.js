export const PROVIDER_TYPES = {
  ENTRA_ID: 'Microsoft Entra ID',
  OKTA: 'Okta',
  GOOGLE_WORKSPACE: 'Google Workspace',
  OTHER: 'Another provider',
};

/** Fields that a provider can fill. The names left empty use the default. */
export const ATTRIBUTES = [
  { field: 'email', label: 'Email', source: 'email' },
  { field: 'name', label: 'Full name', source: 'name' },
  { field: 'givenName', label: 'First name', source: 'given_name' },
  { field: 'familyName', label: 'Last name', source: 'family_name' },
  { field: 'username', label: 'Username', source: 'preferred_username' },
  { field: 'picture', label: 'Picture', source: 'picture' },
];

export const CLIENT_AUTH_METHODS = [
  { value: 'CLIENT_SECRET_BASIC', label: 'Secret in the Authorization header' },
  { value: 'CLIENT_SECRET_POST', label: 'Secret in the request body' },
  { value: 'NONE', label: 'No secret' },
];
