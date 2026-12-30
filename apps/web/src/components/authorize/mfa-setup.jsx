import { useRef } from 'react';
import { CodeField, readTotpCode } from './code-field';
import { Button, LinkButton, Problem, StepHeading } from './parts';

const inGroups = (secret) => secret.replace(/.{4}(?=.)/g, '$& ');

/** For someone who must have a second factor, and has none yet. */
export function MfaSetup({
  organization,
  setup,
  headingRef,
  isPending,
  problem,
  onStart,
  onSubmit,
  onCancel,
}) {
  const inputRef = useRef(null);

  function submit(event) {
    event.preventDefault();
    if (isPending) return;
    onSubmit({ totpCode: readTotpCode(inputRef.current) });
    inputRef.current.value = '';
    inputRef.current.focus();
  }

  return (
    <>
      <StepHeading headingRef={headingRef}>Set up an authenticator app</StepHeading>
      <p className="text-ink-soft mt-4 text-lg leading-relaxed [overflow-wrap:anywhere]">
        To sign in here you also need a code from an app on your phone, such as Google
        Authenticator, Microsoft Authenticator or 1Password.
      </p>
      <Problem id="problem" problem={problem} />
      {setup ? (
        <form onSubmit={submit} className="mt-8">
          <h2 className="font-semibold">Scan this with the app</h2>
          {/* eslint-disable-next-line @next/next/no-img-element -- Made for this person, and kept out of every cache. */}
          <img
            src={`data:image/svg+xml,${encodeURIComponent(setup.qrCodeSvg)}`}
            alt="QR code for your authenticator app"
            width={208}
            height={208}
            className="mt-3 bg-white p-2"
          />
          <p className="text-ink-soft mt-3 leading-relaxed">
            On this phone?{' '}
            <a
              href={setup.otpauthUri}
              className="text-ink font-medium underline underline-offset-4"
            >
              Open the app
            </a>
            . Or type this key into it:
          </p>
          <p className="mt-1 text-lg [overflow-wrap:anywhere] select-all">
            {inGroups(setup.secret)}
          </p>
          <h2 className="mt-8 mb-3 font-semibold">Enter the code it shows</h2>
          <CodeField inputRef={inputRef} isInvalid={Boolean(problem)} />
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
            <Button type="submit" isPrimary isPending={isPending}>
              {isPending ? 'Checking' : 'Continue'}
            </Button>
            <LinkButton isPending={isPending} onClick={onStart}>
              Start again
            </LinkButton>
            <LinkButton isPending={isPending} onClick={onCancel}>
              Cancel
            </LinkButton>
          </div>
        </form>
      ) : (
        <>
          <p className="text-ink-soft mt-4 leading-relaxed [overflow-wrap:anywhere]">
            You do this once. After that, {organization.name} asks only for a code.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
            <Button isPrimary isPending={isPending} onClick={onStart}>
              Show the QR code
            </Button>
            <LinkButton isPending={isPending} onClick={onCancel}>
              Cancel
            </LinkButton>
          </div>
        </>
      )}
    </>
  );
}
