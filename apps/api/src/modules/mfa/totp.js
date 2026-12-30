import { Secret, TOTP } from 'otpauth';

/**
 * What every authenticator app supports (RFC 6238). Some ignore other values in
 * the address and then show codes that never work.
 */
const SETTINGS = { algorithm: 'SHA1', digits: 6, period: 30 };
/** One step before and after, for clocks that differ and codes typed late. */
const DRIFT_STEPS = 1;
/** 160 bits, as RFC 4226 section 4 recommends. */
const SECRET_BYTES = 20;

export const TOTP_CODE_PATTERN = /^\d{6}$/;

/** A new secret in base32, which is also what people type by hand. */
export const generateTotpSecret = () => new Secret({ size: SECRET_BYTES }).base32;

/** The address behind the QR code. It contains the secret. */
export const toProvisioningUri = ({ secret, issuer, accountName }) =>
  new TOTP({ ...SETTINGS, secret, issuer, label: accountName }).toString();

/**
 * Returns the time step of a correct code, or null. A code works only for a
 * step after `lastUsedStep`, so that one that was seen cannot be used again
 * (RFC 6238 section 5.2). The caller stores the step in the same transaction.
 */
export function verifyTotp({ secret, code, lastUsedStep = null, now = Date.now() }) {
  if (!TOTP_CODE_PATTERN.test(code)) return null;
  const totp = new TOTP({ ...SETTINGS, secret });
  const drift = totp.validate({ token: code, timestamp: now, window: DRIFT_STEPS });
  if (drift === null) return null;
  const step = BigInt(totp.counter({ timestamp: now }) + drift);
  return lastUsedStep !== null && step <= lastUsedStep ? null : step;
}
