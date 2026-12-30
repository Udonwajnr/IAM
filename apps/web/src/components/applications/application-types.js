export const APPLICATION_TYPES = {
  WEB: {
    label: 'Web application',
    description: 'Runs on a server, which can keep a client secret.',
  },
  SPA: {
    label: 'Single-page application',
    description: 'Runs in the browser. It cannot keep a secret, and uses PKCE alone.',
  },
  NATIVE: {
    label: 'Mobile or desktop application',
    description: 'Installed on a device. It cannot keep a secret, and uses PKCE alone.',
  },
  MACHINE_TO_MACHINE: { label: 'Machine to machine', description: '' },
};

export const isPublicType = (type) => type === 'SPA' || type === 'NATIVE';

export const AUTH_METHODS = {
  CLIENT_SECRET_BASIC: 'Client secret in the Authorization header',
  CLIENT_SECRET_POST: 'Client secret in the request body',
  NONE: 'No secret (PKCE only)',
};

export const OIDC_SCOPES = [
  {
    value: 'openid',
    label: 'openid',
    hint: 'Tells the application who signed in, with an ID token.',
  },
  { value: 'profile', label: 'profile', hint: 'Name, username, picture, website and language.' },
  { value: 'email', label: 'email', hint: 'Email address, and whether it was verified.' },
];

/** One address on each line. */
export const toLines = (text) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
