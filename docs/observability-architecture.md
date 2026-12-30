# Observability

How to see what IdentityHub is doing: logs, metrics, health and security alerts. The [audit log](audit-logging-architecture.md) is for administrators of an organization. This is for whoever operates the installation, except the alerts, which are for both.

| Question                              | Look at                                    |
| ------------------------------------- | ------------------------------------------ |
| Is it up?                             | [Health](#health)                          |
| Is it slow, busy or failing?          | [Metrics](#metrics)                        |
| What happened to this one request?    | [Logs](#logs), by its request ID           |
| Who changed this?                     | [Audit log](audit-logging-architecture.md) |
| Is someone attacking an organization? | [Security alerts](#security-alerts)        |

## Logs

One JSON object per line on standard output, written by Pino. In development they are printed for people. `LOG_LEVEL` sets the level.

Every line has `time`, `level`, `service`, `environment` and `msg`. Lines of a request add its method, path, status, duration, `req.id`, and `traceId` when the caller sent a W3C `traceparent` header.

**Request IDs.** The API takes over a well-formed `X-Request-Id` or creates one, returns it in the same header and in error bodies, and stores it with audit events.

**What is never logged:** headers, bodies and query strings. The log uses a list of what is allowed, not of what is hidden. Tokens in paths are replaced, and of errors only type, message, code and stack are kept. See the [decision](architecture.md#decisions).

## Metrics

Set `METRICS_PORT` to serve metrics for Prometheus at `/metrics`, on a port of its own. Without it there are none.

**Do not expose this port to the internet.** It has no authentication, and tells how busy the installation is and how often sign-ins fail. It listens on `127.0.0.1` unless `METRICS_HOST` says otherwise. If the port is taken, the API logs an error and works without metrics.

| Metric                                          | Labels                         | Tells                                                     |
| ----------------------------------------------- | ------------------------------ | --------------------------------------------------------- |
| `identityhub_http_request_duration_seconds`     | `method`, `route`, `status`    | Requests, errors and latency                              |
| `identityhub_database_query_duration_seconds`   |                                | Speed of PostgreSQL                                       |
| `identityhub_audit_events_total`                | `event`, `category`, `outcome` | Sign-ins, tokens, single sign-on, second factors, changes |
| `identityhub_audit_event_failures_total`        |                                | Refusals that could not be recorded                       |
| `identityhub_security_alerts_total`             | `rule`, `severity`             | Alerts raised                                             |
| `identityhub_job_runs_total`                    | `job`, `result`                | Whether background jobs work                              |
| `identityhub_dependency_up`                     | `dependency`                   | Whether PostgreSQL and Redis answer now                   |
| `identityhub_process_…`, `identityhub_nodejs_…` |                                | Memory, CPU, event loop                                   |

**Labels never name a person or tenant.** Every label has a small, fixed set of values. `route` is the documented path, such as `/api/v1/organizations/{organizationId}`, and `other` for anything else, so that a caller cannot create new time series. Status 499 means that the client left before the answer.

Useful to be woken up for:

```
# More than 1% of requests fail
sum(rate(identityhub_http_request_duration_seconds_count{status=~"5.."}[5m]))
  / sum(rate(identityhub_http_request_duration_seconds_count[5m])) > 0.01

# A refusal could not be recorded
increase(identityhub_audit_event_failures_total[5m]) > 0

# Alert detection does not run
increase(identityhub_job_runs_total{job="security-alerts",result="success"}[10m]) == 0
```

These are starting points. Adjust the numbers to your traffic.

## Tracing

There is no OpenTelemetry. The API is one process with one database and one cache. Request logs, the duration of queries and the shared request ID answer the questions that traces would, without instrumenting every call. The `traceId` in the log connects a request to traces that a proxy or client began. Add OpenTelemetry when a request passes through several services of our own.

## Health

| Endpoint                  | Answers                                      | Use for               |
| ------------------------- | -------------------------------------------- | --------------------- |
| `/health`, `/health/live` | 200 while the process works                  | Restarting it         |
| `/health/ready`           | 200, or 503 when PostgreSQL or Redis is down | Sending traffic to it |

They are public and name the dependency only as `up` or `down`, without addresses, versions or errors. Those are in the log. Do not restart on `/health/ready`: a new process does not repair the database.

## Security alerts

A job looks through the audit events every 30 seconds and applies fixed rules. An alert is raised when enough events about the same subject fall into 15 minutes:

| Rule                       | Events                                            | Counted by  | From | Severity |
| -------------------------- | ------------------------------------------------- | ----------- | ---- | -------- |
| `account-sign-in-failures` | Failed sign-ins                                   | Account     | 10   | Warning  |
| `address-sign-in-failures` | Failed sign-ins                                   | IP address  | 30   | Warning  |
| `second-factor-failures`   | Wrong codes                                       | Account     | 5    | Critical |
| `refresh-token-reuse`      | A refresh token used twice                        | Session     | 1    | Critical |
| `authorization-code-reuse` | A code used twice                                 | Application | 1    | Critical |
| `denied-changes`           | Changes refused to a member                       | Member      | 5    | Warning  |
| `invalid-oauth-requests`   | Refused requests, codes and client authentication | Application | 20   | Warning  |
| `sso-failures`             | Failed sign-ins at an identity provider           | Connection  | 10   | Warning  |

The numbers are in `alert-rules.js`. There is no machine learning and no score. Every alert can be explained by its rule, and checked in the audit log, to which it links.

**How it behaves**

- There is one unresolved alert for each rule and subject. More events raise its count instead of creating another.
- Resolving it draws a line: only later events can raise a new one.
- An advisory lock in PostgreSQL lets only one instance look at a time.
- **An alert cannot cause an alert.** Raising one is an audit event itself, and a test makes sure that no rule counts those.
- Alerts change nothing. Blocking is the task of the [rate limits](authentication-architecture.md#rate-limits), which work at once.

**Who sees them:** members with `security-alerts:read`, in the dashboard and at `GET /security-alerts`. Acknowledging and resolving need `security-alerts:manage`. Owner, admin and security admin have both.

**Alerts about administrators' own accounts** belong to no organization, because such an account can be in several. They appear only in the log and in `identityhub_security_alerts_total`. Watch that metric.

**There is no email or webhook for alerts**, since IdentityHub can send neither yet. Use the metric to notify someone.

## Configuration

| Variable                 | Default     | Purpose                                     |
| ------------------------ | ----------- | ------------------------------------------- |
| `LOG_LEVEL`              | `info`      | `fatal` to `trace`, or `silent`             |
| `METRICS_PORT`           | None        | Port for Prometheus. Without it, no metrics |
| `METRICS_HOST`           | `127.0.0.1` | Address that it listens on                  |
| `ALERT_INTERVAL_SECONDS` | `30`        | How often to look for alerts, from 5 to 600 |

To try it: set `METRICS_PORT=9464` in `apps/api/.env`, start the API, and run `curl http://127.0.0.1:9464/metrics`.

## Limitations

- **Metrics belong to one process.** Prometheus has to read every instance.
- **Rules cannot be changed for one organization**, and slow attacks below the numbers raise nothing.
- **Logs go to standard output only.** Collecting and keeping them is up to the platform.
