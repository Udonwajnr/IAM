import { createPublicKey } from 'node:crypto';
import { calculateJwkThumbprint, exportJWK } from 'jose';

/**
 * The key that signs one kind of token, and those that are published with it
 * while keys are being replaced. A key is named by its RFC 7638 thumbprint, so
 * its ID is the same in every process and after every restart.
 */
export async function createKeySet({ algorithm, privateKey, additionalPublicKeys = [] }) {
  // Derived from the private key, so the two always belong together.
  const publicKeys = [createPublicKey(privateKey), ...additionalPublicKeys];
  // `exportJWK` of a public key has only public members.
  const jwks = await Promise.all(publicKeys.map(exportJWK));
  const keyIds = await Promise.all(jwks.map((jwk) => calculateJwkThumbprint(jwk)));
  const byId = new Map(keyIds.map((kid, index) => [kid, { key: publicKeys[index], kid }]));

  return {
    algorithm,
    privateKey,
    signingKeyId: keyIds[0],
    /** The public key with this ID, or undefined when it is unknown or was retired. */
    find: (kid) => byId.get(kid)?.key,
    /** The public keys as JSON Web Keys (RFC 7517). */
    jwks: [...new Set(keyIds)].map((kid) => ({
      ...jwks[keyIds.indexOf(kid)],
      kid,
      alg: algorithm,
      use: 'sig',
    })),
  };
}
