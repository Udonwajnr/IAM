import { useRef, useState } from 'react';
import { CodeField, readTotpCode } from './code-field';
import { Button, FIELD, LinkButton, Problem, StepHeading } from './parts';

/** The second factor of someone who has one. */
export function MfaForm({
  application,
  organization,
  headingRef,
  isPending,
  problem,
  onSubmit,
  onSwitch,
  onCancel,
}) {
  const [isRecovery, setIsRecovery] = useState(false);
  const inputRef = useRef(null);

  function submit(event) {
    event.preventDefault();
    if (isPending) return;
    const { current: input } = inputRef;
    onSubmit(isRecovery ? { recoveryCode: input.value } : { totpCode: readTotpCode(input) });
    input.value = '';
    input.focus();
  }

  return (
    <>
      <StepHeading headingRef={headingRef}>Confirm that it is you</StepHeading>
      <p className="text-ink-soft mt-4 text-lg leading-relaxed [overflow-wrap:anywhere]">
        {isRecovery
          ? 'Enter one of the recovery codes you saved when you set up your authenticator app. Each works once.'
          : `Open your authenticator app and enter the code for ${organization.name}.`}
      </p>
      <Problem id="problem" problem={problem} />
      <form onSubmit={submit} className="mt-8">
        {isRecovery ? (
          <label className="block font-medium">
            Recovery code
            <input
              ref={inputRef}
              name="recoveryCode"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={50}
              className={FIELD}
              aria-invalid={Boolean(problem) || undefined}
              aria-describedby={problem ? 'problem' : undefined}
            />
          </label>
        ) : (
          <CodeField inputRef={inputRef} isInvalid={Boolean(problem)} />
        )}
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
          <Button type="submit" isPrimary isPending={isPending}>
            {isPending ? 'Checking' : 'Continue'}
          </Button>
          <LinkButton isPending={isPending} onClick={onCancel}>
            Cancel
          </LinkButton>
        </div>
      </form>
      <p className="mt-8">
        <LinkButton
          isPending={isPending}
          onClick={() => {
            setIsRecovery(!isRecovery);
            onSwitch();
          }}
        >
          {isRecovery ? 'Use the authenticator app' : 'Use a recovery code'}
        </LinkButton>
      </p>
      {isRecovery && (
        <p className="text-ink-soft mt-4 leading-relaxed [overflow-wrap:anywhere]">
          No codes left? Ask an administrator of {organization.name} to reset your second factor.
          Then sign in to {application.name} again.
        </p>
      )}
    </>
  );
}
