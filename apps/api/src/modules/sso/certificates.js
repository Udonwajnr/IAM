import { X509Certificate } from 'node:crypto';

const MIN_RSA_BITS = 2048;

/** Reads PEM, or the bare base64 that SAML metadata contains. */
function read(text) {
  const base64 = text.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error('Not a certificate');
  return new X509Certificate(Buffer.from(base64, 'base64'));
}

/** Returns PEM in one form, or throws when the certificate cannot be used. */
export function normalizeCertificate(text) {
  let certificate;
  try {
    certificate = read(text);
  } catch (cause) {
    throw new Error('Must be one X.509 certificate in PEM', { cause });
  }
  // The library that verifies SAML signatures supports no other kind of key.
  const { asymmetricKeyType: type, asymmetricKeyDetails: details } = certificate.publicKey;
  if (type !== 'rsa' || details.modulusLength < MIN_RSA_BITS) {
    throw new Error(`Must have an RSA key of at least ${MIN_RSA_BITS} bits`);
  }
  return certificate.toString().trim();
}

/** What an administrator needs to recognize a certificate. */
export function describeCertificate(pem) {
  const certificate = new X509Certificate(pem);
  return {
    fingerprint256: certificate.fingerprint256,
    subject: certificate.subject,
    validFrom: certificate.validFromDate,
    validTo: certificate.validToDate,
  };
}

/**
 * The certificates that are valid at a moment. Many identity providers sign
 * with self-signed ones, so the certificate itself is what is trusted.
 */
export const findValidCertificates = (pems, now = new Date()) =>
  pems.filter((pem) => {
    const { validFrom, validTo } = describeCertificate(pem);
    return validFrom <= now && now < validTo;
  });
