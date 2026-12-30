export const OPENID = 'openid';

/**
 * The scopes of OpenID Connect that applications can switch on, with what end
 * users see when they are asked. They are stored like any other scope of the
 * application, so consent and withdrawal work the same.
 */
const DESCRIPTIONS = Object.freeze({
  [OPENID]: 'Recognize your account when you sign in',
  profile: 'See your profile, such as your name, username, picture and language',
  email: 'See your email address, and whether it is verified',
});

export const OIDC_SCOPES = Object.freeze(Object.keys(DESCRIPTIONS));
export const isOidcScope = (key) => OIDC_SCOPES.includes(key);
export const describeOidcScope = (key) => DESCRIPTIONS[key];
/** Without duplicates, and always in the same order. */
export const sortOidcScopes = (keys) => OIDC_SCOPES.filter((key) => keys.includes(key));
