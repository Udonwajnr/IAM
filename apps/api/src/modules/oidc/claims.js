const seconds = (date) => Math.floor(date.getTime() / 1000);

/**
 * What each scope lets a client see, and where it comes from (OpenID Connect
 * Core section 5.4). Everything else about an end user stays here: `metadata`,
 * the status, the phone number, their identities and roles.
 */
const CLAIMS = Object.freeze({
  profile: {
    name: ({ name }) => name,
    given_name: ({ givenName }) => givenName,
    family_name: ({ familyName }) => familyName,
    preferred_username: ({ username }) => username,
    picture: ({ profile }) => profile.picture,
    website: ({ profile }) => profile.website,
    locale: ({ profile }) => profile.locale,
    zoneinfo: ({ profile }) => profile.zoneinfo,
    updated_at: ({ updatedAt }) => seconds(updatedAt),
  },
  email: {
    email: ({ email }) => email,
    email_verified: ({ emailVerifiedAt }) => emailVerifiedAt !== null,
  },
});

/** The claims of ID tokens, besides those above. */
const ID_TOKEN_CLAIMS = ['sub', 'iss', 'aud', 'exp', 'iat', 'auth_time', 'nonce', 'amr', 'acr'];

export const SUPPORTED_CLAIMS = Object.freeze([
  ...ID_TOKEN_CLAIMS,
  ...Object.values(CLAIMS).flatMap(Object.keys),
]);

/** The claims about an end user that these scopes allow. Leaves out what is not known. */
export function getUserClaims(endUser, scopes) {
  const readers = scopes.flatMap((scope) => Object.entries(CLAIMS[scope] ?? {}));
  return Object.fromEntries(
    readers
      .map(([claim, read]) => [claim, read(endUser)])
      .filter(([, value]) => value !== null && value !== undefined),
  );
}
