import { createSecretKey, randomBytes, randomUUID } from 'node:crypto';
import { TOTP } from 'otpauth';
import { createSecretBox } from '../../../src/lib/secret-box.js';
import { createFactorVerification } from '../../../src/modules/mfa/factor-verification.js';
import { endUserMfa, userMfa } from '../../../src/modules/mfa/mfa-domains.js';
import {
  generateRecoveryCodes,
  hashRecoveryCode,
} from '../../../src/modules/mfa/recovery-codes.js';
import { generateTotpSecret } from '../../../src/modules/mfa/totp.js';
import { createTestApi } from '../support/test-api.js';

const NOW = new Date('2027-01-15T12:00:00Z');
const later = (seconds) => new Date(NOW.getTime() + seconds * 1000);
const secretBox = createSecretBox({ key: createSecretKey(randomBytes(32)) });

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const kinds = [
  ['user', userMfa, async () => ({ userId: (await api.create.user()).id })],
  [
    'end user',
    endUserMfa,
    async () => {
      const { id: organizationId } = await api.create.organization();
      const { id: endUserId } = await api.create.endUser({ organizationId });
      return { organizationId, endUserId };
    },
  ],
];

describe.each(kinds)('verifying the second factor of a %s', (_name, domain, createOwner) => {
  const verification = createFactorVerification({ domain, secretBox });
  const verify = (owner, code, now = NOW) =>
    api.store.transaction((tx) => verification.verify(tx, { owner, code, now }));

  async function enroll() {
    const owner = await createOwner();
    const mfa = domain.repository(api.store);
    const id = randomUUID();
    const secret = generateTotpSecret();
    const secretEncrypted = secretBox.encrypt(secret, domain.secretContextOf({ ...owner, id }));
    await mfa.createPending({ owner, id, secretEncrypted });
    await mfa.activate({ id, step: 0n, now: NOW });
    const codes = generateRecoveryCodes(3);
    await mfa.replaceRecoveryCodes(owner, codes.map(hashRecoveryCode));
    const totpAt = (now) => ({
      totpCode: new TOTP({ secret }).generate({ timestamp: now.getTime() }),
    });
    return { owner, codes, totpAt };
  }

  it('accepts a code once, also when it is sent twice at the same time', async () => {
    const { owner, totpAt } = await enroll();
    const results = await Promise.all([verify(owner, totpAt(NOW)), verify(owner, totpAt(NOW))]);
    expect(results.map(({ method, problem }) => method ?? problem).sort()).toEqual([
      'TOTP',
      'WRONG_CODE',
    ]);
  });

  it('accepts a recovery code once, also when it is sent many times at once', async () => {
    const { owner, codes } = await enroll();
    const attempts = Array.from({ length: 4 }, () => verify(owner, { recoveryCode: codes[0] }));
    const methods = (await Promise.all(attempts)).filter(({ method }) => method);
    expect(methods).toEqual([{ method: 'RECOVERY_CODE' }]);
    expect(await domain.repository(api.store).countRecoveryCodes(owner)).toBe(2);
  });

  it('refuses even the right code for a while after too many wrong ones', async () => {
    const { owner, codes, totpAt } = await enroll();
    for (let count = 0; count < 5; count += 1) {
      expect((await verify(owner, { recoveryCode: 'wrong' })).problem).toBe('WRONG_CODE');
    }
    expect(await verify(owner, totpAt(NOW))).toMatchObject({ problem: 'LOCKED' });
    expect(await verify(owner, { recoveryCode: codes[0] })).toMatchObject({ problem: 'LOCKED' });
    expect(await verify(owner, totpAt(later(31)), later(31))).toEqual({ method: 'TOTP' });
  });

  it('does not accept the code of someone else', async () => {
    const [mine, theirs] = [await enroll(), await enroll()];
    expect(await verify(mine.owner, theirs.totpAt(NOW))).toMatchObject({ problem: 'WRONG_CODE' });
    expect(await verify(mine.owner, { recoveryCode: theirs.codes[0] })).toMatchObject({
      problem: 'WRONG_CODE',
    });
  });

  it('never looks up an owner that is not complete', async () => {
    const owner = Object.fromEntries(
      Object.keys(await createOwner()).map((key) => [key, undefined]),
    );
    await expect(verify(owner, { totpCode: '000000' })).rejects.toThrow(TypeError);
  });
});
