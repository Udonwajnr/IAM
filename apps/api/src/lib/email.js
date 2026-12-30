/** The one definition of a normalized email. Uniqueness depends on it. */
export function normalizeEmail(email) {
  return email.trim().toLowerCase();
}
