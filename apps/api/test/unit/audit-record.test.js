import {
  ACTOR_TYPES,
  AUDIT_CATALOG,
  CATEGORIES,
  OUTCOMES,
  SEVERITIES,
} from '../../src/modules/audit/audit-catalog.js';
import {
  AUDIT_EVENTS,
  END_USER_SESSION_EVENTS,
  USER_SESSION_EVENTS,
} from '../../src/modules/audit/audit-events.js';
import { createExport } from '../../src/modules/audit/audit-export.js';
import { toAuditRecord } from '../../src/modules/audit/audit-record.js';
import { ALERT_RULES } from '../../src/modules/monitoring/alert-rules.js';

const USER_ID = '0197a000-0000-7000-8000-000000000001';
const END_USER_ID = '0197a000-0000-7000-8000-000000000002';
const APPLICATION_ID = '0197a000-0000-7000-8000-000000000003';
const request = { id: 'request-1', ipAddress: '203.0.113.7', userAgent: 'Test' };

const ALL_EVENTS = [AUDIT_EVENTS, USER_SESSION_EVENTS, END_USER_SESSION_EVENTS].flatMap(
  Object.values,
);

describe('the catalog', () => {
  it('classifies every event, and nothing else', () => {
    expect(Object.keys(AUDIT_CATALOG).sort()).toEqual([...ALL_EVENTS].sort());
    for (const { category, outcome, severity, actor } of Object.values(AUDIT_CATALOG)) {
      expect(CATEGORIES).toContain(category);
      expect(Object.values(OUTCOMES)).toContain(outcome);
      expect(Object.values(SEVERITIES)).toContain(severity);
      expect(Object.values(ACTOR_TYPES)).toContain(actor);
    }
  });

  it('refuses an event that it does not know', () => {
    expect(() => toAuditRecord({ auth: { request }, eventType: 'made.up' })).toThrow(TypeError);
    expect(() => toAuditRecord({ auth: { request }, eventType: 'constructor' })).toThrow(TypeError);
  });
});

describe('the actor', () => {
  const actorOf = (event) => {
    const { actorType, actorId, actorUserId } = toAuditRecord(event);
    return { actorType, actorId, actorUserId };
  };

  it.each([
    [
      'an administrative user',
      { auth: { userId: USER_ID, request }, eventType: AUDIT_EVENTS.END_USER_SUSPENDED },
      { actorType: 'USER', actorId: USER_ID, actorUserId: USER_ID },
    ],
    [
      'an end user who signed in',
      {
        auth: { request },
        eventType: AUDIT_EVENTS.END_USER_LOGIN_SUCCEEDED,
        resourceType: 'end_user',
        resourceId: END_USER_ID,
      },
      { actorType: 'END_USER', actorId: END_USER_ID },
    ],
    [
      'a client',
      {
        auth: { request },
        eventType: AUDIT_EVENTS.OAUTH_TOKEN_ISSUED,
        resourceType: 'application',
        resourceId: APPLICATION_ID,
        metadata: { endUserId: END_USER_ID },
      },
      { actorType: 'API_CLIENT', actorId: APPLICATION_ID },
    ],
    [
      // Naming the account as the actor would accuse its owner.
      'nobody, when a password was wrong',
      {
        auth: { request },
        eventType: AUDIT_EVENTS.END_USER_LOGIN_FAILED,
        resourceType: 'end_user',
        resourceId: END_USER_ID,
      },
      { actorType: 'ANONYMOUS' },
    ],
    [
      'nobody, when an end user should have acted but is not named',
      { auth: { request }, eventType: AUDIT_EVENTS.OAUTH_CONSENT_DENIED },
      { actorType: 'ANONYMOUS' },
    ],
    [
      'the system, without a request',
      { auth: { request: {} }, eventType: AUDIT_EVENTS.USER_SUSPENDED, resourceId: USER_ID },
      { actorType: 'SYSTEM' },
    ],
  ])('is %s', (_case, event, expected) => {
    expect(actorOf(event)).toEqual({ actorId: undefined, actorUserId: undefined, ...expected });
  });
});

it('finds the application, session and request in what is reported', () => {
  expect(
    toAuditRecord({
      auth: { userId: USER_ID, sessionId: END_USER_ID, request },
      eventType: AUDIT_EVENTS.APPLICATION_UPDATED,
      resourceType: 'application',
      resourceId: APPLICATION_ID,
    }),
  ).toMatchObject({
    applicationId: APPLICATION_ID,
    sessionId: END_USER_ID,
    requestId: 'request-1',
    category: 'APPLICATION',
    outcome: 'SUCCESS',
    severity: 'INFO',
  });
});

describe('redaction', () => {
  const redact = (metadata) =>
    toAuditRecord({ auth: { request }, eventType: AUDIT_EVENTS.USER_LOGIN_FAILED, metadata })
      .metadata;

  it.each([
    'password',
    'newPassword',
    'accessToken',
    'refreshToken',
    'refresh_token',
    'clientSecret',
    'code_verifier',
    'totpCode',
    'recoveryCodes',
    'privateKey',
    'SAMLResponse',
    'cookie',
    'authorizationCode',
  ])('removes the text of %s, at any depth', (name) => {
    const metadata = redact({ [name]: 'hunter2', nested: [{ [name]: { before: 'hunter2' } }] });
    expect(JSON.stringify(metadata)).not.toContain('hunter2');
  });

  it.each([
    ['a token of ours', `ihub_urt_${'a'.repeat(43)}`],
    ['a JSON Web Token', 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJl'],
    ['a private key', '-----BEGIN PRIVATE KEY-----\nMIGHAgEA\n-----END PRIVATE KEY-----'],
  ])('removes %s from any text', (_case, secret) => {
    const { note } = redact({ note: `Seen ${secret}` });
    expect(note).toBe('Seen [redacted]');
  });

  it('keeps what is only about secrets', () => {
    const metadata = {
      revokedTokens: 3,
      tokenEndpointAuthMethod: 'CLIENT_SECRET_BASIC',
      grantTypes: ['AUTHORIZATION_CODE'],
      previousExpiresInSeconds: 60,
      missing: null,
      isPassword: true,
    };
    expect(redact(metadata)).toEqual({ ...metadata, requestId: 'request-1' });
  });

  it('shortens long text visibly', () => {
    const { note } = redact({ note: 'x'.repeat(5000) });
    expect(note).toHaveLength(2001);
    expect(note.endsWith('…')).toBe(true);
  });
});

describe('alert rules', () => {
  it('count only known events, and never those of alerts', () => {
    const events = ALERT_RULES.flatMap(({ eventTypes }) => eventTypes);
    expect(events.filter((eventType) => !ALL_EVENTS.includes(eventType))).toEqual([]);
    expect(events.filter((eventType) => eventType.startsWith('security_alert.'))).toEqual([]);
    expect(new Set(ALERT_RULES.map(({ key }) => key)).size).toBe(ALERT_RULES.length);
  });
});

describe('the export', () => {
  const event = {
    id: APPLICATION_ID,
    eventType: 'end_user.login_failed',
    category: 'AUTHENTICATION',
    outcome: 'FAILURE',
    severity: 'WARNING',
    actorType: 'ANONYMOUS',
    actorId: null,
    resourceType: null,
    applicationId: null,
    userAgent: '=HYPERLINK("https://evil.example")',
    metadata: { reason: 'WRONG_PASSWORD', note: 'a,b' },
    createdAt: new Date('2026-12-30T10:00:00Z'),
  };
  async function exportAs(format) {
    async function* batches() {
      yield { events: [event], names: { applications: new Map() } };
    }
    let text = '';
    for await (const part of createExport({ batches: batches(), format }).lines()) text += part;
    return text;
  }

  it('makes formulas harmless and quotes cells in CSV', async () => {
    const [header, row, rest] = (await exportAs('csv')).split('\r\n');
    expect(header.split(',').slice(0, 3)).toEqual(['time', 'action', 'category']);
    expect(row).toContain(`"'=HYPERLINK(""https://evil.example"")"`);
    expect(row).toContain('"{""reason"":""WRONG_PASSWORD"",""note"":""a,b""}"');
    expect(rest).toBe('');
  });

  it('writes one JSON object on each line', async () => {
    const lines = (await exportAs('ndjson')).trimEnd().split('\n');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ action: event.eventType, resource: null });
  });
});
