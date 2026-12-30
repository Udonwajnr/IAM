import { TOTP } from 'otpauth';
import { getLockedUntil } from '../../src/modules/mfa/factor-verification.js';
import { ACR, acrOf, asksForMfa, levelOf } from '../../src/modules/mfa/assurance.js';
import { combineEndUserRules, isInForce } from '../../src/modules/mfa/mfa-policy.repository.js';
import { generateRecoveryCodes, hashRecoveryCode } from '../../src/modules/mfa/recovery-codes.js';
import { generateTotpSecret, toProvisioningUri, verifyTotp } from '../../src/modules/mfa/totp.js';
import { describeMethods, hasTrustedMfa } from '../../src/modules/sso/mfa-evidence.js';

describe('codes of an authenticator', () => {
  /** "12345678901234567890", the SHA-1 secret of RFC 6238 appendix B. */
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

  // The appendix lists eight digits. Six are the last six of them.
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ])('match RFC 6238 at %i seconds', (seconds, code) => {
    const step = BigInt(Math.floor(seconds / 30));
    expect(verifyTotp({ secret, code, now: seconds * 1000 })).toBe(step);
  });

  it('may be one step early or late, and no more', () => {
    const now = 1_800_000_000_000;
    const at = (steps) => new TOTP({ secret }).generate({ timestamp: now + steps * 30_000 });
    const accepted = [-2, -1, 0, 1, 2].map(
      (steps) => verifyTotp({ secret, code: at(steps), now }) !== null,
    );
    expect(accepted).toEqual([false, true, true, true, false]);
  });

  it('work only for a later step than the last one', () => {
    const at = { secret, code: '287082', now: 59_000 };
    expect(verifyTotp({ ...at, lastUsedStep: 0n })).toBe(1n);
    expect(verifyTotp({ ...at, lastUsedStep: 1n })).toBeNull();
    expect(verifyTotp({ ...at, lastUsedStep: 2n })).toBeNull();
  });

  it.each(['', '28708', '2870821', ' 287082', '28708a', '٢٨٧٠٨٢'])('are never %j', (code) => {
    expect(verifyTotp({ secret, code, now: 59_000 })).toBeNull();
  });

  it('come from a random secret of 160 bits, which the address carries', () => {
    const created = generateTotpSecret();
    expect(created).toMatch(/^[A-Z2-7]{32}$/);
    expect(generateTotpSecret()).not.toBe(created);
    const uri = new URL(
      toProvisioningUri({
        secret: created,
        issuer: 'Küche & Co: Test',
        accountName: 'a@b.example',
      }),
    );
    expect([uri.protocol, uri.host]).toEqual(['otpauth:', 'totp']);
    expect(Object.fromEntries(uri.searchParams)).toEqual({
      secret: created,
      issuer: 'Küche & Co: Test',
      algorithm: 'SHA1',
      digits: '6',
      period: '30',
    });
    expect(decodeURIComponent(uri.pathname)).toContain('a@b.example');
  });
});

describe('recovery codes', () => {
  it('are random, and as many as asked for', () => {
    const codes = generateRecoveryCodes(20);
    expect(new Set(codes).size).toBe(20);
    for (const code of codes) {
      expect(code).toMatch(/^[0-9a-hjkmnp-tv-z]{4}(-[0-9a-hjkmnp-tv-z]{4}){3}$/);
    }
  });

  it('can be typed in any case, without dashes, and with letters that look alike', () => {
    const hash = hashRecoveryCode('k3f0-01tm-7q2d-w8ha');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    for (const typed of ['K3F0 01TM 7Q2D W8HA', 'k3f001tm7q2dw8ha', 'k3fo-oltm-7q2d-w8ha']) {
      expect(hashRecoveryCode(typed)).toBe(hash);
    }
    expect(hashRecoveryCode('k3f0-01tm-7q2d-w8hb')).not.toBe(hash);
  });
});

it('waits longer after each wrong code, from the fifth on', () => {
  const now = new Date(0);
  const seconds = [1, 4, 5, 6, 7, 9, 10, 50].map(
    (count) => (getLockedUntil(count, now)?.getTime() ?? 0) / 1000,
  );
  expect(seconds).toEqual([0, 0, 30, 60, 120, 480, 900, 900]);
});

describe('policies', () => {
  const now = new Date('2027-01-15T12:00:00Z');
  const [earlier, later] = ['2027-01-14T00:00:00Z', '2027-02-01T00:00:00Z'].map((d) => new Date(d));
  const rule = (endUserRequirement, endUserGraceEndsAt = null) => ({
    endUserRequirement,
    endUserGraceEndsAt,
  });

  it('are in force without a date, or once it has passed', () => {
    expect(isInForce('OPTIONAL', null, now)).toBe(false);
    expect(isInForce('REQUIRED', null, now)).toBe(true);
    expect(isInForce('REQUIRED', earlier, now)).toBe(true);
    expect(isInForce('REQUIRED', now, now)).toBe(true);
    expect(isInForce('REQUIRED', later, now)).toBe(false);
  });

  it.each([
    [[], rule('OPTIONAL')],
    [[rule('OPTIONAL'), rule('OPTIONAL')], rule('OPTIONAL')],
    [[rule('REQUIRED', later), rule('OPTIONAL')], rule('REQUIRED', later)],
    [[rule('OPTIONAL'), rule('REQUIRED')], rule('REQUIRED')],
    [[rule('REQUIRED', later), rule('REQUIRED', earlier)], rule('REQUIRED', earlier)],
    [[rule('REQUIRED', later), rule('REQUIRED')], rule('REQUIRED')],
  ])('together ask for the strictest: %j', (rules, result) => {
    expect(combineEndUserRules(rules)).toEqual(result);
    expect(combineEndUserRules([...rules].reverse())).toEqual(result);
  });
});

describe('assurance', () => {
  it('comes from what the session has shown', () => {
    const [mfaVerifiedAt, pwd] = [new Date(), ['pwd']];
    expect(levelOf({ mfaVerifiedAt })).toBe('MEDIUM');
    expect(levelOf({ mfaVerifiedAt: null })).toBe('LOW');
    expect(acrOf({ mfaVerifiedAt, authenticationMethods: pwd })).toBe(ACR.MFA);
    expect(acrOf({ mfaVerifiedAt: null, authenticationMethods: pwd })).toBe(ACR.SINGLE_FACTOR);
    // Nor does a list of methods replace the record of the check.
    expect(acrOf({ mfaVerifiedAt: null, authenticationMethods: ['mfa'] })).toBe(ACR.SINGLE_FACTOR);
    expect(acrOf({ mfaVerifiedAt: null, authenticationMethods: [] })).toBeUndefined();
  });

  it('is asked for by the first value that is known', () => {
    expect(asksForMfa([ACR.MFA, ACR.SINGLE_FACTOR])).toBe(true);
    expect(asksForMfa(['urn:other', ACR.MFA])).toBe(true);
    expect(asksForMfa([ACR.SINGLE_FACTOR, ACR.MFA])).toBe(false);
    expect(asksForMfa(['urn:other'])).toBe(false);
    expect(asksForMfa([])).toBe(false);
  });
});

describe('what an identity provider says about a second factor', () => {
  const nothing = { trustedMfaMethods: [], trustedMfaContexts: [] };
  const answer = { authenticationMethods: ['pwd', 'mfa'], contextClass: 'urn:mfa' };

  it('counts only when the connection lists it', () => {
    expect(hasTrustedMfa(nothing, answer)).toBe(false);
    expect(hasTrustedMfa({ ...nothing, trustedMfaMethods: ['otp'] }, answer)).toBe(false);
    expect(hasTrustedMfa({ ...nothing, trustedMfaMethods: ['mfa'] }, answer)).toBe(true);
    expect(hasTrustedMfa({ ...nothing, trustedMfaContexts: ['urn:mfa'] }, answer)).toBe(true);
    const silent = { authenticationMethods: [], contextClass: null };
    const all = { trustedMfaMethods: ['mfa'], trustedMfaContexts: ['urn:mfa'] };
    expect(hasTrustedMfa(all, silent)).toBe(false);
  });

  it('is passed on as "mfa" only when it counted', () => {
    expect(describeMethods(['pwd', 'mfa'], false)).toEqual(['pwd']);
    expect(describeMethods(['pwd', 'otp'], true)).toEqual(['pwd', 'otp', 'mfa']);
    expect(describeMethods(['mfa'], true)).toEqual(['mfa']);
  });
});
