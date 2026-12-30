import { hashRecoveryCode } from './recovery-codes.js';
import { verifyTotp } from './totp.js';

/** Typing errors are free up to here. After that, each one costs more time. */
const FREE_ATTEMPTS = 5;
const FIRST_DELAY_MS = 30 * 1000;
const LONGEST_DELAY_MS = 15 * 60 * 1000;

/** When the next attempt is accepted after so many failures in a row, or null. */
export function getLockedUntil(failedAttempts, now) {
  if (failedAttempts < FREE_ATTEMPTS) return null;
  const delay = FIRST_DELAY_MS * 2 ** (failedAttempts - FREE_ATTEMPTS);
  return new Date(now.getTime() + Math.min(delay, LONGEST_DELAY_MS));
}

/**
 * Checks a second factor. All failures count together, whichever kind of code
 * it was, so that nobody gets more attempts by switching.
 *
 * Call in a transaction that has locked the account, and let it commit when the
 * answer is a problem: the count is part of what it wrote.
 */
export function createFactorVerification({ domain, secretBox }) {
  return {
    /**
     * @param code `{ totpCode }` or `{ recoveryCode }`
     * @returns `{ method }` when it was right, and `{ problem, lockedUntil }`
     *   otherwise. The problem is for the audit log only.
     */
    async verify(tx, { owner, code, now = new Date() }) {
      const mfa = domain.repository(tx);
      const factor = await mfa.lockByStatus(owner, 'ACTIVE');
      if (!factor) return { problem: 'NO_FACTOR' };
      if (factor.lockedUntil > now) return { problem: 'LOCKED', lockedUntil: factor.lockedUntil };

      const { id } = factor;
      if (code.recoveryCode !== undefined) {
        const codeHash = hashRecoveryCode(code.recoveryCode);
        if (await mfa.useRecoveryCode({ owner, codeHash, now })) {
          await mfa.recordSuccess({ id, now });
          return { method: 'RECOVERY_CODE' };
        }
      } else {
        const secret = secretBox.decrypt(factor.secretEncrypted, domain.secretContextOf(factor));
        const { lastUsedStep } = factor;
        const step = verifyTotp({
          secret,
          code: code.totpCode,
          lastUsedStep,
          now: now.getTime(),
        });
        if (step !== null) {
          await mfa.recordSuccess({ id, step, now });
          return { method: 'TOTP' };
        }
      }

      const failedAttempts = factor.failedAttempts + 1;
      const lockedUntil = getLockedUntil(failedAttempts, now);
      await mfa.recordFailure({ id, failedAttempts, lockedUntil });
      return { problem: 'WRONG_CODE', lockedUntil };
    },
  };
}
