import { randomBytes } from 'node:crypto';
import { expect, test } from '@jest/globals';
import { parseSecretKey } from '../../src/config/secret-keys.js';
import { createSecretBox } from '../../src/lib/secret-box.js';

const newKey = () => parseSecretKey(randomBytes(32).toString('base64'));
const key = newKey();
const box = createSecretBox({ key });

test('returns what was encrypted, and never encrypts the same way twice', () => {
  const value = box.encrypt('sécret', 'a');
  expect(value).not.toContain('sécret');
  expect(box.encrypt('sécret', 'a')).not.toBe(value);
  expect(box.decrypt(value, 'a')).toBe('sécret');
});

test('fails for another context, a changed value and an unknown key', () => {
  const value = box.encrypt('secret', 'a');
  const parts = value.split('.');
  const flip = (index) =>
    parts
      .map((part, i) => (i === index ? (part[0] === 'A' ? 'B' : 'A') + part.slice(1) : part))
      .join('.');
  expect(() => box.decrypt(value, 'b')).toThrow();
  for (const index of [1, 2, 3, 4]) expect(() => box.decrypt(flip(index), 'a')).toThrow();
  expect(() => createSecretBox({ key: newKey() }).decrypt(value, 'a')).toThrow('not configured');
  expect(() => box.decrypt(parts.slice(0, 4).join('.'), 'a')).toThrow();
});

test('a previous key still decrypts, but nothing new is encrypted with it', () => {
  const value = box.encrypt('secret', 'a');
  const next = createSecretBox({ key: newKey(), previousKeys: [key] });
  expect(next.decrypt(value, 'a')).toBe('secret');
  expect(next.isCurrent(value)).toBe(false);
  expect(next.isCurrent(next.encrypt('secret', 'a'))).toBe(true);
});
