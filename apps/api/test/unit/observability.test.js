import { Writable } from 'node:stream';
import { jest } from '@jest/globals';
import express from 'express';
import pino from 'pino';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createMetricsServer } from '../../src/infrastructure/metrics-server.js';
import { createMetrics } from '../../src/infrastructure/metrics.js';
import { createLogger } from '../../src/lib/logger.js';
import { createPeriodicJob } from '../../src/lib/periodic-job.js';
import { createRouteLookup } from '../../src/middleware/request-metrics.js';

const silent = pino({ level: 'silent' });
const ID = '0197a000-0000-7000-8000-000000000001';

function buildApp({ metrics, logger = silent }) {
  const api = express.Router();
  api.get('/organizations/:organizationId', (_req, res) => res.json({}));
  return createApp({
    api,
    oauth: express.Router(),
    wellKnown: express.Router(),
    sso: express.Router(),
    corsOrigins: ['http://localhost:3000'],
    logger,
    readinessChecks: {},
    metrics,
  });
}

describe('metrics', () => {
  it('measure requests by documented route, never by what was in the path', async () => {
    const metrics = createMetrics();
    const app = buildApp({ metrics });
    await request(app).get(`/api/v1/organizations/${ID}?search=ada@example.com`);
    await request(app).get('/api/v1/organizations/attacker-chosen/anything/at/all');
    await request(app).get('/health/live');

    const text = await metrics.read();
    expect(text).toContain(
      'identityhub_http_request_duration_seconds_count{method="GET",route="/api/v1/organizations/{organizationId}",status="200"} 1',
    );
    expect(text).toContain('route="other",status="404"} 1');
    expect(text).toContain('route="/health/live",status="200"} 1');
    expect(text).not.toMatch(/ada@|attacker|0197a000/);
  });

  it('prefer a fixed segment over a parameter', () => {
    const find = createRouteLookup(['/logs/{eventId}', '/logs/export']);
    expect(find('/logs/export')).toBe('/logs/export');
    expect(find('/logs/1')).toBe('/logs/{eventId}');
    expect(find('/logs')).toBe('other');
  });

  it('count events without anything about people', async () => {
    const metrics = createMetrics();
    metrics.countAuditEvent({
      eventType: 'end_user.login_failed',
      category: 'AUTHENTICATION',
      outcome: 'FAILURE',
      actorId: ID,
      ipAddress: '203.0.113.7',
    });
    metrics.countAlert({ rule: 'refresh-token-reuse', severity: 'CRITICAL', subjectId: ID });
    const text = await metrics.read();
    expect(text).toContain(
      'identityhub_audit_events_total{event="end_user.login_failed",category="AUTHENTICATION",outcome="FAILURE"} 1',
    );
    expect(text).toContain('rule="refresh-token-reuse"');
    expect(text).not.toMatch(/0197a000|203\.0\.113/);
  });

  it('tell which dependency is down', async () => {
    const metrics = createMetrics({
      checks: {
        postgres: async () => {},
        redis: async () => {
          throw new Error('down');
        },
      },
    });
    const text = await metrics.read();
    expect(text).toContain('identityhub_dependency_up{dependency="postgres"} 1');
    expect(text).toContain('identityhub_dependency_up{dependency="redis"} 0');
  });

  it('are served on their own port, and not by the API', async () => {
    const metrics = createMetrics();
    expect((await request(buildApp({ metrics })).get('/metrics')).status).toBe(404);

    const server = createMetricsServer({ metrics, host: '127.0.0.1', port: 0, logger: silent });
    const { port } = await server.start();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/metrics`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/plain');
      await res.text();
      expect((await fetch(`http://127.0.0.1:${port}/other`)).status).toBe(404);
      const second = createMetricsServer({ metrics, host: '127.0.0.1', port, logger: silent });
      await expect(second.start()).resolves.toBeNull();
      await second.close();
    } finally {
      await server.close();
    }
  });
});

describe('logs', () => {
  it('name the service, the environment, the request and its trace', async () => {
    let output = '';
    const destination = new Writable({
      write(chunk, _encoding, done) {
        output += chunk;
        done();
      },
    });
    const logger = createLogger({ level: 'info', environment: 'production' }, destination);
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    await request(buildApp({ logger }))
      .get('/health/live')
      .set('X-Request-Id', 'request-1')
      .set('traceparent', `00-${traceId}-00f067aa0ba902b7-01`);
    await request(buildApp({ logger })).get('/health/live').set('traceparent', 'made up "text"');

    const [first, second] = output.trim().split('\n').map(JSON.parse);
    expect(first).toMatchObject({
      service: 'identityhub-api',
      environment: 'production',
      traceId,
      req: { id: 'request-1' },
    });
    expect(second).not.toHaveProperty('traceId');
    expect(output).not.toContain('made up');
  });
});

describe('a background job', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('goes on after a failure, reports each run, and stops when closed', async () => {
    const run = jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue();
    const onRun = jest.fn();
    const job = createPeriodicJob({ name: 'job', intervalMs: 1000, run, logger: silent, onRun });
    job.start();
    await jest.advanceTimersByTimeAsync(2500);
    expect(onRun.mock.calls).toEqual([[false], [true]]);
    await job.close();
    await jest.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('never runs twice at the same time, and waits for a run when closed', async () => {
    let finish;
    const run = jest.fn(() => new Promise((resolve) => (finish = resolve)));
    const job = createPeriodicJob({ name: 'job', intervalMs: 1000, run, logger: silent });
    job.start();
    await jest.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(1);
    let isClosed = false;
    const closing = job.close().then(() => (isClosed = true));
    await jest.advanceTimersByTimeAsync(0);
    expect(isClosed).toBe(false);
    finish();
    await closing;
    await jest.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
