const CLOCK_SKEW_MS = 60 * 1000;

/** When a provider says that someone signed in, or null when it does not say. */
export function toAuthenticationTime(milliseconds, now) {
  if (!Number.isFinite(milliseconds) || milliseconds > now + CLOCK_SKEW_MS) return null;
  return new Date(Math.min(milliseconds, now));
}

/**
 * Whether a sign-in meets what the client asked for with `prompt=login` or
 * `max_age`. A provider that does not say when it was has not shown that.
 */
export const isRecentEnough = (authenticatedAt, signedInAfter) =>
  signedInAfter === null ||
  (authenticatedAt !== null && authenticatedAt.getTime() >= signedInAfter - CLOCK_SKEW_MS);
