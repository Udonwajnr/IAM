# Development guide

How Claude Code, and anyone else, should approach a phase of IdentityHub.

## Phases

Each phase has its own written requirements and ends with an approval. Work on the current phase only. If a later phase will need something, mention it in the report instead of building it.

| Phase | Scope                                                     | Status            |
| ----- | --------------------------------------------------------- | ----------------- |
| 0     | Repository, tooling, running applications, project skills | Complete          |
| 1     | Database schema and multi-tenancy                         | Complete          |
| 2     | Organizations, members and invitations                    | Complete          |
| 3     | End users, separated from administrative users            | Complete          |
| 4     | Signing in with a password, access tokens                 | Complete          |
| 5     | Sessions and token lifecycle                              | Complete          |
| 6     | Roles and permissions of members and end users            | Complete          |
| 7     | Policies that limit permissions by attributes             | Complete          |
| 8     | OAuth 2.0 authorization server                            | Complete          |
| 9     | OpenID Connect provider                                   | Complete          |
| 10    | Enterprise single sign-on through identity providers      | Complete          |
| 11    | Second factor, step-up and account recovery               | Complete          |
| 12    | Audit log, metrics and security alerts                    | Awaiting approval |
| 13    | Dashboard, developer console and landing page             | Awaiting approval |

## Working through a phase

1. **Read** the requirements, `CLAUDE.md`, and the skills that apply. Read the existing code in the affected area.
2. **Resolve ambiguity.** Ask when the answer changes the data model, a security property or a public contract. Otherwise choose the simplest sound option and record it in the report.
3. **Design the risky parts first:** data model and constraints, API contract, who may do what, and what happens on failure. For security-sensitive work, list the attacks to defend against. They become tests.
4. **Build in vertical slices.** Schema, service, route and tests for one capability, working, before the next.
5. **Review** your own diff with the `code-review` skill.
6. **Verify** with the commands below, and by using the running application.
7. **Report and stop.**

## Verification

```
npm run lint
npm run format:check
npm test
npm run infra:up
npm run test:integration
npm run build
```

## Report

- What was built, and the decisions that were not obvious.
- Dependencies added, and why.
- Commands run with their real results.
- Known issues, limits and anything not verified.

## Definition of done

- Every requirement is met, or its absence is stated.
- New behavior has tests, including the refusals listed in `testing-engineering`.
- No placeholder code, broken scripts or unexplained warnings remain.
- Environment examples, README, docs and skills match the code.

## Adding dependencies

Install into the workspace that uses the package, from the root:

```
npm install <package> --workspace @identityhub/api
```

Before adding one, check that the platform or an installed package does not already do it, that it is maintained, that its peer ranges match, and what `npm audit` says. Commit `package-lock.json` with the change.

## Git

Commit in small steps that each leave the repository working. Commit or push only when asked. Never commit a `.env` file or key.
