import { randomBytes } from 'node:crypto';
import { hashToken } from '../../lib/tokens.js';

/** Crockford's base32: no letters that look like digits, or like each other. */
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
/** 80 random bits. Too many to guess, also for someone who has the digests. */
const LENGTH = 16;
const GROUPS = /.{4}(?=.)/g;

/** What people may type: any case, with or without separators. */
const normalize = (code) =>
  code.toLowerCase().replace(/[\s-]/g, '').replace(/o/g, '0').replace(/[il]/g, '1');

/** Such as "k3f9-0xtm-7q2d-w8ha". */
export const generateRecoveryCodes = (count) =>
  Array.from({ length: count }, () =>
    // 256 is a multiple of 32, so every character is equally likely.
    Array.from(randomBytes(LENGTH), (byte) => ALPHABET[byte % ALPHABET.length])
      .join('')
      .replace(GROUPS, '$&-'),
  );

/** The digest to store and look up. A fast hash is right for random values. */
export const hashRecoveryCode = (code) => hashToken(normalize(code));
