import { parseEnv } from '@/config/env';

describe('parseEnv', () => {
  it('defaults to the local API', () => {
    expect(parseEnv({}).NEXT_PUBLIC_API_URL).toBe('http://localhost:4000');
  });

  it('removes trailing slashes so paths can be appended', () => {
    const env = parseEnv({ NEXT_PUBLIC_API_URL: 'https://api.example.com/' });
    expect(env.NEXT_PUBLIC_API_URL).toBe('https://api.example.com');
  });

  it.each(['', 'not-a-url', 'ftp://example.com'])('rejects %j', (value) => {
    expect(() => parseEnv({ NEXT_PUBLIC_API_URL: value })).toThrow(/NEXT_PUBLIC_API_URL/);
  });
});
