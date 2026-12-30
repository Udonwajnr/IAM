# Claude Code skills

Project skills live in `.claude/skills/<name>/SKILL.md`. Claude Code finds them automatically when it is started in this repository. Claude loads one when a task matches its description, and you can load one yourself by typing `/<name>`.

| Skill                    | Purpose                                                             | Use when                                                    |
| ------------------------ | ------------------------------------------------------------------- | ----------------------------------------------------------- |
| `identityhub-ui`         | Visual identity, interface patterns for IAM, copy and accessibility | Changing anything a person sees                             |
| `frontend-engineering`   | Next.js and React structure, data handling and browser security     | Writing code in `apps/web`                                  |
| `backend-architecture`   | Module structure, tenant isolation, Prisma, Redis, errors, logging  | Writing code in `apps/api`                                  |
| `iam-security`           | Credentials, sessions, MFA, authorization, abuse resistance, audit  | Touching authentication, access decisions or sensitive data |
| `oauth-oidc-engineering` | Protocol requirements, with the specification for each              | Building or consuming OAuth 2.0 or OpenID Connect           |
| `api-design`             | Paths, status codes, response and error shapes, compatibility       | Adding or changing an endpoint                              |
| `testing-engineering`    | Test levels, required security tests, completion checks             | Writing tests or finishing a phase                          |
| `code-review`            | Review process, checklist, severity and reporting                   | Reviewing a change                                          |

## How they fit together

Most work needs more than one. A sign-in endpoint uses `backend-architecture`, `api-design`, `iam-security` and `testing-engineering`. A consent page uses `identityhub-ui`, `frontend-engineering` and `oauth-oidc-engineering`.

If two disagree, the stricter security requirement wins. For OAuth and OIDC endpoints, the specification takes precedence over `api-design`.

The official `frontend-design` plugin covers the general design process. `identityhub-ui` records the decisions made for this product and takes precedence.

Claude Code also ships its own `code-review` command. The project skill of the same name holds this repository's checklist.

## Keeping them useful

- Update a skill in the same change that alters a convention it describes.
- Record a mistake that is likely to recur under "Common mistakes".
- Leave out general knowledge and anything ESLint, Prettier or a test already enforces.
- Create a new skill only for a distinct area with its own rules.
