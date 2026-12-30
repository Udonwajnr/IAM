import { createPublicKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader, SignJWT } from 'jose';
import { createAccessTokens } from '../../src/modules/authentication/access-tokens.js';
import { readBearerToken } from '../../src/modules/authentication/bearer-token.js';

const createKey = () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
const privateKey = createKey();
const options = { issuer: 'https://id.example.com', ttlSeconds: 900, privateKey };
const userId = randomUUID();
const sessionId = randomUUID();
const notAfter = new Date(Date.now() + 3_600_000);
const user = { userId, sessionId };
const endUser = {
  sessionId: randomUUID(),
  endUserId: randomUUID(),
  organizationId: randomUUID(),
  applicationId: randomUUID(),
};

let tokens;
let userToken;
let endUserToken;
beforeAll(async () => {
  tokens = await createAccessTokens(options);
  userToken = (await tokens.issueForUser({ ...user, notAfter })).accessToken;
  endUserToken = (await tokens.issueForEndUser({ ...endUser, notAfter })).accessToken;
});

/** A correctly signed token for a user, with some claims or headers replaced. */
function forge({ claims = {}, header = {}, key = privateKey } = {}) {
  const payload = Object.fromEntries(
    Object.entries({ ...decodeJwt(userToken), ...claims }).filter(([, value]) => value !== null),
  );
  return new SignJWT(payload)
    .setProtectedHeader({ ...decodeProtectedHeader(userToken), ...header })
    .sign(key);
}

it('issues tokens with all claims, and nothing personal', async () => {
  const now = Math.floor(Date.now() / 1000);
  expect(decodeProtectedHeader(userToken)).toEqual({
    alg: 'ES256',
    typ: 'at+jwt',
    kid: expect.any(String),
  });
  const claims = decodeJwt(userToken);
  expect(claims).toEqual({
    iss: 'https://id.example.com',
    aud: 'identityhub:control-plane',
    sub: userId,
    sid: sessionId,
    principal_type: 'user',
    jti: expect.any(String),
    iat: expect.any(Number),
    exp: expect.any(Number),
  });
  expect(claims.exp - claims.iat).toBeGreaterThanOrEqual(899);
  expect(claims.exp - claims.iat).toBeLessThanOrEqual(901);
  expect(Math.abs(claims.iat - now)).toBeLessThan(10);
  expect(decodeJwt(endUserToken)).toMatchObject({
    aud: 'identityhub:end-user',
    sub: endUser.endUserId,
    sid: endUser.sessionId,
    principal_type: 'end_user',
    organization_id: endUser.organizationId,
    application_id: endUser.applicationId,
  });
  expect(decodeJwt((await tokens.issueForUser({ ...user, notAfter })).accessToken).jti).not.toBe(
    claims.jti,
  );
});

it('issues no token that outlives its session', async () => {
  const issued = await tokens.issueForUser({ ...user, notAfter: new Date(Date.now() + 60_000) });
  const { exp } = decodeJwt(issued.accessToken);
  expect(exp * 1000).toBeLessThanOrEqual(Date.now() + 60_000);
  expect(issued.expiresIn).toBeGreaterThan(55);
  expect(issued.expiresIn).toBeLessThanOrEqual(60);
});

it('verifies each kind of token for its own kind of principal only', async () => {
  expect(await tokens.verifyUser(userToken)).toEqual(user);
  expect(await tokens.verifyEndUser(endUserToken)).toEqual(endUser);
  expect(await tokens.verifyUser(endUserToken)).toBeNull();
  expect(await tokens.verifyEndUser(userToken)).toBeNull();
});

it('verifies the token of a client for that client only', async () => {
  const { sessionId: endUserSession, ...owner } = endUser;
  const client = { ...owner, clientId: randomUUID() };
  const { accessToken } = await tokens.issueForClient({
    ...client,
    subject: 'pairwise-subject',
    scopes: ['orders:read'],
    sessionId: endUserSession,
    notAfter,
  });
  expect(await tokens.verifyForClient(accessToken, client)).toMatchObject({
    sub: 'pairwise-subject',
    aud: `identityhub:application:${client.applicationId}`,
    client_id: client.clientId,
    scope: 'orders:read',
  });
  for (const field of ['clientId', 'organizationId', 'applicationId']) {
    const other = { ...client, [field]: randomUUID() };
    expect(await tokens.verifyForClient(accessToken, other)).toBeNull();
  }
  expect(await tokens.verifyEndUser(accessToken)).toBeNull();
  expect(await tokens.verifyUser(accessToken)).toBeNull();
  expect(await tokens.verifyForUserInfo(accessToken)).toBeNull();
  expect(await tokens.verifyForClient(endUserToken, client)).toBeNull();
});

it('accepts the unchanged copy that the next tests alter', async () => {
  expect(await tokens.verifyUser(await forge())).toEqual(user);
});

const past = Math.floor(Date.now() / 1000) - 10;
it.each([
  ['expired', { claims: { exp: past } }],
  ['without expiry', { claims: { exp: null } }],
  ['without a session', { claims: { sid: null } }],
  ['with a session that is not an ID', { claims: { sid: 'x' } }],
  ['without a token ID', { claims: { jti: null } }],
  ['not valid yet', { claims: { nbf: past + 1000 } }],
  ['from another issuer', { claims: { iss: 'https://evil.example' } }],
  ['for another audience', { claims: { aud: 'identityhub:end-user' } }],
  ['without an audience', { claims: { aud: null } }],
  ['of another principal type', { claims: { principal_type: 'end_user' } }],
  ['without a principal type', { claims: { principal_type: null } }],
  ['with a subject that is not an ID', { claims: { sub: 'admin' } }],
  ['of another JWT type', { header: { typ: 'JWT' } }],
  ['with an unknown key ID', { header: { kid: 'other' } }],
  ['without a key ID', { header: { kid: undefined } }],
  ['signed with another key', { key: createKey() }],
])('rejects a token %s', async (_case, changes) => {
  expect(await tokens.verifyUser(await forge(changes))).toBeNull();
});

it('rejects altered, unsigned and wrongly signed tokens', async () => {
  const [header, , signature] = userToken.split('.');
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const altered = encode({ ...decodeJwt(userToken), sub: randomUUID() });
  const payload = userToken.split('.')[1];
  const { kid } = decodeProtectedHeader(userToken);
  // The public key used as an HMAC secret, against verifiers that trust `alg`.
  const publicKey = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  const confused = await new SignJWT(decodeJwt(userToken))
    .setProtectedHeader({ alg: 'HS256', typ: 'at+jwt', kid })
    .sign(new Uint8Array(publicKey));

  for (const token of [
    `${header}.${altered}.${signature}`,
    `${header}.${payload}.`,
    `${encode({ alg: 'none', typ: 'at+jwt', kid })}.${payload}.`,
    confused,
    'not-a-token',
    '..',
    '',
    null,
  ]) {
    expect(await tokens.verifyUser(token)).toBeNull();
  }
});

it('lets a key be replaced without rejecting current tokens', async () => {
  const newKey = createKey();
  const publicKeyOf = (key) => createPublicKey(key);
  const prepared = await createAccessTokens({
    ...options,
    additionalPublicKeys: [publicKeyOf(newKey)],
  });
  const switched = await createAccessTokens({
    ...options,
    privateKey: newKey,
    additionalPublicKeys: [publicKeyOf(privateKey)],
  });
  const finished = await createAccessTokens({ ...options, privateKey: newKey });
  const newToken = (await switched.issueForUser({ ...user, notAfter })).accessToken;

  expect(await prepared.verifyUser(newToken)).toEqual(user);
  expect(await switched.verifyUser(userToken)).toEqual(user);
  expect(await finished.verifyUser(newToken)).toEqual(user);
  expect(await finished.verifyUser(userToken)).toBeNull();
});

it.each([
  ['Bearer abc.def', 'abc.def'],
  ['bearer abc', 'abc'],
  ['Basic abc', null],
  ['Bearer', null],
  ['Bearer a b', null],
  ['', null],
  [undefined, null],
])('reads the header %j as %j', (header, token) => {
  expect(readBearerToken({ get: () => header })).toBe(token);
});
