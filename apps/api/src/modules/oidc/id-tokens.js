import { SignJWT } from 'jose';
import { createKeySet } from '../authentication/key-set.js';

/** The one algorithm that every OpenID Connect client supports (Core section 15.1). */
const ALGORITHM = 'RS256';

/**
 * Issues ID tokens, which tell a client who signed in. They have a key and an
 * algorithm of their own, and nothing here verifies them: they are for the
 * client alone, and no endpoint of IdentityHub accepts one.
 *
 * @param issuer The same as in access tokens and in the metadata.
 */
export async function createIdTokens({ issuer, ttlSeconds, privateKey, additionalPublicKeys }) {
  const keySet = await createKeySet({ algorithm: ALGORITHM, privateKey, additionalPublicKeys });

  return {
    keySet,

    /**
     * @param subject What this client knows the end user by.
     * @param authenticatedAt When the end user signed in, however long ago. Null
     *   when an identity provider did not say. The claim is then left out, like
     *   `amr` when the methods are not known.
     * @param acr From `acrOf`. Left out when it is not known.
     * @param nonce From the authorization request. Leave it out when refreshing
     *   (Core section 12.2).
     */
    issue({ clientId, subject, authenticatedAt, authenticationMethods, acr, nonce }) {
      const issuedAt = Math.floor(Date.now() / 1000);
      // No `azp`: the client is the only audience, so it would say the same again.
      return new SignJWT({
        ...(authenticatedAt && { auth_time: Math.floor(authenticatedAt.getTime() / 1000) }),
        ...(authenticationMethods.length > 0 && { amr: authenticationMethods }),
        ...(acr && { acr }),
        nonce,
      })
        .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT', kid: keySet.signingKeyId })
        .setIssuer(issuer)
        .setSubject(subject)
        .setAudience(clientId)
        .setIssuedAt(issuedAt)
        .setExpirationTime(issuedAt + ttlSeconds)
        .sign(privateKey);
    },
  };
}
