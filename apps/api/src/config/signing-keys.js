import { createPrivateKey, createPublicKey } from 'node:crypto';

/** NIST and RFC 7518 section 3.3 set the minimum. Above the maximum, signing is only slow. */
const RSA_BITS = { min: 2048, max: 4096 };

function requireP256(key) {
  if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('Not a P-256 key');
  return key;
}

function requireRsa(key) {
  const { modulusLength } = key.asymmetricKeyDetails ?? {};
  const isStrong = modulusLength >= RSA_BITS.min && modulusLength <= RSA_BITS.max;
  if (key.asymmetricKeyType !== 'rsa' || !isStrong) throw new Error('Not a usable RSA key');
  return key;
}

const readPrivateKey = (value) =>
  createPrivateKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'pkcs8' });
const readPublicKey = (value) =>
  createPublicKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'spki' });

/** For access tokens. Each reads a base64 key, and throws when it is anything else. */
export const parsePrivateKey = (value) => requireP256(readPrivateKey(value));
export const parsePublicKey = (value) => requireP256(readPublicKey(value));

/** The same for ID tokens. */
export const parseRsaPrivateKey = (value) => requireRsa(readPrivateKey(value));
export const parseRsaPublicKey = (value) => requireRsa(readPublicKey(value));
