---
name: code-review
description: IdentityHub's review checklist. Use when reviewing a change, diff, branch or pull request in this repository, or when checking your own work before reporting a phase as complete.
---

# Code review

Look for what would hurt users or customers first, then what would make the code hard to change. Formatting belongs to Prettier and ESLint.

## Process

1. Read the phase requirements or description, so you know what the change should do and what is out of scope.
2. Read the whole diff, then the surrounding code it depends on. Most serious defects sit where new code meets old assumptions.
3. Follow untrusted input from the request to where it is used.
4. Try to break it: missing, empty, huge, repeated, concurrent, another tenant, a dependency that is down.
5. Confirm each finding by reading the code path or running it. Drop anything you cannot support, or label it a question.
6. Run lint, format check, tests and build.

## Checklist

### Security (details in `iam-security` and `oauth-oidc-engineering`)

- [ ] Every new route authenticates and authorizes, or is deliberately public.
- [ ] Every query on tenant-owned data filters by a tenant ID from the authenticated context.
- [ ] Administrative users and end users stay separate: no shared sessions, tokens or lookups by email.
- [ ] Input is validated with bounded, strict schemas, and `req.body` is never passed to Prisma.
- [ ] No secret reaches logs, errors, URLs, responses, browser storage or git.
- [ ] Secrets are random, hashed at rest and compared in constant time.
- [ ] One-time values are consumed atomically.
- [ ] Responses do not reveal whether an account or another tenant's object exists.
- [ ] Redirect targets and server-side fetches are validated.

### Correctness

- [ ] Requirements are met, with nothing from later phases added.
- [ ] Failure paths work, and partial failure leaves consistent data.
- [ ] Races are handled by constraints, conditional updates or transactions.
- [ ] Promises are awaited, and resources are closed on shutdown.

### Data

- [ ] Migrations are backward compatible, and the SQL has been read.
- [ ] New query patterns have indexes. No query runs inside a loop.
- [ ] Lists are paginated.

### API (details in `api-design`)

- [ ] Status codes, error shape and naming follow the conventions.
- [ ] No unintended breaking change.
- [ ] Responses are built by an explicit mapper.

### Frontend (details in `frontend-engineering` and `identityhub-ui`)

- [ ] Client components are as small as possible and receive only displayed fields.
- [ ] Loading, empty and error states exist. Keyboard and labels work.

### Maintainability

- [ ] Code sits in the right layer, and names say what things are.
- [ ] No abstraction without a second use, dead code, or comment that repeats the code.
- [ ] No TypeScript files.
- [ ] New dependencies are needed now, maintained, and in the correct workspace.
- [ ] New environment variables are validated, in `.env.example` and in `turbo.json`.
- [ ] Tests would fail if the behavior broke, including refusals. Documentation matches.

## Severity

- **Blocker:** exploitable flaw, cross-tenant access, data loss, exposed secret, or a requirement not met.
- **Major:** wrong behavior in a realistic case, missing test for a security control, breaking API change.
- **Minor:** maintainability or clarity problem worth fixing soon.

Leave out personal preference.

## Reporting

List findings by severity. Each has a file and line, what goes wrong with a concrete triggering case, and a suggested fix. Say what you ran and what you did not check. If nothing is wrong, say so plainly and do not invent findings.

When reviewing your own work, reread it as if someone else wrote it. Fix blockers and majors before reporting completion, and state any minor issue you leave.

## Common mistakes

- Approving because tests pass, without asking what they do not cover.
- Reviewing only changed lines and missing the caller they break.
- Reporting many small points and burying the serious one.
- Claiming a vulnerability without a path from untrusted input to impact.
