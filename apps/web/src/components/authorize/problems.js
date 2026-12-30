import { ERROR_CODES } from '@identityhub/shared';

const MESSAGES = {
  [ERROR_CODES.INVALID_CREDENTIALS]: 'Email or password is incorrect.',
  [ERROR_CODES.VALIDATION_FAILED]: 'Enter a valid email address and your password.',
  [ERROR_CODES.INVALID_MFA_CHALLENGE]: 'That took too long. Sign in again.',
  [ERROR_CODES.MFA_ENROLLMENT_NOT_STARTED]: 'This setup has expired. Start it again.',
  [ERROR_CODES.RATE_LIMITED]: 'Too many attempts. Wait a few minutes, then try again.',
  [ERROR_CODES.ACCOUNT_CHANGED]:
    'Your account or the requested access changed in the meantime. Check it before you continue.',
  [ERROR_CODES.SSO_REQUIRED]:
    'Your organization no longer accepts passwords here. Continue with single sign-on.',
  [ERROR_CODES.SSO_NOT_AVAILABLE]:
    'Single sign-on is not set up for this email address. Check the address, then try again.',
  [ERROR_CODES.SSO_PROVIDER_UNREACHABLE]:
    'Your organization’s sign-in service does not respond. Wait a moment, then try again.',
};
const UNEXPECTED = 'That did not work. Check your connection and try again.';

const WRONG_TOTP_CODE =
  'That code is not correct. Codes change every 30 seconds and work once, so use the one shown now.';
const WRONG_RECOVERY_CODE =
  'That recovery code is not correct, or was used before. Check it, or try another one.';

/** @param body What was sent, because a wrong code can be of two kinds. */
export function describeProblem({ code, requestId }, body) {
  const isWrongCode =
    code === ERROR_CODES.INVALID_MFA_CODE ||
    (code === ERROR_CODES.VALIDATION_FAILED &&
      (body?.totpCode ?? body?.recoveryCode) !== undefined);
  if (isWrongCode) {
    return { message: body?.recoveryCode === undefined ? WRONG_TOTP_CODE : WRONG_RECOVERY_CODE };
  }
  const message = MESSAGES[code];
  return message ? { message } : { message: UNEXPECTED, requestId };
}
