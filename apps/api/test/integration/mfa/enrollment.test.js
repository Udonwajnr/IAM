import { createSecretKey, randomBytes } from 'node:crypto';
import { TOTP } from 'otpauth';
import { createSecretBox } from '../../../src/lib/secret-box.js';
import { createChallenges } from '../../../src/modules/mfa/challenges.js';
import { createEnrollment } from '../../../src/modules/mfa/enrollment.js';
import { createFactorVerification } from '../../../src/modules/mfa/factor-verification.js';
import { userMfa } from '../../../src/modules/mfa/mfa-domains.js';
import { createTestApi } from '../support/test-api.js';

const domain = userMfa;
const secretBox = createSecretBox({ key: createSecretKey(randomBytes(32)) });
const enrollment = createEnrollment({ domain, secretBox, recoveryCodeCount: 10 });
const verification = createFactorVerification({ domain, secretBox });
const challenges = createChallenges({ domain });

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const run = (callback) => api.store.transaction(callback);
const newOwner = async () => ({ userId: (await api.create.user()).id });
const start = (owner) =>
  run((tx) => enrollment.start(tx, { owner, issuer: 'Example', accountName: 'ada@example.com' }));
const codeFor = (secret, at = Date.now()) => new TOTP({ secret }).generate({ timestamp: at });
const confirm = (owner, totpCode, now) =>
  run((tx) => enrollment.confirm(tx, { owner, totpCode, now }));

describe('setting up an authenticator', () => {
  it('counts only after a code from it, and stores nothing readable', async () => {
    const owner = await newOwner();
    const { secret, otpauthUri, qrCodeSvg } = await start(owner);
    expect(otpauthUri).toContain(`secret=${secret}`);
    expect(qrCodeSvg).toMatch(/^<svg/);
    expect(await api.store.userMfa.hasActive(owner)).toBe(false);

    const { recoveryCodes, isReplacement } = await confirm(owner, codeFor(secret));
    expect(new Set(recoveryCodes).size).toBe(10);
    expect(isReplacement).toBe(false);
    expect(await api.store.userMfa.hasActive(owner)).toBe(true);
    const stored = JSON.stringify([
      await api.db.userMfaFactor.findMany({ where: owner, omit: { lastUsedStep: true } }),
      await api.db.userRecoveryCode.findMany({ where: owner }),
    ]);
    for (const value of [secret, ...recoveryCodes]) expect(stored).not.toContain(value);
  });

  it('refuses a wrong code, an old enrollment and one that never started', async () => {
    const owner = await newOwner();
    expect(await confirm(owner, '000000')).toEqual({ problem: 'NOT_STARTED' });
    const { secret } = await start(owner);
    const wrong = codeFor(secret) === '000000' ? '000001' : '000000';
    expect(await confirm(owner, wrong)).toEqual({ problem: 'WRONG_CODE' });
    const later = new Date(Date.now() + 16 * 60_000);
    expect(await confirm(owner, codeFor(secret, later.getTime()), later)).toEqual({
      problem: 'EXPIRED',
    });
    expect(await api.store.userMfa.hasActive(owner)).toBe(false);
  });

  it('needs a new secret after ten wrong codes', async () => {
    const owner = await newOwner();
    const { secret } = await start(owner);
    const wrong = codeFor(secret) === '000000' ? '000001' : '000000';
    for (let count = 0; count < 10; count += 1) {
      expect(await confirm(owner, wrong)).toEqual({ problem: 'WRONG_CODE' });
    }
    expect(await confirm(owner, codeFor(secret))).toEqual({ problem: 'EXPIRED' });
    const again = await start(owner);
    expect((await confirm(owner, codeFor(again.secret))).recoveryCodes).toHaveLength(10);
  });

  it('keeps the old factor until the new one works, and then ends it', async () => {
    const owner = await newOwner();
    const first = await start(owner);
    const { recoveryCodes } = await confirm(owner, codeFor(first.secret));
    const second = await start(owner);
    expect(await api.store.userMfa.hasActive(owner)).toBe(true);
    expect((await confirm(owner, codeFor(second.secret))).isReplacement).toBe(true);
    const old = await run((tx) =>
      verification.verify(tx, { owner, code: { recoveryCode: recoveryCodes[0] } }),
    );
    expect(old.problem).toBe('WRONG_CODE');
    const kept = await api.db.userMfaFactor.findUnique({ where: { id: first.factor.id } });
    expect(kept).toMatchObject({ status: 'DISABLED', secretEncrypted: null });
  });
});

describe('a challenge', () => {
  const create = async (fields) => {
    const owner = await newOwner();
    const { token } = await run((tx) =>
      challenges.create(tx, {
        ...owner,
        purpose: 'SIGN_IN',
        authenticatedAt: new Date(),
        authenticationMethods: ['pwd'],
        ...fields,
      }),
    );
    return { owner, token };
  };

  it('is used up by only one of several requests', async () => {
    const { owner, token } = await create();
    const found = await challenges.find(api.store, { token, scope: owner });
    const use = () =>
      run(async (tx) => {
        const challenge = await challenges.lock(tx, found);
        if (!challenge) return false;
        await challenges.consume(tx, challenge);
        return true;
      });
    const results = await Promise.all([use(), use(), use()]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await challenges.find(api.store, { token, scope: owner })).toBeNull();
  });

  it('is unknown for another account, after it expired and after five failures', async () => {
    const { owner, token } = await create();
    const other = await newOwner();
    expect(await challenges.find(api.store, { token, scope: other })).toBeNull();
    const found = await challenges.find(api.store, { token, scope: owner });
    for (let count = 0; count < 5; count += 1) {
      await run((tx) => challenges.recordFailure(tx, found));
    }
    expect(await challenges.find(api.store, { token, scope: owner })).toBeNull();

    const second = await create();
    await api.db.userMfaChallenge.updateMany({
      where: second.owner,
      data: { createdAt: new Date(Date.now() - 600_000), expiresAt: new Date(Date.now() - 1) },
    });
    expect(
      await challenges.find(api.store, { token: second.token, scope: second.owner }),
    ).toBeNull();
  });
});
