import { Writable } from 'node:stream';
import { ERROR_CODES } from '@identityhub/shared';
import express from 'express';
import pino from 'pino';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { createRequestLogger } from '../../src/middleware/request-logger.js';

const ALLOWED_ORIGIN = 'http://localhost:3000';
const silentLogger = pino({ level: 'silent' });
const up = async () => {};
const down = async () => {
  throw new Error('connection refused at 10.0.0.5');
};

function buildApp({ logger = silentLogger, readinessChecks = { postgres: up, redis: up } } = {}) {
  const api = express.Router();
  const oauth = express.Router();
  const wellKnown = express.Router();
  const sso = express.Router();
  return createApp({
    api,
    oauth,
    wellKnown,
    sso,
    corsOrigins: [ALLOWED_ORIGIN],
    logger,
    readinessChecks,
  });
}

describe('health endpoints', () => {
  it('reports liveness even when a dependency is down', async () => {
    const res = await request(buildApp({ readinessChecks: { postgres: down } })).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('reports ready when every dependency is up', async () => {
    const res = await request(buildApp()).get('/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', dependencies: { postgres: 'up', redis: 'up' } });
  });

  it('returns 503 and names the failed dependency without its error', async () => {
    const app = buildApp({ readinessChecks: { postgres: up, redis: down } });
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: 'unavailable',
      dependencies: { postgres: 'up', redis: 'down' },
    });
  });
});

describe('error responses', () => {
  it('returns the standard shape for unknown routes', async () => {
    const res = await request(buildApp()).get('/missing');
    expect(res.status).toBe(404);
    expect(res.body.error).toEqual({
      code: ERROR_CODES.NOT_FOUND,
      message: expect.any(String),
      requestId: res.headers['x-request-id'],
    });
  });

  it('rejects malformed JSON', async () => {
    const res = await request(buildApp())
      .post('/health')
      .set('Content-Type', 'application/json')
      .send('{"broken"');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ERROR_CODES.INVALID_JSON);
  });

  it('rejects bodies over the limit', async () => {
    const res = await request(buildApp())
      .post('/health')
      .send({ data: 'x'.repeat(101 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe(ERROR_CODES.PAYLOAD_TOO_LARGE);
  });

  it('hides the details of unexpected errors', async () => {
    const app = express();
    app.use(createRequestLogger({ logger: silentLogger }));
    app.get('/', () => {
      throw new Error('password column missing');
    });
    app.use(errorHandler);

    const res = await request(app).get('/');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe(ERROR_CODES.INTERNAL_ERROR);
    expect(res.text).not.toContain('password column');
  });
});

describe('security middleware', () => {
  it('sets security headers and hides the framework', async () => {
    const res = await request(buildApp()).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows configured origins only', async () => {
    const app = buildApp();
    const allowed = await request(app).get('/health').set('Origin', ALLOWED_ORIGIN);
    const blocked = await request(app).get('/health').set('Origin', 'https://evil.example');
    expect(allowed.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('request logging', () => {
  function captureLogs() {
    let output = '';
    const stream = new Writable({
      write(chunk, _encoding, done) {
        output += chunk;
        done();
      },
    });
    return { logger: pino({ level: 'info' }, stream), read: () => output };
  }

  it('omits credentials carried in headers and query strings', async () => {
    const logs = captureLogs();
    await request(buildApp({ logger: logs.logger }))
      .get('/health?code=secret-code')
      .set('Authorization', 'Bearer secret-token')
      .set('Cookie', 'session=secret-cookie');

    expect(logs.read()).toContain('"path":"/health"');
    expect(logs.read()).not.toContain('secret-');
  });

  it('omits the database row attached to an unexpected error', async () => {
    const logs = captureLogs();
    const app = express();
    app.use(createRequestLogger({ logger: logs.logger }));
    app.get('/', () => {
      throw Object.assign(new Error('violates check constraint'), {
        code: 'P2039',
        meta: { detail: 'Failing row contains (raw-token)' },
      });
    });
    app.use(errorHandler);
    await request(app).get('/');

    expect(logs.read()).toContain('violates check constraint');
    expect(logs.read()).toContain('P2039');
    expect(logs.read()).not.toContain('raw-token');
  });

  it('keeps a valid incoming request ID and replaces an invalid one', async () => {
    const app = buildApp();
    const valid = await request(app).get('/health').set('X-Request-Id', 'abc-12345');
    const invalid = await request(app).get('/health').set('X-Request-Id', 'bad id "injected"');
    expect(valid.headers['x-request-id']).toBe('abc-12345');
    expect(invalid.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});
