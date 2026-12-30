const BEARER = /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i;

/** The token from the Authorization header, or null. It is not verified yet. */
export function readBearerToken(req) {
  const header = req.get('Authorization');
  return typeof header === 'string' ? (BEARER.exec(header)?.[1] ?? null) : null;
}
