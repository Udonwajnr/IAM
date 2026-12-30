import { TOTP } from 'otpauth';

/** What an authenticator app shows, some steps of 30 seconds from now. */
const codeAt = (secret, steps) =>
  new TOTP({ secret }).generate({ timestamp: Date.now() + steps * 30_000 });

// A code of the step before is refused when the next step begins on the way.
// These two stay valid for at least another 30 seconds, and one can follow the
// other, although no code works twice.

/** The first code, for setting an authenticator up. */
export const setupCodeFor = (secret) => codeAt(secret, 0);
/** One that is still unused after the setup. */
export const codeFor = (secret) => codeAt(secret, 1);

/** A code that is not right now, or close to now. */
export function wrongCodeFor(secret) {
  const near = [-2, -1, 0, 1, 2].map((steps) => codeAt(secret, steps));
  return ['000000', '111111', '222222', '333333', '444444', '555555'].find(
    (code) => !near.includes(code),
  );
}
