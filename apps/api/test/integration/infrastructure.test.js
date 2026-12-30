import { Router } from 'express';
import pino from 'pino';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { createDatabase } from '../../src/infrastructure/database.js';
import { createRedis } from '../../src/infrastructure/redis.js';

// Requires running services: npm run infra:up
describe('readiness against real PostgreSQL and Redis', () => {
  const env = parseEnv(process.env);
  const logger = pino({ level: 'silent' });
  const database = createDatabase({ url: env.DATABASE_URL });
  const redis = createRedis({ url: env.REDIS_URL, logger });

  afterAll(() => Promise.all([database.close(), redis.close()]));

  it('reports Redis as down before connecting and ready afterwards', async () => {
    const app = createApp({
      api: Router(),
      oauth: Router(),
      wellKnown: Router(),
      sso: Router(),
      corsOrigins: env.CORS_ORIGINS,
      logger,
      readinessChecks: { postgres: database.ping, redis: redis.ping },
    });

    const before = await request(app).get('/health/ready');
    expect(before.status).toBe(503);
    expect(before.body.dependencies).toEqual({ postgres: 'up', redis: 'down' });

    await redis.connect();

    const after = await request(app).get('/health/ready');
    expect(after.status).toBe(200);
    expect(after.body.dependencies).toEqual({ postgres: 'up', redis: 'up' });
  });
});
