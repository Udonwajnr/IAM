import { FIELD } from './parts';

/** For the 6 digits of an authenticator app. */
export function CodeField({ inputRef, isInvalid }) {
  return (
    <label className="block font-medium">
      6-digit code
      <input
        ref={inputRef}
        name="totpCode"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
        // Some apps show and copy the digits in two groups.
        pattern="\s*[0-9]{3}\s?[0-9]{3}\s*"
        title="6 digits"
        className={`${FIELD} max-w-48 text-xl tracking-widest tabular-nums`}
        aria-invalid={isInvalid || undefined}
        aria-describedby={isInvalid ? 'problem' : undefined}
      />
    </label>
  );
}

export const readTotpCode = (input) => input.value.replace(/\s/g, '');
