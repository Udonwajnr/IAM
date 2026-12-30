/** The registered values of RFC 8176. */
const REGISTERED = new Set(
  'face fpt geo hwk iris kba mca mfa otp pin pop pwd rba retina sc sms swk tel user vbm wia'.split(
    ' ',
  ),
);

/** What a provider said about how someone signed in, without what nobody defined. */
export const readOidcMethods = (amr) =>
  Array.isArray(amr) ? [...new Set(amr.filter((method) => REGISTERED.has(method)))] : [];

// Only classes that state a method. `Unspecified`, for example, says nothing.
const SAML_METHODS = new Map([
  ['urn:oasis:names:tc:SAML:2.0:ac:classes:Password', ['pwd']],
  ['urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport', ['pwd']],
  ['https://refeds.org/profile/mfa', ['mfa']],
]);

export const readSamlMethods = (contextClass) => SAML_METHODS.get(contextClass) ?? [];
