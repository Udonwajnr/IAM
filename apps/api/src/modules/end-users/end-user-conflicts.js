import { ERROR_CODES } from '@identityhub/shared';
import { isUniqueViolation } from '../../infrastructure/database-errors.js';
import { conflictError } from '../../lib/errors.js';

/** Runs a write, and explains a conflict with another end user. */
export async function translateEndUserConflicts(write) {
  try {
    return await write();
  } catch (err) {
    if (isUniqueViolation(err, 'end_users_normalized_email_idx')) {
      throw conflictError(
        ERROR_CODES.EMAIL_TAKEN,
        'Another end user of this organization has this email address.',
        err,
      );
    }
    if (isUniqueViolation(err, 'end_users_username_idx')) {
      throw conflictError(
        ERROR_CODES.USERNAME_TAKEN,
        'Another end user of this organization has this username.',
        err,
      );
    }
    throw err;
  }
}
