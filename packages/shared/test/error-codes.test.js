import { ERROR_CODES } from '@identityhub/shared';

describe('ERROR_CODES', () => {
  it('uses each key as its value so codes stay searchable', () => {
    for (const [key, value] of Object.entries(ERROR_CODES)) {
      expect(value).toBe(key);
    }
  });

  it('cannot be modified by a consumer', () => {
    expect(Object.isFrozen(ERROR_CODES)).toBe(true);
  });
});
