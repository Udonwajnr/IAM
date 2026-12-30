import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';
import { pageOf, timestamp } from '../../lib/schemas.js';
import { levelOf } from '../mfa/assurance.js';
import { describeDevice } from './device.js';

const SESSION_STATUSES = ['ACTIVE', 'EXPIRED', 'REVOKED'];

export const sessionParams = z.strictObject({ sessionId: z.uuid() });

export const listSessionsQuery = z.strictObject({
  ...paginationQuery,
  status: z.enum(SESSION_STATUSES).optional(),
});

/** The IP address is recorded for investigations, and left out here. */
export const sessionResponse = z.strictObject({
  id: z.uuid(),
  isCurrent: z.boolean(),
  type: z
    .enum(['DIRECT', 'BROWSER', 'OAUTH'])
    .optional()
    .describe(
      'Only for end users. `DIRECT` is a sign-in through the application, `BROWSER` one at IdentityHub, and `OAUTH` the access that a client received.',
    ),
  status: z.enum(SESSION_STATUSES),
  device: z
    .strictObject({
      browser: z.string().nullable(),
      operatingSystem: z.string().nullable(),
      type: z.string().nullable(),
    })
    .describe('What the client said it was when signing in. It proves nothing.'),
  level: z
    .enum(['LOW', 'MEDIUM'])
    .describe(
      '`MEDIUM` after two factors, and `LOW` otherwise. What was used, not what is set up.',
    ),
  mfaVerifiedAt: timestamp.nullable().describe('When a second factor was last used in it.'),
  createdAt: timestamp,
  lastActivityAt: timestamp.describe('Accurate to about 5 minutes.'),
  lastRefreshedAt: timestamp.nullable(),
  idleExpiresAt: timestamp.describe('When the session ends unless it is refreshed.'),
  expiresAt: timestamp.describe('When the session ends in any case.'),
  revokedAt: timestamp.nullable(),
});

export const sessionPageResponse = pageOf(sessionResponse);
export const revokedSessionsResponse = z.strictObject({ revokedSessions: z.number().int() });

function getStatus({ revokedAt, expiresAt, idleExpiresAt }) {
  if (revokedAt) return 'REVOKED';
  const now = Date.now();
  return expiresAt <= now || idleExpiresAt <= now ? 'EXPIRED' : 'ACTIVE';
}

export const toSessionResponse = (currentSessionId) => (session) => ({
  id: session.id,
  isCurrent: session.id === currentSessionId,
  type: session.type,
  status: getStatus(session),
  device: describeDevice(session.userAgent),
  level: levelOf(session),
  mfaVerifiedAt: session.mfaVerifiedAt,
  createdAt: session.createdAt,
  lastActivityAt: session.lastActivityAt,
  lastRefreshedAt: session.lastRefreshedAt,
  idleExpiresAt: session.idleExpiresAt,
  expiresAt: session.expiresAt,
  revokedAt: session.revokedAt,
});
