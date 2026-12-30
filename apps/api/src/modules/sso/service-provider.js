/** Where the API answers identity providers. Mounted in app.js. */
export const SSO_PATH = '/sso';

/**
 * How IdentityHub appears to identity providers. Each connection has addresses
 * of its own, so an answer for one can never be taken for another's (RFC 9700,
 * section 4.4), and an assertion made for one has the wrong audience elsewhere.
 */
export function createServiceProvider({ issuer }) {
  const base = `${issuer}${SSO_PATH}`;
  return {
    oidcRedirectUri: ({ id }) => `${base}/oidc/${id}/callback`,
    samlEntityId: ({ id }) => `${base}/saml/${id}`,
    samlAcsUrl: ({ id }) => `${base}/saml/${id}/acs`,
    samlCompletionPath: ({ id }) => `${SSO_PATH}/saml/${id}/complete`,
  };
}
