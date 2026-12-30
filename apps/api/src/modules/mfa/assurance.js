/**
 * What a session has shown, from its record alone. `LOW` is one factor, and
 * `MEDIUM` two. There is no higher level: a code can be phished, so nothing
 * here may be called phishing-resistant.
 */
export const levelOf = ({ mfaVerifiedAt }) => (mfaVerifiedAt ? 'MEDIUM' : 'LOW');

/**
 * The names of the assurance levels for clients (`acr` in OpenID Connect Core,
 * and RFC 9470).
 */
export const ACR = Object.freeze({
  SINGLE_FACTOR: 'urn:identityhub:acr:single-factor',
  MFA: 'urn:identityhub:acr:mfa',
});
export const SUPPORTED_ACR_VALUES = Object.freeze(Object.values(ACR));

/** What a session has shown, or undefined when nothing is known about it. */
export function acrOf({ mfaVerifiedAt, authenticationMethods }) {
  if (mfaVerifiedAt) return ACR.MFA;
  return authenticationMethods.length > 0 ? ACR.SINGLE_FACTOR : undefined;
}

/**
 * Whether a client asks for a second factor. The values are in order of
 * preference, so the first one that is known here decides.
 */
export const asksForMfa = (acrValues) =>
  acrValues.find((value) => SUPPORTED_ACR_VALUES.includes(value)) === ACR.MFA;
