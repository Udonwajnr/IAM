import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { createLogger } from '../../../src/lib/logger.js';
import { codeFor, setupCodeFor, wrongCodeFor } from '../support/mfa.js';
import { createSessionDomains } from '../support/session-domains.js';
import { createTestApi } from '../support/test-api.js';

let output = '';
let api;
/** The same database, without a Redis that answers. */
let degraded;
beforeAll(async () => {
  const destination = new Writable({
    write(chunk, _encoding, done) {
      output += chunk;
      done();
    },
  });
  const consume = async () => {
    throw new Error('The client is closed');
  };
  [api, degraded] = await Promise.all([
    createTestApi({ logger: createLogger({ level: 'trace' }, destination) }),
    createTestApi({ rateLimiter: { consume } }),
  ]);
});
afterAll(() => Promise.all([api.close(), degraded.close()]));

const domains = createSessionDomains(() => api);

describe.each(Object.values(domains))('an $name', (domain) => {
  const idOf = ({ owner }) => owner.endUserId ?? owner.userId;
  it('leaves no secret or code in the log or the audit log', async () => {
    const account = await domain.createAccount();
    const { accessToken } = await account.signIn();
    const client = api.withToken(accessToken);
    const stranger = api.asStranger();
    const mfa = `${account.authPath}/mfa`;
    const post = async (by, path, body) => {
      const res = await by.post(`${mfa}${path}`, body);
      return res.body;
    };

    const { secret, otpauthUri } = await post(client, '/enroll/totp');
    const codes = [wrongCodeFor(secret), setupCodeFor(secret), codeFor(secret)];
    await post(client, '/enroll/totp/verify', { totpCode: codes[0] });
    const { recoveryCodes } = await post(client, '/enroll/totp/verify', { totpCode: codes[1] });
    const { challengeToken: stepUpToken } = await post(client, '/step-up');
    await post(client, '/step-up/verify', {
      challengeToken: stepUpToken,
      recoveryCode: recoveryCodes[0],
    });
    const { mfa: challenge } = (await account.login()).body;
    const { challengeToken } = challenge;
    const typo = 'zzzz-zzzz-zzzz-zzzz';
    await post(stranger, '/challenge/verify', { challengeToken, recoveryCode: typo });
    // One that is refused by its form is not repeated either.
    await post(stranger, '/challenge/verify', { challengeToken, totpCode: `${codes[2]}x` });
    const signedIn = await post(stranger, '/challenge/verify', {
      challengeToken,
      totpCode: codes[2],
      ...(domain.prefix === 'user' && { tokenTransport: 'body' }),
    });
    expect(signedIn).toHaveProperty('accessToken');

    const audit = JSON.stringify(
      await api.db.auditEvent.findMany({ where: { resourceId: idOf(account) } }),
    );
    expect(audit).toContain('mfa');
    expect(output).toContain(`${mfa}/challenge/verify`);
    const records = output + audit;
    const secrets = { secret, otpauthUri, stepUpToken, challengeToken, typo, ...recoveryCodes };
    for (const [name, value] of Object.entries(secrets)) {
      expect([name, typeof value, records.includes(value)]).toEqual([name, 'string', false]);
    }
    // Six digits can also be part of a number, so only as a value of their own.
    for (const code of codes) expect(records).not.toMatch(new RegExp(`\\b${code}x?\\b`));
    expect(records).not.toMatch(/"(totpCode|recoveryCode|secretEncrypted|codeHash)"/);
  });

  it('is refused while wrong codes cannot be counted', async () => {
    const account = await domain.createAccount();
    const client = api.withToken((await account.signIn()).accessToken);
    const mfa = `${account.authPath}/mfa`;
    const { secret } = (await client.post(`${mfa}/enroll/totp`)).body;
    await client.post(`${mfa}/enroll/totp/verify`, { totpCode: setupCodeFor(secret) });
    const { challengeToken } = (await account.login()).body.mfa;

    const before = await account.sessions.count({ where: account.owner });
    const body = { challengeToken, totpCode: codeFor(secret) };
    const res = await degraded.asStranger().post(`${mfa}/challenge/verify`, body);
    expect([res.status, res.body.error.code]).toEqual([503, 'SERVICE_UNAVAILABLE']);
    expect(await account.sessions.count({ where: account.owner })).toBe(before);
  });

  it('is refused when its secret cannot be read', async () => {
    const account = await domain.createAccount();
    const client = api.withToken((await account.signIn()).accessToken);
    const mfa = `${account.authPath}/mfa`;
    const { secret, factorId } = (await client.post(`${mfa}/enroll/totp`)).body;
    await client.post(`${mfa}/enroll/totp/verify`, { totpCode: setupCodeFor(secret) });
    const factors = domain.prefix === 'user' ? api.db.userMfaFactor : api.db.endUserMfaFactor;
    const encoded = (bytes) => randomBytes(bytes).toString('base64url');
    await factors.update({
      where: { id: factorId },
      data: {
        secretEncrypted: `v1.${'0'.repeat(16)}.${encoded(12)}.${encoded(16)}.${encoded(32)}`,
      },
    });
    const { challengeToken } = (await account.login()).body.mfa;
    const body = { challengeToken, totpCode: codeFor(secret) };
    const res = await api.asStranger().post(`${mfa}/challenge/verify`, body);
    expect([res.status, res.body.error.code]).toEqual([500, 'INTERNAL_ERROR']);
    expect(res.text).not.toMatch(/decrypt|key/i);
  });
});
