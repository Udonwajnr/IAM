# IdentityHub

IdentityHub is an Identity and Access Management (IAM) platform: a central service that other applications use to sign people in and decide what they can access. It is similar in concept to Auth0, WorkOS and Keycloak.

![The IdentityHub landing page: the headline "Know who is asking." beside a seal drawn from fine teal and rose lines, like the security printing in a passport](docs/images/landing.webp)

| The dashboard                                                                                                                              | An application and its OAuth settings                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| ![Overview page with counts of end users, sessions, applications and alerts, and a chart of sign-ins](docs/images/dashboard-overview.webp) | ![Application page with the client ID, issuer, redirect URI and client secret controls](docs/images/dashboard-application.webp) |
| **The audit log**                                                                                                                          | **Security alerts, in the dark theme**                                                                                          |
| ![Audit log with filters and a table of events, among them failed sign-ins](docs/images/dashboard-audit-log.webp)                          | ![A resolved alert about repeated failed sign-ins to one account](docs/images/dashboard-alerts-dark.webp)                       |

The screenshots show sample data from a local run.

**Status:** organizations, members, invitations and end users can be managed through the API. Administrators and end users sign in with a password, stay signed in through rotating refresh tokens, and can see and end their sessions. Roles and permissions decide what administrators may do in IdentityHub, and what end users may do in each application. Policies can limit some of these permissions by attributes of the person, the resource and the time. Applications can use IdentityHub as an OAuth 2.0 authorization server, with the authorization code flow and PKCE. As an OpenID Connect provider it also tells them who signed in. Organizations can connect their own identity provider for single sign-on, and require a second factor from an authenticator app. Administrators do all of this in a web dashboard, which also has the audit log, security alerts and guides for developers.

## Technologies

| Area           | Tools                                                               |
| -------------- | ------------------------------------------------------------------- |
| Monorepo       | Turborepo, npm workspaces                                           |
| API            | Node.js, Express 5, Zod, Prisma 7, Pino, Prometheus metrics, Helmet |
| Web            | Next.js (App Router), React, Tailwind CSS 4, Radix UI               |
| Data           | PostgreSQL 17, Redis 8                                              |
| Testing        | Jest, Supertest, React Testing Library                              |
| Infrastructure | Docker Compose                                                      |
| Code quality   | ESLint, Prettier                                                    |

The codebase is JavaScript only, using ES Modules.

## Repository structure

```
apps/
  api/                 Express API
    prisma/            Prisma schema and migrations
    src/
      app.js           Builds the Express application
      server.js        Starts it and handles shutdown
      cli/             Commands for operators
      config/          Environment validation
      infrastructure/  PostgreSQL and Redis clients
      lib/             Helpers
      middleware/      Logging, 404 and error handling
      modules/         Features, one directory each
    test/              Unit and integration tests
  web/                 Next.js application
    src/
      app/             Routes and layout
      components/      Design system, and one directory for each area
      config/          Environment validation
      hooks/           Loading data, changes, filters
      lib/             API client and session
    test/
packages/
  shared/              Constants shared by the API and web app
infrastructure/
  docker/              Docker Compose file
docs/                  Architecture and development guides
scripts/               Repository scripts
.claude/skills/        Project skills for Claude Code
```

## Prerequisites

- Node.js 22.13 or later, with npm 10 or later
- Docker with Docker Compose

## Installation

```
npm install
npm run setup:env
npm run infra:up
npm run db:deploy
```

`setup:env` creates the three `.env` files below with random local passwords and signing keys. It changes nothing if any of them already exist. `db:deploy` creates the database tables, and is needed again whenever new migrations arrive.

Then create the first administrator. The password is asked for, and needs at least 15 characters:

```
npm run user:create -- --email you@example.com --name "Your Name" --email-verified
```

There is no public registration for administrators. `npm run user:set-password -- --email you@example.com` replaces a password. `user:suspend`, `user:reactivate` and `user:reset-mfa` take the same option. The last removes a lost [second factor](docs/mfa-architecture.md#when-everything-is-lost). All but `user:reactivate` end every session of the account.

### After upgrading from an earlier phase

`setup:env` does not change existing files. Add `ACCESS_TOKEN_ISSUER`, `ACCESS_TOKEN_PRIVATE_KEY`, `ID_TOKEN_PRIVATE_KEY` and `SECRET_ENCRYPTION_KEY`, whichever are missing, to `apps/api/.env`, then run `npm run db:deploy`. `npm run keys:generate` prints new keys. The API does not start without `ID_TOKEN_PRIVATE_KEY` since Phase 9, and without `SECRET_ENCRYPTION_KEY` since Phase 10. Phase 11 needs no new variable. Phase 12 needs none either, but **stop the API before `db:deploy`**: earlier versions cannot write to the extended audit log. After Phase 5 everyone signs in again, because older access tokens name no session. After Phase 8, existing applications need redirect URIs and grant types before they can use OAuth.

## Environment configuration

| File            | Used by        | Example                 |
| --------------- | -------------- | ----------------------- |
| `.env`          | Docker Compose | `.env.example`          |
| `apps/api/.env` | API            | `apps/api/.env.example` |
| `apps/web/.env` | Web app        | `apps/web/.env.example` |

**API**

| Variable                              | Required | Default       | Purpose                                                                                                  |
| ------------------------------------- | -------- | ------------- | -------------------------------------------------------------------------------------------------------- |
| `ACCESS_TOKEN_ISSUER`                 | Yes      |               | Public origin of the API, written into tokens. `https` in production                                     |
| `ACCESS_TOKEN_PRIVATE_KEY`            | Yes      |               | **Secret.** Signs access tokens                                                                          |
| `ID_TOKEN_PRIVATE_KEY`                | Yes      |               | **Secret.** Signs ID tokens. RSA                                                                         |
| `CORS_ORIGINS`                        | Yes      |               | Comma-separated browser origins that may call it                                                         |
| `DATABASE_URL`                        | Yes      |               | PostgreSQL connection                                                                                    |
| `WEB_APP_URL`                         | Yes      |               | Origin of the web app. Used in links, and as the only page that may sign people in for OAuth             |
| `REDIS_URL`                           | Yes      |               | Redis connection                                                                                         |
| `SECRET_ENCRYPTION_KEY`               | Yes      |               | **Secret.** Encrypts secrets of identity providers and authenticator apps in the database                |
| `NODE_ENV`                            | No       | `development` | `development`, `test` or `production`                                                                    |
| `HOST`                                | No       | `127.0.0.1`   | Address to listen on. Use `0.0.0.0` in containers                                                        |
| `PORT`                                | No       | `4000`        | Port to listen on                                                                                        |
| `EXPOSE_INVITATION_URLS`              | No       | `false`       | Development only. Returns invitation links from the API instead of sending them                          |
| `ACCESS_TOKEN_ADDITIONAL_PUBLIC_KEYS` | No       |               | Used only while replacing the signing key                                                                |
| `ACCESS_TOKEN_TTL_SECONDS`            | No       | `900`         | Lifetime of an access token, up to 3600                                                                  |
| `ID_TOKEN_ADDITIONAL_PUBLIC_KEYS`     | No       |               | Used only while replacing the key for ID tokens                                                          |
| `ID_TOKEN_TTL_SECONDS`                | No       | `300`         | Lifetime of an ID token, up to 3600                                                                      |
| `SECRET_ENCRYPTION_PREVIOUS_KEYS`     | No       |               | Used only while replacing that key. Then run `npm run secrets:reencrypt`                                 |
| `SSO_ALLOW_LOCAL_PROVIDERS`           | No       | `false`       | Development only. Allows identity providers on `http` and private addresses                              |
| `SESSION_IDLE_SECONDS`                | No       | `3600`        | How long an administrator's session lasts without a refresh                                              |
| `SESSION_ABSOLUTE_SECONDS`            | No       | `43200`       | How long it lasts at most                                                                                |
| `END_USER_SESSION_IDLE_SECONDS`       | No       | `604800`      | The same for end users, without a refresh                                                                |
| `END_USER_SESSION_ABSOLUTE_SECONDS`   | No       | `2592000`     | The same for end users, at most                                                                          |
| `BROWSER_SESSION_SECONDS`             | No       | `43200`       | How long a sign-in on the page for OAuth lasts                                                           |
| `MFA_RECOVERY_CODE_COUNT`             | No       | `10`          | How many recovery codes people get with a second factor, from 5 to 20                                    |
| `PASSWORD_MIN_LENGTH`                 | No       | `15`          | For new passwords                                                                                        |
| `TRUST_PROXY_HOPS`                    | No       | `0`           | Number of reverse proxies in front of the API                                                            |
| `LOG_LEVEL`                           | No       | `info`        | Pino log level                                                                                           |
| `METRICS_PORT`                        | No       |               | Port for [Prometheus metrics](docs/observability-architecture.md#metrics). None without it. Never public |
| `METRICS_HOST`                        | No       | `127.0.0.1`   | Address that it listens on                                                                               |
| `ALERT_INTERVAL_SECONDS`              | No       | `30`          | How often to look for security alerts                                                                    |
| `SHUTDOWN_TIMEOUT_MS`                 | No       | `10000`       | Time allowed for requests to finish on shutdown                                                          |

**Web**

| Variable              | Required | Default                 | Purpose                                                   |
| --------------------- | -------- | ----------------------- | --------------------------------------------------------- |
| `NEXT_PUBLIC_API_URL` | No       | `http://localhost:4000` | API address. Embedded in the browser bundle at build time |

Both applications refuse to start with invalid configuration, and name the variables at fault.

PostgreSQL applies its password only when its volume is first created. If you change `POSTGRES_PASSWORD` later, change it inside the database too.

## Running

Start everything (PostgreSQL, Redis, API and web app):

```
npm run dev
```

Then open <http://localhost:3000>, and sign in with the administrator from the installation. Press Ctrl+C to stop the applications. The databases keep running until `npm run infra:down`.

Or run the parts separately:

| Command                | Runs                                      |
| ---------------------- | ----------------------------------------- |
| `npm run infra:up`     | PostgreSQL and Redis, waits until healthy |
| `npm run infra:status` | Container status                          |
| `npm run infra:logs`   | Container logs                            |
| `npm run infra:down`   | Stops the containers and keeps the data   |
| `npm run dev:api`      | API only                                  |
| `npm run dev:web`      | Web app only                              |
| `npm run dev:apps`     | Both applications, without the containers |

### Database

| Command                               | Purpose                                     |
| ------------------------------------- | ------------------------------------------- |
| `npm run db:deploy`                   | Apply pending migrations                    |
| `npm run db:status`                   | Show which migrations are applied           |
| `npm run db:migrate -- --name <name>` | Create a migration after editing the schema |

### Health checks

```
curl http://localhost:4000/health         # the API process is working
curl http://localhost:4000/health/ready   # PostgreSQL and Redis are reachable
```

`/health/ready` returns 503 and names the dependency when one is unavailable.

## Tests and code quality

| Command                    | Purpose                                                                            |
| -------------------------- | ---------------------------------------------------------------------------------- |
| `npm test`                 | Unit and component tests. No services or `.env` needed                             |
| `npm run test:integration` | Tests against real PostgreSQL and Redis, in a temporary database. Needs `infra:up` |
| `npm run lint`             | ESLint                                                                             |
| `npm run format:check`     | Prettier check. `npm run format` fixes                                             |
| `npm run build`            | Production build of the web app. Downloads a font from Google                      |

## Documentation

- [Architecture](docs/architecture.md)
- API reference: <http://localhost:4000/api/docs>, or `/api/openapi.json`, while the API runs
- [Identity architecture](docs/identity-architecture.md): administrators and end users
- [Authentication architecture](docs/authentication-architecture.md): sign-in, passwords and access tokens
- [Authorization architecture](docs/authorization-architecture.md): roles, permissions and how access is decided
- [ABAC architecture](docs/abac-architecture.md): policies that limit permissions, their conditions and evaluation
- [Session and token management](docs/session-and-token-management.md): staying signed in, signing out and revocation
- [OAuth 2.0 architecture](docs/oauth2-architecture.md): clients, authorization codes, consent, scopes and tokens
- [OpenID Connect architecture](docs/oidc-architecture.md): ID tokens, discovery, signing keys, subject identifiers and UserInfo
- [Enterprise single sign-on](docs/sso-architecture.md): identity providers, domains, linking and requiring it
- [Multi-factor authentication](docs/mfa-architecture.md): authenticator apps, recovery codes, policies, step-up and account recovery
- [Audit logging](docs/audit-logging-architecture.md): what is recorded, reading and exporting it, and what it proves
- [Observability](docs/observability-architecture.md): logs, metrics, health and security alerts
- [Dashboard and web app](docs/dashboard-architecture.md): pages, session, design system, developer console, landing page
- [Organization management](docs/organization-management.md)
- [Database architecture](docs/database-architecture.md)
- [Development guide](docs/development-guide.md)
- [Claude Code skills](docs/claude-skills.md)
