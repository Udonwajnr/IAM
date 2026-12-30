import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { parseEnv } from '../../src/config/env.js';

const exportKeys = (type, options) => {
  const { privateKey, publicKey } = generateKeyPairSync(type, options);
  return {
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  };
};
const keys = exportKeys('ec', { namedCurve: 'P-256' });
const rsaKeys = exportKeys('rsa', { modulusLength: 2048 });

const validEnv = {
  CORS_ORIGINS: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://user:pass@localhost:5434/db',
  REDIS_URL: 'redis://localhost:6380',
  WEB_APP_URL: 'http://localhost:3000',
  ACCESS_TOKEN_ISSUER: 'http://localhost:4000',
  ACCESS_TOKEN_PRIVATE_KEY: keys.privateKey,
  ID_TOKEN_PRIVATE_KEY: rsaKeys.privateKey,
  SECRET_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
};

describe('parseEnv', () => {
  it('applies defaults and coerces numbers', () => {
    expect(parseEnv({ ...validEnv, PORT: '5000' })).toMatchObject({
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: 5000,
      LOG_LEVEL: 'info',
    });
  });

  it('splits and trims CORS origins', () => {
    const env = parseEnv({ ...validEnv, CORS_ORIGINS: 'https://a.example, https://b.example' });
    expect(env.CORS_ORIGINS).toEqual(['https://a.example', 'https://b.example']);
  });

  it.each(['*', 'https://a.example/', 'https://a.example/path', 'a.example', 'null', ''])(
    'rejects %j as a CORS origin',
    (value) => {
      expect(() => parseEnv({ ...validEnv, CORS_ORIGINS: value })).toThrow(/CORS_ORIGINS/);
    },
  );

  it('names every missing variable at once', () => {
    expect(() => parseEnv({})).toThrow(
      /CORS_ORIGINS: Required[^]*DATABASE_URL: Required[^]*REDIS_URL: Required/,
    );
  });

  it('refuses to expose invitation URLs in production', () => {
    const env = { ...validEnv, EXPOSE_INVITATION_URLS: 'true' };
    expect(parseEnv(env).EXPOSE_INVITATION_URLS).toBe(true);
    expect(parseEnv(validEnv).EXPOSE_INVITATION_URLS).toBe(false);
    expect(() => parseEnv({ ...env, NODE_ENV: 'production' })).toThrow(/EXPOSE_INVITATION_URLS/);
  });

  it('refuses to reach local identity providers in production', () => {
    const env = { ...validEnv, SSO_ALLOW_LOCAL_PROVIDERS: 'true' };
    expect(parseEnv(env).SSO_ALLOW_LOCAL_PROVIDERS).toBe(true);
    expect(parseEnv(validEnv).SSO_ALLOW_LOCAL_PROVIDERS).toBe(false);
    expect(() => parseEnv({ ...env, NODE_ENV: 'production' })).toThrow(/SSO_ALLOW_LOCAL/);
  });

  it('reads the keys for stored secrets, and never shows them', () => {
    const previous = randomBytes(32).toString('base64');
    const env = parseEnv({ ...validEnv, SECRET_ENCRYPTION_PREVIOUS_KEYS: previous });
    expect(env.SECRET_ENCRYPTION_KEY.type).toBe('secret');
    expect(env.SECRET_ENCRYPTION_PREVIOUS_KEYS).toHaveLength(1);
    expect(JSON.stringify(env)).not.toContain(validEnv.SECRET_ENCRYPTION_KEY);
    for (const value of ['', 'short', randomBytes(16).toString('base64')]) {
      expect(() => parseEnv({ ...validEnv, SECRET_ENCRYPTION_KEY: value })).toThrow(
        /SECRET_ENCRYPTION_KEY: Must be/,
      );
    }
  });

  it('reads signing keys', () => {
    const env = parseEnv({
      ...validEnv,
      ACCESS_TOKEN_ADDITIONAL_PUBLIC_KEYS: `${keys.publicKey}, ${exportKeys('ec', { namedCurve: 'P-256' }).publicKey}`,
    });
    expect(env.ACCESS_TOKEN_PRIVATE_KEY.type).toBe('private');
    expect(env.ACCESS_TOKEN_ADDITIONAL_PUBLIC_KEYS.map(({ type }) => type)).toEqual([
      'public',
      'public',
    ]);
    expect(JSON.stringify(env)).not.toContain(keys.privateKey);
  });

  it.each([
    ['ACCESS_TOKEN_PRIVATE_KEY', 'replace-with-access-token-private-key'],
    ['ACCESS_TOKEN_PRIVATE_KEY', keys.publicKey],
    ['ACCESS_TOKEN_PRIVATE_KEY', exportKeys('ec', { namedCurve: 'P-384' }).privateKey],
    ['ACCESS_TOKEN_PRIVATE_KEY', rsaKeys.privateKey],
    ['ID_TOKEN_PRIVATE_KEY', keys.privateKey],
    ['ID_TOKEN_PRIVATE_KEY', rsaKeys.publicKey],
    ['ID_TOKEN_PRIVATE_KEY', exportKeys('rsa', { modulusLength: 1024 }).privateKey],
    ['ID_TOKEN_PRIVATE_KEY', exportKeys('rsa-pss', { modulusLength: 2048 }).privateKey],
    ['ID_TOKEN_ADDITIONAL_PUBLIC_KEYS', keys.publicKey],
    ['ID_TOKEN_TTL_SECONDS', '3601'],
    ['ACCESS_TOKEN_ADDITIONAL_PUBLIC_KEYS', 'nonsense'],
    ['ACCESS_TOKEN_TTL_SECONDS', '86400'],
    ['PASSWORD_MIN_LENGTH', '4'],
    ['MFA_RECOVERY_CODE_COUNT', '4'],
    ['MFA_RECOVERY_CODE_COUNT', '21'],
  ])('rejects %s=%s without repeating it', (name, value) => {
    const parse = () => parseEnv({ ...validEnv, [name]: value });
    expect(parse).toThrow(name);
    expect(parse).not.toThrow(value);
  });

  it.each([
    ['SESSION_IDLE_SECONDS', { SESSION_IDLE_SECONDS: '900' }],
    ['END_USER_SESSION_IDLE_SECONDS', { END_USER_SESSION_IDLE_SECONDS: '60' }],
    ['SESSION_ABSOLUTE_SECONDS', { SESSION_ABSOLUTE_SECONDS: '3599' }],
    ['SESSION_ABSOLUTE_SECONDS', { SESSION_ABSOLUTE_SECONDS: '0' }],
  ])('rejects session lifetimes that contradict each other: %s', (name, changes) => {
    expect(() => parseEnv({ ...validEnv, ...changes })).toThrow(name);
  });

  it('requires an https issuer in production', () => {
    const env = { ...validEnv, NODE_ENV: 'production' };
    expect(() => parseEnv(env)).toThrow(/ACCESS_TOKEN_ISSUER/);
    expect(parseEnv({ ...env, ACCESS_TOKEN_ISSUER: 'https://id.example.com' }).NODE_ENV).toBe(
      'production',
    );
  });

  it('serves metrics only when a port is set, and locally by default', () => {
    expect(parseEnv(validEnv)).toMatchObject({
      METRICS_HOST: '127.0.0.1',
      ALERT_INTERVAL_SECONDS: 30,
    });
    expect(parseEnv(validEnv).METRICS_PORT).toBeUndefined();
    expect(parseEnv({ ...validEnv, METRICS_PORT: '9464' }).METRICS_PORT).toBe(9464);
    expect(() => parseEnv({ ...validEnv, METRICS_PORT: '0' })).toThrow(/METRICS_PORT/);
    expect(() => parseEnv({ ...validEnv, ALERT_INTERVAL_SECONDS: '1' })).toThrow(
      /ALERT_INTERVAL_SECONDS/,
    );
  });

  it('does not reveal invalid values, which may be secrets', () => {
    const parse = () =>
      parseEnv({ ...validEnv, DATABASE_URL: 'mysql://user:hunter2@localhost/db' });
    expect(parse).toThrow(/DATABASE_URL: Must be a postgresql/);
    expect(parse).not.toThrow(/hunter2/);
  });
});
