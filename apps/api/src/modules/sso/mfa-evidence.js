/**
 * Whether an identity provider has shown a second factor. Only what the
 * connection lists counts. Providers mean different things by the same value,
 * and many say nothing, so a single sign-on alone never does.
 *
 * @param external The verified answer of the provider.
 */
export function hasTrustedMfa({ trustedMfaMethods, trustedMfaContexts }, external) {
  const { authenticationMethods, contextClass } = external;
  return (
    authenticationMethods.some((method) => trustedMfaMethods.includes(method)) ||
    (contextClass !== null && trustedMfaContexts.includes(contextClass))
  );
}

/** Applications read "mfa" as a promise of ours, so it needs that trust. */
export const describeMethods = (methods, isTrusted) =>
  isTrusted ? [...new Set([...methods, 'mfa'])] : methods.filter((method) => method !== 'mfa');
