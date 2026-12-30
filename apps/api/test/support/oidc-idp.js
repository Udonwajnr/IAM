import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { exportJWK, SignJWT } from 'jose';

const now = () => Math.floor(Date.now() / 1000);
const createKey = () => ({
  kid: randomUUID(),
  ...generateKeyPairSync('rsa', { modulusLength: 2048 }),
});

/**
 * An OpenID Connect provider on a local port. It checks the client, the code and
 * PKCE, and really signs its ID tokens. Set `idp.next` to change one answer.
 */
export async function createOidcIdp({
  clientId = 'identityhub',
  clientSecret = 'idp-secret',
} = {}) {
  const keys = [createKey()];
  const codes = new Map();
  const idp = {
    clientId,
    clientSecret,
    /** Changes to the metadata, the ID token and the token response. */
    metadata: {},
    next: {},
    userInfo: null,
    /** What was called, to check that something was not. */
    calls: [],
    /** Runs before each answer, to do something at an exact moment. */
    beforeAnswer: async () => {},
  };

  async function issueToken({ code, changes }) {
    const { alg = 'RS256', key = keys.at(-1), header, ...claims } = changes;
    const payload = {
      iss: idp.issuer,
      sub: 'subject-1',
      aud: clientId,
      iat: now(),
      exp: now() + 300,
      nonce: code.nonce,
      ...code.claims,
      ...claims,
    };
    for (const name of Object.keys(payload)) if (payload[name] === null) delete payload[name];
    if (alg === 'none') {
      const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
      return `${encode({ alg })}.${encode(payload)}.`;
    }
    const secret = alg === 'HS256' ? Buffer.from(clientSecret.padEnd(32, '.')) : key.privateKey;
    return new SignJWT(payload).setProtectedHeader({ alg, kid: key.kid, ...header }).sign(secret);
  }

  const routes = {
    '/.well-known/openid-configuration': () => ({
      issuer: idp.issuer,
      authorization_endpoint: `${idp.issuer}/authorize`,
      token_endpoint: `${idp.issuer}/token`,
      userinfo_endpoint: `${idp.issuer}/userinfo`,
      jwks_uri: `${idp.issuer}/jwks`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      code_challenge_methods_supported: ['S256'],
      ...idp.metadata,
    }),
    '/jwks': async () => ({
      keys: await Promise.all(
        keys.map(async ({ kid, publicKey }) => ({
          ...(await exportJWK(publicKey)),
          kid,
          use: 'sig',
          alg: 'RS256',
        })),
      ),
    }),
    '/token': async ({ body, authorization }) => {
      // RFC 6749, section 2.3.1: both parts are encoded like a form.
      const credentials = Buffer.from(authorization?.split(' ')[1] ?? '', 'base64').toString();
      const [id, secret] = credentials.split(':').map(decodeURIComponent);
      if (id !== clientId || secret !== clientSecret)
        return { status: 401, error: 'invalid_client' };
      const code = codes.get(body.get('code'));
      codes.delete(body.get('code'));
      const challenge = createHash('sha256')
        .update(body.get('code_verifier') ?? '')
        .digest('base64url');
      if (!code || code.challenge !== challenge || code.redirectUri !== body.get('redirect_uri')) {
        return { status: 400, error: 'invalid_grant' };
      }
      const changes = idp.next;
      idp.next = {};
      return {
        access_token: 'upstream-access-token',
        refresh_token: 'upstream-refresh-token',
        token_type: 'Bearer',
        id_token: await issueToken({ code, changes }),
      };
    },
    '/userinfo': () => idp.userInfo ?? { status: 404 },
  };

  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    idp.calls.push(pathname);
    await idp.beforeAnswer(pathname);
    let text = '';
    for await (const chunk of req) text += chunk;
    const { status = 200, ...answer } = (await routes[pathname]?.({
      body: new URLSearchParams(text),
      authorization: req.headers.authorization,
    })) ?? { status: 404 };
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  idp.issuer = `http://127.0.0.1:${server.address().port}`;

  return Object.assign(idp, {
    /** Signs someone in, and returns the address that the browser comes back to. */
    signIn(url, claims = {}, changes = {}) {
      const { searchParams } = new URL(url);
      const code = randomUUID();
      codes.set(code, {
        claims,
        nonce: searchParams.get('nonce'),
        challenge: searchParams.get('code_challenge'),
        redirectUri: searchParams.get('redirect_uri'),
      });
      const callback = new URL(searchParams.get('redirect_uri'));
      const parameters = { code, state: searchParams.get('state'), ...changes };
      for (const [name, value] of Object.entries(parameters)) {
        if (value !== null) callback.searchParams.set(name, value);
      }
      return callback;
    },
    /** A key that the provider does not publish. */
    createKey,
    rotateKey: ({ keepsOld = false } = {}) => {
      if (!keepsOld) keys.length = 0;
      keys.push(createKey());
    },
    close: async () => {
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
    },
  });
}
