import pino from 'pino';
import { createRateLimit } from '../../src/middleware/rate-limit.js';

const run = async (rateLimiter, options) => {
  const middleware = createRateLimit({ rateLimiter, logger: pino({ level: 'silent' }) })({
    name: 'test',
    limit: 1,
    windowSeconds: 60,
    ...options,
  });
  let passed = false;
  await middleware({ auth: { userId: 'u' } }, {}, () => {
    passed = true;
  });
  return passed;
};

const unavailable = {
  consume: async () => {
    throw new Error('The client is closed');
  },
};

it('lets requests through when Redis is unavailable', async () => {
  expect(await run(unavailable)).toBe(true);
});

it('refuses instead when the limit protects credentials', async () => {
  await expect(run(unavailable, { refuseOnFailure: true })).rejects.toMatchObject({
    statusCode: 503,
  });
});

it('stops requests over the limit', async () => {
  const rateLimiter = { consume: async () => ({ allowed: false, retryAfterSeconds: 30 }) };
  await expect(run(rateLimiter)).rejects.toMatchObject({
    statusCode: 429,
    headers: { 'Retry-After': '30' },
  });
});
