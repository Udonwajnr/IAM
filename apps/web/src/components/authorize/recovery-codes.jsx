import { useState } from 'react';
import { Button, LinkButton, Problem, StepHeading } from './parts';

/** Shown once. Nothing here keeps the codes or puts them in an address. */
export function RecoveryCodes({ recoveryCodes, headingRef, isPending, problem, onContinue }) {
  const [isSaved, setIsSaved] = useState(false);
  const [copied, setCopied] = useState('');

  async function copy() {
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCopied('Copied. Keep them somewhere safe.');
    } catch {
      setCopied('Copying did not work. Select the codes and copy them yourself.');
    }
  }

  return (
    <>
      <StepHeading headingRef={headingRef}>Save your recovery codes</StepHeading>
      <p className="text-ink-soft mt-4 text-lg leading-relaxed">
        If you lose your phone, one of these lets you sign in instead. Each works once. They cannot
        be shown again.
      </p>
      <Problem problem={problem} />
      <ul className="border-ink-soft mt-6 grid gap-x-8 gap-y-2 rounded-sm border bg-white p-4 tabular-nums select-text sm:grid-cols-2">
        {recoveryCodes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <LinkButton onClick={copy}>Copy the codes</LinkButton>
        <span role="status" className="text-ink-soft">
          {copied}
        </span>
      </p>
      <form
        className="mt-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (!isPending) onContinue();
        }}
      >
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            required
            checked={isSaved}
            onChange={(event) => setIsSaved(event.target.checked)}
            className="accent-ink mt-0.5 size-6 shrink-0"
          />
          I have saved my recovery codes
        </label>
        <div className="mt-6">
          <Button type="submit" isPrimary isPending={isPending}>
            Continue
          </Button>
        </div>
      </form>
    </>
  );
}
