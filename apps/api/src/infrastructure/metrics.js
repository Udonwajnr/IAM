import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import { withTimeout } from '../lib/with-timeout.js';

const PREFIX = 'identityhub_';
const HTTP_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const DATABASE_SECONDS = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 5];
const CHECK_TIMEOUT_MS = 1_000;

/**
 * Numbers for Prometheus. Every label has a small, fixed set of values: never
 * an ID, address, email or anything else about a person or a tenant.
 *
 * @param checks The same as for readiness: name to a function that rejects.
 */
export function createMetrics({ checks = {}, withProcessMetrics = false } = {}) {
  const registry = new Registry();
  if (withProcessMetrics) collectDefaultMetrics({ register: registry, prefix: PREFIX });
  const metric = (Type, name, help, labelNames = [], options = {}) =>
    new Type({ name: PREFIX + name, help, labelNames, registers: [registry], ...options });

  const http = metric(
    Histogram,
    'http_request_duration_seconds',
    'Duration of HTTP requests. The count is the number of requests.',
    ['method', 'route', 'status'],
    { buckets: HTTP_SECONDS },
  );
  const database = metric(
    Histogram,
    'database_query_duration_seconds',
    'Duration of queries to PostgreSQL.',
    [],
    { buckets: DATABASE_SECONDS },
  );
  const events = metric(
    Counter,
    'audit_events_total',
    'Audit events that were stored: sign-ins, tokens, single sign-on, second factors and changes.',
    ['event', 'category', 'outcome'],
  );
  const eventFailures = metric(
    Counter,
    'audit_event_failures_total',
    'Audit events that could not be stored. Alert on any.',
  );
  const alerts = metric(Counter, 'security_alerts_total', 'Security alerts raised.', [
    'rule',
    'severity',
  ]);
  const jobs = metric(Counter, 'job_runs_total', 'Runs of background jobs.', ['job', 'result']);
  metric(Gauge, 'dependency_up', 'Whether a dependency answers, asked now.', ['dependency'], {
    async collect() {
      await Promise.all(
        Object.entries(checks).map(async ([dependency, check]) => {
          const isUp = await withTimeout(check(), CHECK_TIMEOUT_MS).then(
            () => 1,
            () => 0,
          );
          this.set({ dependency }, isUp);
        }),
      );
    },
  });

  return {
    contentType: registry.contentType,
    read: () => registry.metrics(),
    observeRequest: ({ method, route, status, seconds }) =>
      http.observe({ method, route, status }, seconds),
    observeQuery: (seconds) => database.observe(seconds),
    countAuditEvent: ({ eventType, category, outcome }) =>
      events.inc({ event: eventType, category, outcome }),
    countAuditFailure: () => eventFailures.inc(),
    countAlert: ({ rule, severity }) => alerts.inc({ rule, severity }),
    countJobRun: (job, isSuccess) => jobs.inc({ job, result: isSuccess ? 'success' : 'failure' }),
  };
}
