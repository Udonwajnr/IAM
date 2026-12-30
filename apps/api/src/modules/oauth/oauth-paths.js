/** Where the endpoints are, below the issuer. The routers and the metadata share it. */
export const OAUTH_PATHS = Object.freeze({
  AUTHORIZE: '/oauth/authorize',
  TOKEN: '/oauth/token',
  USERINFO: '/oauth/userinfo',
  REVOKE: '/oauth/revoke',
  INTROSPECT: '/oauth/introspect',
  JWKS: '/.well-known/jwks.json',
  CONFIGURATION: '/.well-known/openid-configuration',
});
