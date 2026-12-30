import {
  AUDIT_EVENTS as E,
  END_USER_SESSION_EVENTS,
  USER_SESSION_EVENTS,
} from '../audit/audit-events.js';
import { SEVERITIES } from '../audit/audit-catalog.js';

const { WARNING, CRITICAL } = SEVERITIES;
const MINUTE = 60;

/** What events are counted by. See `SUBJECTS` in alert.repository.js. */
export const COUNT_BY = Object.freeze({
  RESOURCE: 'RESOURCE',
  APPLICATION: 'APPLICATION',
  ADDRESS: 'ADDRESS',
  USER: 'USER',
});

/**
 * When audit events become an alert: at least `threshold` of these events, about
 * the same thing, within `windowSeconds`. Fixed numbers, so that every alert can
 * be explained and checked in the audit log.
 *
 * No rule may count the events of alerts themselves, or an alert could cause the
 * next one. A test makes sure of it.
 */
export const ALERT_RULES = Object.freeze([
  {
    key: 'account-sign-in-failures',
    title: 'Repeated failed sign-ins to one account',
    description: 'Someone may be guessing the password of this account.',
    eventTypes: [E.USER_LOGIN_FAILED, E.END_USER_LOGIN_FAILED],
    countBy: COUNT_BY.RESOURCE,
    threshold: 10,
    windowSeconds: 15 * MINUTE,
    severity: WARNING,
  },
  {
    key: 'address-sign-in-failures',
    title: 'Many failed sign-ins from one address',
    description: 'Someone may be trying one password on many accounts, or stolen passwords.',
    eventTypes: [E.USER_LOGIN_FAILED, E.END_USER_LOGIN_FAILED],
    countBy: COUNT_BY.ADDRESS,
    threshold: 30,
    windowSeconds: 15 * MINUTE,
    severity: WARNING,
  },
  {
    key: 'second-factor-failures',
    title: 'Repeated wrong codes for a second factor',
    description: 'Whoever is trying already has the password of this account.',
    eventTypes: [
      E.USER_MFA_FAILED,
      E.USER_STEP_UP_FAILED,
      E.END_USER_MFA_FAILED,
      E.END_USER_STEP_UP_FAILED,
    ],
    countBy: COUNT_BY.RESOURCE,
    threshold: 5,
    windowSeconds: 15 * MINUTE,
    severity: CRITICAL,
  },
  {
    key: 'refresh-token-reuse',
    title: 'A refresh token was used twice',
    description: 'Two parties had the same token, so it may have been stolen. The session ended.',
    eventTypes: [USER_SESSION_EVENTS.TOKEN_REUSED, END_USER_SESSION_EVENTS.TOKEN_REUSED],
    countBy: COUNT_BY.RESOURCE,
    threshold: 1,
    windowSeconds: 15 * MINUTE,
    severity: CRITICAL,
  },
  {
    key: 'authorization-code-reuse',
    title: 'An authorization code was used twice',
    description: 'A code may have been intercepted. The tokens issued from it were revoked.',
    eventTypes: [E.OAUTH_CODE_REUSED],
    countBy: COUNT_BY.APPLICATION,
    threshold: 1,
    windowSeconds: 15 * MINUTE,
    severity: CRITICAL,
  },
  {
    key: 'denied-changes',
    title: 'Repeated attempts to do something without permission',
    description: 'A member keeps trying changes that their roles or a policy do not allow.',
    eventTypes: [E.AUTHORIZATION_DENIED],
    countBy: COUNT_BY.USER,
    threshold: 5,
    windowSeconds: 15 * MINUTE,
    severity: WARNING,
  },
  {
    key: 'invalid-oauth-requests',
    title: 'Many invalid OAuth requests for one application',
    description: 'The application may be misconfigured, or someone is probing it.',
    eventTypes: [
      E.OAUTH_AUTHORIZATION_REJECTED,
      E.OAUTH_TOKEN_REJECTED,
      E.OAUTH_CLIENT_AUTHENTICATION_FAILED,
      E.OIDC_USERINFO_REJECTED,
    ],
    countBy: COUNT_BY.APPLICATION,
    threshold: 20,
    windowSeconds: 15 * MINUTE,
    severity: WARNING,
  },
  {
    key: 'sso-failures',
    title: 'Repeated failed sign-ins through one identity provider',
    description: 'The connection may be broken, or someone is sending forged responses.',
    eventTypes: [E.SSO_LOGIN_FAILED],
    countBy: COUNT_BY.RESOURCE,
    threshold: 10,
    windowSeconds: 15 * MINUTE,
    severity: WARNING,
  },
]);

export const findRule = (key) => ALERT_RULES.find((rule) => rule.key === key);
