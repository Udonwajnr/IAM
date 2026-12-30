import { randomUUID } from 'node:crypto';
import { errors, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { OAUTH_PATHS } from '../oauth/oauth-paths.js';
import { OPENID } from '../oidc/oidc-scopes.js';
import { createKeySet } from './key-set.js';

const ALGORITHM = 'ES256';
/** RFC 9068. Keeps access tokens apart from ID tokens, which also have another key. */
const TOKEN_TYPE = 'at+jwt';

// Each kind of principal has its own audience as well as its own claim, and
// both are checked. The values are part of issued tokens, so do not change them.
const USER = { audience: 'identityhub:control-plane', type: 'user' };
const END_USER = { audience: 'identityhub:end-user', type: 'end_user' };

/**
 * Tokens for clients are meant for the API of their application, and not for
 * IdentityHub. So each application has an audience of its own. Tokens with the
 * scope `openid` can also be used at the UserInfo endpoint, and nowhere else.
 */
export const getApplicationAudience = (applicationId) => `identityhub:application:${applicationId}`;
const createClientPrincipal = (audience) => ({ audience, type: END_USER.type });

const userClaims = z.object({
  sub: z.uuid(),
  sid: z.uuid(),
  principal_type: z.literal(USER.type),
});
const endUserClaims = z.object({
  sub: z.uuid(),
  sid: z.uuid(),
  principal_type: z.literal(END_USER.type),
  organization_id: z.uuid(),
  application_id: z.uuid(),
});
const clientClaims = endUserClaims.extend({
  // Not always the ID of the end user. See modules/oidc/subjects.js.
  sub: z.string().min(1).max(255),
  aud: z.union([z.string(), z.array(z.string())]),
  jti: z.string(),
  iat: z.number(),
  exp: z.number(),
  client_id: z.string(),
  scope: z.string(),
});

/**
 * Issues and verifies access tokens. Nothing else accepts a JWT.
 *
 * @param privateKey Signs new tokens.
 * @param additionalPublicKeys Also accepted when verifying, for key rotation.
 */
export async function createAccessTokens({ issuer, ttlSeconds, privateKey, additionalPublicKeys }) {
  const keySet = await createKeySet({ algorithm: ALGORITHM, privateKey, additionalPublicKeys });
  const userInfoAudience = `${issuer}${OAUTH_PATHS.USERINFO}`;

  /** A token never outlives its session, whose end is `notAfter`. */
  async function issue(principal, { subject, sessionId, notAfter, claims = {} }) {
    const issuedAt = Math.floor(Date.now() / 1000);
    const expiresAt = Math.min(issuedAt + ttlSeconds, Math.floor(notAfter.getTime() / 1000));
    const accessToken = await new SignJWT({
      ...claims,
      sid: sessionId,
      principal_type: principal.type,
    })
      .setProtectedHeader({ alg: ALGORITHM, typ: TOKEN_TYPE, kid: keySet.signingKeyId })
      .setIssuer(issuer)
      .setAudience(principal.audience)
      .setSubject(subject)
      .setJti(randomUUID())
      .setIssuedAt(issuedAt)
      .setExpirationTime(expiresAt)
      .sign(privateKey);
    return { accessToken, expiresIn: expiresAt - issuedAt };
  }

  function getVerificationKey({ kid }) {
    const key = keySet.find(kid);
    if (!key) throw new errors.JWKSNoMatchingKey();
    return key;
  }

  /** Returns the claims, or null when the token is not acceptable for any reason. */
  async function verify(principal, claimsSchema, token) {
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, getVerificationKey, {
        algorithms: [ALGORITHM],
        typ: TOKEN_TYPE,
        issuer,
        audience: principal.audience,
        requiredClaims: ['sub', 'iat', 'exp', 'jti'],
      });
      return claimsSchema.safeParse(payload).data ?? null;
    } catch (err) {
      if (err instanceof errors.JOSEError) return null;
      throw err;
    }
  }

  return {
    issuer,
    keySet,

    issueForUser: ({ userId, sessionId, notAfter }) =>
      issue(USER, { subject: userId, sessionId, notAfter }),

    issueForEndUser: ({ endUserId, organizationId, applicationId, sessionId, notAfter }) =>
      issue(END_USER, {
        subject: endUserId,
        sessionId,
        notAfter,
        claims: { organization_id: organizationId, application_id: applicationId },
      }),

    /**
     * For a client that an end user authorized. Follows RFC 9068.
     *
     * @param subject What this client knows the end user by.
     */
    issueForClient({ clientId, scopes, subject, organizationId, applicationId, ...session }) {
      const audience = getApplicationAudience(applicationId);
      const isOpenId = scopes.includes(OPENID);
      return issue(createClientPrincipal(isOpenId ? [audience, userInfoAudience] : audience), {
        subject,
        ...session,
        claims: {
          client_id: clientId,
          scope: scopes.join(' '),
          organization_id: organizationId,
          application_id: applicationId,
        },
      });
    },

    /** The claims of a token that this client received, or null. */
    async verifyForClient(token, { applicationId, organizationId, clientId }) {
      const claims = await verify(
        createClientPrincipal(getApplicationAudience(applicationId)),
        clientClaims,
        token,
      );
      const isOwn = claims?.client_id === clientId && claims.organization_id === organizationId;
      return isOwn ? claims : null;
    },

    /** The claims of a token that may be used at the UserInfo endpoint, or null. */
    verifyForUserInfo: (token) =>
      verify(createClientPrincipal(userInfoAudience), clientClaims, token),

    async verifyUser(token) {
      const claims = await verify(USER, userClaims, token);
      return claims && { userId: claims.sub, sessionId: claims.sid };
    },

    async verifyEndUser(token) {
      const claims = await verify(END_USER, endUserClaims, token);
      return (
        claims && {
          endUserId: claims.sub,
          organizationId: claims.organization_id,
          applicationId: claims.application_id,
          sessionId: claims.sid,
        }
      );
    },
  };
}
