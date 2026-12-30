import argon2 from 'argon2';
import { createPasswordHasher } from '../../src/modules/authentication/password-hasher.js';
import {
  createPasswordPolicy,
  currentPasswordInput,
  newPasswordInput,
} from '../../src/modules/authentication/password-policy.js';

const PASSWORD = 'correct horse battery staple';
const cost = { memoryKib: 19 * 1024, iterations: 2 };
const hasher = createPasswordHasher(cost);

describe('hashing', () => {
  it('uses salted Argon2id, with 64 MiB and 3 iterations by default', async () => {
    const [first, second] = await Promise.all([
      createPasswordHasher().hash(PASSWORD),
      createPasswordHasher().hash(PASSWORD),
    ]);
    expect(first).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    expect(first).not.toContain(PASSWORD);
    expect(first).not.toBe(second);
  });

  it('accepts the right password only, to its last character', async () => {
    const long = 'x'.repeat(200);
    const [hash, longHash] = await Promise.all([hasher.hash(PASSWORD), hasher.hash(`${long}a`)]);
    expect(await hasher.verify(PASSWORD, hash)).toEqual({ isValid: true });
    expect(await hasher.verify(`${PASSWORD} `, hash)).toEqual({ isValid: false });
    expect(await hasher.verify(PASSWORD.toUpperCase(), hash)).toEqual({ isValid: false });
    expect(await hasher.verify(`${long}b`, longHash)).toEqual({ isValid: false });
  });

  it('accepts the same text in another Unicode form', async () => {
    const hash = await hasher.hash('caf\u00e9 au lait, s\u2019il vous pla\u00eet');
    const decomposed = 'cafe\u0301 au lait, s\u2019il vous plai\u0302t';
    expect(await hasher.verify(decomposed, hash)).toEqual({ isValid: true });
  });

  it('returns a new hash when the settings have changed', async () => {
    const old = await createPasswordHasher({ ...cost, iterations: 3 }).hash(PASSWORD);
    const { isValid, upgradedHash } = await hasher.verify(PASSWORD, old);
    expect(isValid).toBe(true);
    expect(upgradedHash).toContain('m=19456,t=2');
    expect(await argon2.verify(upgradedHash, PASSWORD)).toBe(true);
    expect(await hasher.verify('wrong', old)).toEqual({ isValid: false });
  });

  it('does the same work without an account', async () => {
    const slow = createPasswordHasher();
    const hash = await slow.hash(PASSWORD);
    await slow.verify('warm up', hash);
    const time = async (storedHash) => {
      const start = performance.now();
      for (let i = 0; i < 3; i += 1) {
        expect(await slow.verify('wrong', storedHash)).toEqual({ isValid: false });
      }
      return performance.now() - start;
    };
    const [known, unknown] = [await time(hash), await time(undefined)];
    // Generous, because machines are noisy. Without the decoy it is near zero.
    expect(unknown).toBeGreaterThan(known / 3);
  });
});

describe('policy', () => {
  const policy = createPasswordPolicy({ minLength: 15 });
  const check = (password) => policy.assertAcceptable({ password, email: 'ada@example.com' });

  it.each([PASSWORD, 'пароль из пятнадцати', '🐎🔋🧷🌍🎹🎺🎻🥁🎲🎯🎳🎮🎰🧩🪀'])(
    'accepts %s',
    (password) => {
      expect(newPasswordInput.parse(password)).toBe(password);
      expect(() => check(password)).not.toThrow();
    },
  );

  it.each(['fourteen chars', 'a'.repeat(30), 'abababababababab', 'My Ada@Example.com!!'])(
    'refuses %s, without repeating it',
    (password) => {
      expect.assertions(2);
      try {
        check(password);
      } catch (err) {
        expect(err).toMatchObject({ statusCode: 400, details: [{ path: 'password' }] });
        expect(JSON.stringify([err.message, err.details])).not.toContain(password);
      }
    },
  );

  it.each(['', 'x'.repeat(257), 'null \u0000 byte in here', '\ud800 half a pair..', 42, null])(
    'refuses malformed input %#',
    (password) => {
      expect(newPasswordInput.safeParse(password).success).toBe(false);
    },
  );

  it('does not apply new rules to signing in, or change what was typed', () => {
    expect(currentPasswordInput.parse(' short ')).toBe(' short ');
    expect(newPasswordInput.parse(` ${PASSWORD} `)).toBe(` ${PASSWORD} `);
    expect(currentPasswordInput.safeParse('x'.repeat(257)).success).toBe(false);
  });
});
