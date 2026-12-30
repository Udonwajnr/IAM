import { ERROR_CODES } from '@identityhub/shared';
import { AppError } from '../../lib/errors.js';

/**
 * One answer for every reason. A person who mistyped and an attacker trying
 * addresses must not be able to tell an unknown or suspended account from a
 * wrong password.
 */
export function invalidCredentialsError() {
  return new AppError({
    statusCode: 401,
    code: ERROR_CODES.INVALID_CREDENTIALS,
    message: 'The email address or password is not correct.',
  });
}

function findRefusal(account, isValid) {
  if (!account) return 'UNKNOWN_ACCOUNT';
  if (!account.passwordHash) return 'NO_PASSWORD';
  if (!isValid) return 'WRONG_PASSWORD';
  if (!account.isActive) return 'ACCOUNT_INACTIVE';
  return null;
}

/**
 * Checks a password for either kind of account. The password is always
 * verified, also when the outcome is already known, so that timing gives
 * nothing away.
 *
 * @param account `{ isActive, passwordHash }`, or null when there is none.
 * @returns `refusal`, for the audit log only, or null when sign-in may proceed.
 */
export async function checkPasswordLogin({ passwordHasher, account, password }) {
  const { isValid, upgradedHash } = await passwordHasher.verify(password, account?.passwordHash);
  return { refusal: findRefusal(account, isValid), upgradedHash };
}
