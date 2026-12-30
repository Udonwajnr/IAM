# IdentityHub

A production-grade Identity and Access Management platform, built in phases. Read [docs/development-guide.md](docs/development-guide.md) before starting a phase.

## Rules

- **JavaScript only.** Never add `.ts`, `.tsx` or `tsconfig` files.
- **One phase at a time.** Implement only what the current phase asks for, then stop and wait for approval.
- **Verify before claiming.** Report what was actually run, and what was not.
- **No hardcoded secrets.** Configuration is validated in each app's `src/config/env.js`.
- Install a dependency only when it is needed now, in the workspace that uses it.
- Keep `prisma`, `@prisma/client` and `@prisma/adapter-pg` on the same exact 7.x version.

## Skills

Load the matching project skill before working in its area:

| Work                                                 | Skill                    |
| ---------------------------------------------------- | ------------------------ |
| Anything visible in the web app                      | `identityhub-ui`         |
| Next.js and React code                               | `frontend-engineering`   |
| Express, Prisma, Redis                               | `backend-architecture`   |
| Credentials, sessions, authorization, tenancy, audit | `iam-security`           |
| OAuth 2.0 and OpenID Connect                         | `oauth-oidc-engineering` |
| Endpoints and response shapes                        | `api-design`             |
| Tests                                                | `testing-engineering`    |
| Reviewing a change, including your own               | `code-review`            |

## Commands

Run from the repository root:

- `npm run dev`: start PostgreSQL, Redis, the API (port 4000) and the web app (port 3000)
- `npm test`: unit tests, no services needed
- `npm run test:integration`: needs `npm run infra:up`
- `npm run db:deploy`: apply migrations; `npm run db:migrate -- --name <name>`: create one
- `npm run lint`, `npm run format:check`, `npm run build`
