import { randomUUID } from 'node:crypto';
import { renderSVG } from 'uqr';
import { generateRecoveryCodes, hashRecoveryCode } from './recovery-codes.js';
import { generateTotpSecret, toProvisioningUri, verifyTotp } from './totp.js';

/** How long a secret that was shown can still be confirmed. */
const PENDING_LIFETIME_MS = 15 * 60 * 1000;
/** Wrong codes before the person has to start again with a new secret. */
const MAX_ATTEMPTS = 10;

/**
 * Setting up an authenticator app. It counts only once a code from it was
 * accepted, so a secret that was never scanned cannot lock anyone out.
 *
 * Every function needs a transaction that has locked the account.
 */
export function createEnrollment({ domain, secretBox, recoveryCodeCount }) {
  async function replaceRecoveryCodes(tx, owner) {
    const codes = generateRecoveryCodes(recoveryCodeCount);
    await domain.repository(tx).replaceRecoveryCodes(owner, codes.map(hashRecoveryCode));
    return codes;
  }

  return {
    replaceRecoveryCodes,

    /**
     * Returns the secret, which is not shown again. A factor that is in use
     * stays in use until the new one is confirmed.
     */
    async start(tx, { owner, issuer, accountName }) {
      const id = randomUUID();
      const secret = generateTotpSecret();
      const secretEncrypted = secretBox.encrypt(secret, domain.secretContextOf({ ...owner, id }));
      const factor = await domain.repository(tx).createPending({ owner, id, secretEncrypted });
      const otpauthUri = toProvisioningUri({ secret, issuer, accountName });
      return { factor, secret, otpauthUri, qrCodeSvg: renderSVG(otpauthUri) };
    },

    /**
     * Returns `{ factor, recoveryCodes, isReplacement }`, or `{ problem }`. Let
     * the transaction commit then too, because it counts the attempt.
     */
    async confirm(tx, { owner, totpCode, now = new Date() }) {
      const mfa = domain.repository(tx);
      const pending = await mfa.lockByStatus(owner, 'PENDING');
      if (!pending) return { problem: 'NOT_STARTED' };
      const { id, failedAttempts } = pending;
      const isExpired = pending.createdAt.getTime() + PENDING_LIFETIME_MS <= now.getTime();
      if (isExpired || failedAttempts >= MAX_ATTEMPTS) return { problem: 'EXPIRED' };

      const secret = secretBox.decrypt(pending.secretEncrypted, domain.secretContextOf(pending));
      const step = verifyTotp({ secret, code: totpCode, now: now.getTime() });
      if (step === null) {
        await mfa.recordFailure({ id, failedAttempts: failedAttempts + 1, lockedUntil: null });
        return { problem: 'WRONG_CODE' };
      }
      const isReplacement = await mfa.disableActive(owner, now);
      const factor = await mfa.activate({ id, step, now });
      return { factor, recoveryCodes: await replaceRecoveryCodes(tx, owner), isReplacement };
    },
  };
}
