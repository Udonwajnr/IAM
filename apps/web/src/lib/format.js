const UNITS = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
];
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const exact = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'medium',
});
const zone = new Intl.DateTimeFormat('en-GB', { timeZoneName: 'short' });
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const number = new Intl.NumberFormat('en');

/** "3 minutes ago", or "in 2 days". */
export function formatRelative(value, now = Date.now()) {
  const seconds = Math.round((new Date(value).getTime() - now) / 1000);
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return relative.format(Math.trunc(seconds / size), unit);
  }
  return seconds > 0 ? 'in a moment' : 'just now';
}

export const formatExact = (value) => exact.format(new Date(value));

export function formatWithZone(value) {
  const date = new Date(value);
  const name = zone.formatToParts(date).find(({ type }) => type === 'timeZoneName').value;
  return `${exact.format(date)} ${name}`;
}

/** A day such as "2026-12-30", which has no time zone. */
export const formatDay = (value) => day.format(new Date(`${value}T00:00:00Z`));

export const formatNumber = (value) => number.format(value);

export function formatDuration(seconds) {
  const [unit, size] = UNITS.slice(3).find(([, length]) => seconds % length === 0) ?? ['second', 1];
  const count = seconds / size;
  return `${formatNumber(count)} ${unit}${count === 1 ? '' : 's'}`;
}

/** "SOME_VALUE" or "some.value_name" as words. */
export function toWords(value) {
  const words = value.replace(/[._-]+/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What an action did, from its name: "end_user.login_failed" is "End user login failed". */
export const describeAction = (action) =>
  toWords(action)
    .replace(/\b(oauth|oidc|sso|mfa|uri|id|pkce)\b/gi, (word) =>
      word.toLowerCase() === 'oauth' ? 'OAuth' : word.toUpperCase(),
    )
    .replace(/^(\w)/, (letter) => letter.toUpperCase());

export function describeDevice({ browser, operatingSystem }) {
  if (browser && operatingSystem) return `${browser} on ${operatingSystem}`;
  return browser ?? operatingSystem ?? 'Unknown device';
}

export const nameOf = (person) => person.name || person.email;

/** How an account signs in, from the provider of an identity. */
export function describeProvider(provider) {
  if (provider === 'local') return 'Password';
  return provider.startsWith('sso') ? 'Single sign-on' : toWords(provider);
}
