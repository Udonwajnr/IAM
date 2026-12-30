/** Loads another page in full. Only for fixed addresses and those that the API returned. */
export function leaveTo(url) {
  window.location.assign(url);
}

/**
 * Where to go after signing in. Anything but a path of this site is ignored, so
 * that a link cannot send people elsewhere.
 */
export function toSafePath(value, fallback = '/dashboard') {
  if (typeof value !== 'string' || !/^\/(?![/\\])/.test(value)) return fallback;
  const base = 'https://this.invalid';
  const url = URL.canParse(value, base) ? new URL(value, base) : null;
  return url?.origin === base ? url.pathname + url.search : fallback;
}

/** Saves a file that the API returned. */
export function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  URL.revokeObjectURL(url);
}
