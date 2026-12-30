import { createHash } from 'node:crypto';
import { getClientNetwork } from '../../lib/client-network.js';

const FIFTEEN_MINUTES = 15 * 60;
const ONE_HOUR = 60 * 60;

// Email addresses are personal data, so Redis only holds a digest.
const digest = (...parts) => createHash('sha256').update(parts.join('\n')).digest('hex');

/**
 * Limits for endpoints that take a password. Every attempt counts, before the
 * password is checked, whether or not the account exists.
 *
 * - By source: stops one client trying many accounts.
 * - By source and account: stops one client guessing one password. It is the
 *   lowest, and does not affect the real owner, who connects from elsewhere.
 * - By account: stops many clients guessing one password. An attacker can use
 *   it to block an account for up to an hour, so it is set far above normal use.
 *
 * @param accountOf Names the account being tried, such as by email.
 */
export function getLoginLimits({ name, accountOf, perSource }) {
  const refuseOnFailure = true;
  return [
    {
      name: `${name}:source`,
      limit: perSource,
      windowSeconds: FIFTEEN_MINUTES,
      keyOf: (req) => digest(getClientNetwork(req.ip)),
      refuseOnFailure,
    },
    {
      name: `${name}:source-account`,
      limit: 10,
      windowSeconds: FIFTEEN_MINUTES,
      keyOf: (req) => digest(getClientNetwork(req.ip), accountOf(req)),
      refuseOnFailure,
    },
    {
      name: `${name}:account`,
      limit: 100,
      windowSeconds: ONE_HOUR,
      keyOf: (req) => digest(accountOf(req)),
      refuseOnFailure,
    },
  ];
}

/** Limits how fast one client can create accounts, or probe which emails exist. */
export function getRegistrationLimits({ name }) {
  return [
    {
      name: `${name}:source`,
      limit: 30,
      windowSeconds: ONE_HOUR,
      keyOf: (req) => digest(getClientNetwork(req.ip)),
      refuseOnFailure: true,
    },
  ];
}

/**
 * Limits the load that refreshing can cause. A refresh token has 256 random
 * bits, so there is nothing to guess, and requests pass when Redis is down.
 */
export function getRefreshLimits({ name, perSource }) {
  return [
    {
      name: `${name}:source`,
      limit: perSource,
      windowSeconds: FIFTEEN_MINUTES,
      keyOf: (req) => digest(getClientNetwork(req.ip)),
    },
  ];
}
