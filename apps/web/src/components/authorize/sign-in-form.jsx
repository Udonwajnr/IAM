import { useRef } from 'react';
import { Button, FIELD, LinkButton, Problem, StepHeading } from './parts';

/** Why single sign-on brought someone back here. */
const SSO_PROBLEMS = {
  FAILED: () => 'Single sign-on did not work. Try again.',
  NO_ACCESS: ({ application, organization }) =>
    `The account you used cannot sign in to ${application.name}. Try another account, or ask an administrator of ${organization.name} for access.`,
  NOT_RECENT: ({ application }) =>
    `${application.name} needs you to sign in again, and your organization’s sign-in service did not ask you to. Sign out there, then try again.`,
};

export function SignInForm({
  application,
  organization,
  loginHint,
  isPasswordAllowed,
  sso,
  headingRef,
  isPending,
  problem,
  onSignIn,
  onSso,
  onCancel,
}) {
  const emailRef = useRef(null);
  const passwordRef = useRef(null);

  const hasSso = sso.isByEmail || sso.providerName !== null;
  const hasEmail = isPasswordAllowed || sso.isByEmail;
  // An address can lead to another provider than the default one.
  const ssoLabel = sso.isByEmail
    ? 'Continue with single sign-on'
    : `Continue with ${sso.providerName}`;

  function startSso() {
    const email = sso.isByEmail ? emailRef.current : null;
    // An empty address is fine when there is a default connection to go to.
    const canBeEmpty = sso.providerName !== null;
    if (email && !(canBeEmpty && email.validity.valueMissing) && !email.reportValidity()) return;
    onSso(email?.value ? { email: email.value } : {});
  }

  function submit(event) {
    event.preventDefault();
    if (isPending) return;
    if (!isPasswordAllowed) {
      startSso();
      return;
    }
    const { email, password } = Object.fromEntries(new FormData(event.currentTarget));
    onSignIn({ email, password });
    // The email stays, so that it can be corrected.
    passwordRef.current.value = '';
  }

  if (!isPasswordAllowed && !hasSso) {
    return (
      <>
        <StepHeading headingRef={headingRef}>Sign-in is not available</StepHeading>
        <p className="text-ink-soft mt-4 text-lg leading-relaxed [overflow-wrap:anywhere]">
          {organization.name} requires single sign-on, and it is not working at the moment. Ask an
          administrator of {organization.name} for help.
        </p>
        <Problem problem={problem} />
        <div className="mt-8">
          <Button isPending={isPending} onClick={onCancel}>
            Return to {application.name}
          </Button>
        </div>
      </>
    );
  }

  const shown =
    problem ??
    (sso.problem ? { message: SSO_PROBLEMS[sso.problem]({ application, organization }) } : null);
  const invalid = problem ? { 'aria-invalid': true, 'aria-describedby': 'problem' } : {};
  return (
    <>
      <StepHeading headingRef={headingRef}>Sign in to {application.name}</StepHeading>
      <p className="text-ink-soft mt-4 text-lg leading-relaxed [overflow-wrap:anywhere]">
        Use your {organization.name} account.
      </p>
      <Problem id="problem" problem={shown} />
      <form onSubmit={submit} className="mt-8">
        {hasEmail && (
          <label className="block font-medium">
            Email
            <input
              ref={emailRef}
              type="email"
              name="email"
              autoComplete="username"
              required={isPasswordAllowed || sso.providerName === null}
              maxLength={254}
              // Suggested by the application. It can be changed.
              defaultValue={loginHint ?? undefined}
              className={FIELD}
              {...invalid}
            />
          </label>
        )}
        {isPasswordAllowed && (
          <label className="mt-5 block font-medium">
            Password
            <input
              ref={passwordRef}
              type="password"
              name="password"
              autoComplete="current-password"
              required
              className={FIELD}
              {...invalid}
            />
          </label>
        )}
        <div className={`${hasEmail ? 'mt-8' : ''} flex flex-wrap items-center gap-x-6 gap-y-4`}>
          <Button type="submit" isPrimary isPending={isPending}>
            {isPasswordAllowed ? (isPending ? 'Signing in' : 'Sign in') : ssoLabel}
          </Button>
          {onCancel && (
            <LinkButton isPending={isPending} onClick={onCancel}>
              Cancel
            </LinkButton>
          )}
        </div>
        {isPasswordAllowed && hasSso && (
          <div className="border-ink-soft/40 mt-8 border-t pt-8">
            <Button isPending={isPending} onClick={startSso}>
              {ssoLabel}
            </Button>
          </div>
        )}
      </form>
    </>
  );
}
