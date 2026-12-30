import Bowser from 'bowser';

/**
 * A description of the browser and system for people to recognize. It comes from
 * the User-Agent header, which anyone can set to anything, so it identifies
 * nothing and must never influence a decision.
 */
export function describeDevice(userAgent) {
  if (!userAgent) return { browser: null, operatingSystem: null, type: null };
  const { browser, os, platform } = Bowser.parse(userAgent);
  return {
    browser: browser.name || null,
    operatingSystem: os.name || null,
    type: platform.type || null,
  };
}
