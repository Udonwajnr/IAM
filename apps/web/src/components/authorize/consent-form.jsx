import { Button, LinkButton, Problem, StepHeading } from './parts';

/** The part of an address that tells someone where they are going. */
function describeDestination(redirectUri) {
  const { protocol, host } = new URL(redirectUri);
  return protocol === 'https:' ? host : `${protocol}//${host}`.replace(/\/\/$/, '');
}

export function ConsentForm({
  application,
  organization,
  account,
  scopes,
  redirectUri,
  headingRef,
  isPending,
  problem,
  onApprove,
  onCancel,
  onSwitchAccount,
}) {
  return (
    <>
      <StepHeading headingRef={headingRef}>
        Allow {application.name} to use your account?
      </StepHeading>
      <p className="mt-4 text-lg leading-relaxed [overflow-wrap:anywhere]">
        <span className="text-ink-soft">Signed in to {organization.name} as </span>
        {account.name ? `${account.name} (${account.email})` : account.email}
      </p>
      <p className="mt-1">
        <LinkButton isPending={isPending} onClick={onSwitchAccount}>
          Use another account
        </LinkButton>
      </p>
      <Problem problem={problem} />

      <h2 id="access" className="mt-10 font-semibold">
        {application.name} will be able to:
      </h2>
      <ul aria-labelledby="access" className="border-ink-soft/40 mt-3 border-t">
        {scopes.map(({ key, description }) => (
          <li key={key} className="border-ink-soft/40 border-b py-3 [overflow-wrap:anywhere]">
            {description}
            <span className="text-ink-soft block text-sm">{key}</span>
          </li>
        ))}
      </ul>
      <p className="text-ink-soft mt-4 leading-relaxed [overflow-wrap:anywhere]">
        After this you return to {describeDestination(redirectUri)}.
      </p>

      <div className="mt-8 flex flex-wrap gap-4">
        <Button isPrimary isPending={isPending} onClick={onApprove}>
          Allow
        </Button>
        <Button isPending={isPending} onClick={onCancel}>
          Don’t allow
        </Button>
      </div>
    </>
  );
}
