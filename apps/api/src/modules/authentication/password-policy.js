import { z } from 'zod';
import { validationError } from '../../lib/errors.js';

// Long enough for any passphrase, and short enough to be cheap to process.
const MAX_LENGTH = 256;
const MIN_DISTINCT_CHARACTERS = 5;
const NO_CONTROL_CHARACTERS = /^\P{Cc}*$/u;

/**
 * For signing in. Only bounds the size, because an existing password must keep
 * working after the policy changes.
 */
export const currentPasswordInput = z.string().min(1).max(MAX_LENGTH);

/** For choosing a password. Never trimmed or cut: what was typed is what counts. */
export const newPasswordInput = z
  .string()
  .min(1)
  .max(MAX_LENGTH)
  .regex(NO_CONTROL_CHARACTERS, 'Must not contain control characters')
  // Half of a surrogate pair has no UTF-8 form, so different ones would hash alike.
  .refine((password) => password.isWellFormed(), 'Must be valid text');

/**
 * The rules that depend on configuration or on the account. As NIST SP 800-63B
 * advises, there are none about kinds of characters.
 */
export function createPasswordPolicy({ minLength }) {
  function findProblem(password, email) {
    const characters = [...password.normalize('NFC')];
    if (characters.length < minLength) return `Must have at least ${minLength} characters`;
    if (new Set(characters).size < MIN_DISTINCT_CHARACTERS) {
      return 'Must not repeat the same few characters';
    }
    if (password.toLowerCase().includes(email)) return 'Must not contain the email address';
    return null;
  }

  return {
    /** Throws a validation error for the field at `path` when it is too weak. */
    assertAcceptable({ password, email, path = 'password' }) {
      const problem = findProblem(password, email);
      if (problem) throw validationError([{ path, message: problem }]);
    },
  };
}
