import { createPublicKey, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createLocalJWKSet, decodeJwt, decodeProtectedHeader, jwtVerify } from 'jose';
import { createAccessTokens } from '../../src/modules/authentication/access-tokens.js';
import { getUserClaims, SUPPORTED_CLAIMS } from '../../src/modules/oidc/claims.js';
import { createIdTokens } from '../../src/modules/oidc/id-tokens.js';
import { createProviderMetadata } from '../../src/modules/oidc/metadata.js';
import { configurationResponse, userInfoResponse } from '../../src/modules/oidc/oidc.schemas.js';
import { getSubject } from '../../src/modules/oidc/subjects.js';

const createKey = () => generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const [privateKey, newKey] = [createKey(), createKey()];
const issuer = 'https://id.example.com';
const options = { issuer, ttlSeconds: 300, privateKey };
const clientId = randomUUID();
const authenticatedAt = new Date('2026-01-02T03:04:05.678Z');
const input = {
  clientId,
  subject: 'subject-1',
  authenticatedAt,
  authenticationMethods: ['pwd'],
  nonce: 'nonce-1',
};
/** What a client does with a token, and the published keys. */
const validate = (token, { keySet }) =>
  jwtVerify(token, createLocalJWKSet({ keys: keySet.jwks }), {
    issuer,
    audience: clientId,
    algorithms: ['RS256'],
  });

describe('ID tokens', () => {
  it('have exactly the claims that say who signed in, when and how', async () => {
    const idTokens = await createIdTokens(options);
    const token = await idTokens.issue(input);
    const { payload } = await validate(token, idTokens);
    expect(payload).toEqual({
      iss: issuer,
      sub: 'subject-1',
      aud: clientId,
      iat: expect.any(Number),
      exp: payload.iat + 300,
      auth_time: 1767323045,
      amr: ['pwd'],
      nonce: 'nonce-1',
    });
    expect(Math.abs(payload.iat - Date.now() / 1000)).toBeLessThan(5);
    expect(decodeProtectedHeader(token)).toEqual({
      alg: 'RS256',
      typ: 'JWT',
      kid: idTokens.keySet.signingKeyId,
    });
  });

  it('have no nonce unless there is one', async () => {
    const idTokens = await createIdTokens(options);
    const token = await idTokens.issue({ ...input, nonce: undefined });
    expect(decodeJwt(token)).not.toHaveProperty('nonce');
  });

  it('are never accepted as access tokens, whatever they say', async () => {
    const accessTokens = await createAccessTokens({
      ...options,
      ttlSeconds: 900,
      privateKey: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey,
    });
    const idTokens = await createIdTokens(options);
    const token = await idTokens.issue({ ...input, clientId: `${issuer}/oauth/userinfo` });
    const client = { clientId, organizationId: randomUUID(), applicationId: randomUUID() };
    expect(await accessTokens.verifyUser(token)).toBeNull();
    expect(await accessTokens.verifyEndUser(token)).toBeNull();
    expect(await accessTokens.verifyForUserInfo(token)).toBeNull();
    expect(await accessTokens.verifyForClient(token, client)).toBeNull();
  });
});

describe('key rotation', () => {
  it('accepts old and new tokens while both keys are published, then only new ones', async () => {
    const before = await createIdTokens(options);
    const prepared = await createIdTokens({
      ...options,
      additionalPublicKeys: [createPublicKey(newKey)],
    });
    const switched = await createIdTokens({
      ...options,
      privateKey: newKey,
      additionalPublicKeys: [createPublicKey(privateKey)],
    });
    const finished = await createIdTokens({ ...options, privateKey: newKey });
    const [oldToken, newToken] = [await before.issue(input), await switched.issue(input)];

    expect(prepared.keySet.signingKeyId).toBe(before.keySet.signingKeyId);
    expect(prepared.keySet.jwks).toHaveLength(2);
    expect(switched.keySet.signingKeyId).not.toBe(before.keySet.signingKeyId);
    // Published before it is used, and known after it is not used any more.
    await validate(newToken, prepared);
    await validate(oldToken, switched);
    await validate(newToken, finished);
    await expect(validate(oldToken, finished)).rejects.toMatchObject({
      code: 'ERR_JWKS_NO_MATCHING_KEY',
    });
  });

  it('gives a key the same ID each time, and publishes it once', async () => {
    const [first, second] = await Promise.all([
      createIdTokens(options),
      createIdTokens({ ...options, additionalPublicKeys: [createPublicKey(privateKey)] }),
    ]);
    expect(second.keySet.jwks).toEqual(first.keySet.jwks);
  });

  it('publishes only public members', async () => {
    const { keySet } = await createIdTokens(options);
    expect(keySet.jwks.map((jwk) => Object.keys(jwk).sort())).toEqual([
      ['alg', 'e', 'kid', 'kty', 'n', 'use'],
    ]);
  });
});

describe('subject identifiers', () => {
  const secret = randomBytes(32).toString('base64url');
  const endUserId = randomUUID();

  it('are the ID of the end user for a public client', () => {
    expect(getSubject({ subjectSector: null }, endUserId)).toBe(endUserId);
  });

  it('are stable, and unrelated between end users and sectors, for a pairwise one', () => {
    const subject = getSubject({ subjectSector: { secret } }, endUserId);
    expect(subject).toMatch(/^[\w-]{43}$/);
    expect(getSubject({ subjectSector: { secret } }, endUserId)).toBe(subject);
    expect(getSubject({ subjectSector: { secret } }, randomUUID())).not.toBe(subject);
    const other = { subjectSector: { secret: randomBytes(32).toString('base64url') } };
    expect(getSubject(other, endUserId)).not.toBe(subject);
  });

  it('do not change between versions', () => {
    // Computed with `openssl dgst -sha256 -hmac`. If this fails, every client
    // would take its users for new ones.
    const known = { subjectSector: { secret: 'a'.repeat(43) } };
    expect(getSubject(known, '01890a5d-ac96-774b-bcce-b302099a8057')).toBe(
      'LzliU_6QJR0X534KWsGA-RRNbEDq62cRPynhP8lyr2s',
    );
  });
});

describe('claims about an end user', () => {
  const endUser = {
    id: randomUUID(),
    name: 'Ada Lovelace',
    givenName: 'Ada',
    familyName: null,
    username: 'ada',
    email: 'ada@example.com',
    emailVerifiedAt: null,
    phoneNumber: '+15550100',
    status: 'ACTIVE',
    profile: { locale: 'en-GB', zoneinfo: 'Europe/London', birthdate: '1815-12-10' },
    metadata: { plan: 'gold' },
    updatedAt: new Date('2026-01-02T03:04:05.678Z'),
  };

  it.each([
    [['openid'], {}],
    [['openid', 'orders:read'], {}],
    [['openid', 'email'], { email: 'ada@example.com', email_verified: false }],
    [
      ['openid', 'profile'],
      {
        name: 'Ada Lovelace',
        given_name: 'Ada',
        preferred_username: 'ada',
        locale: 'en-GB',
        zoneinfo: 'Europe/London',
        updated_at: 1767323045,
      },
    ],
  ])('for %j', (scopes, expected) => {
    expect(getUserClaims(endUser, scopes)).toEqual(expected);
  });

  it('say that an email is verified only when it is', () => {
    const verified = { ...endUser, emailVerifiedAt: new Date() };
    expect(getUserClaims(verified, ['email']).email_verified).toBe(true);
  });
});

it('describes the claims that exist', () => {
  const metadata = createProviderMetadata({ issuer, idTokenAlgorithm: 'RS256' });
  expect(configurationResponse.parse(metadata)).toEqual(metadata);
  expect(new Set(SUPPORTED_CLAIMS).size).toBe(SUPPORTED_CLAIMS.length);
  expect(SUPPORTED_CLAIMS).toEqual(expect.arrayContaining(Object.keys(userInfoResponse.shape)));
});
