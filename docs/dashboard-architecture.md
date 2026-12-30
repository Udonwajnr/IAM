# Dashboard and web app

How `apps/web` is built: the management dashboard, the sign-in pages and the landing page.

**The interface decides nothing about access.** It hides what the API would refuse, and the API checks every request again. The web app has no database access and holds no secret.

## Structure

```
apps/web/src/
  app/                  Routes. Each file only names the page component
  components/
    ui/                 Design system: buttons, fields, dialogs, tables, states
    dashboard/          Frame, session, organization, navigation, command menu
    overview/ applications/ end-users/ members/ organization/ roles/
    security/ audit/ developers/ account/     One directory for each area
    sign-in/ authorize/ Signing in to the dashboard, and to applications
    landing/            The public front page
  hooks/                useQuery, usePagedQuery, useAction, useFilters
  lib/                  API client, session, formatting
```

### Pages

| Path                                                                                     | Shows                                                                |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `/`                                                                                      | [Landing page](#landing-page)                                        |
| `/sign-in`, `/invitations/accept`                                                        | For people who manage IdentityHub                                    |
| `/authorize`                                                                             | For end users of an application. See [OAuth](oauth2-architecture.md) |
| `/dashboard`                                                                             | Numbers, sign-ins per day, warnings and recent activity              |
| `/dashboard/applications`, `/new`, `/{id}` and its tabs                                  | Client settings, scopes, roles, activity, secret                     |
| `/dashboard/users`, `/{id}`                                                              | End users: profile, sessions, roles, consents, activity              |
| `/dashboard/members`, `/{id}`, `/dashboard/roles`                                        | Members, invitations and roles                                       |
| `/dashboard/audit-logs`                                                                  | The [audit log](audit-logging-architecture.md)                       |
| `/dashboard/security/alerts`, `/authentication`, `/mfa`, `/sso`, `/domains`, `/policies` | Security settings                                                    |
| `/dashboard/developers/credentials`, `/oauth`, `/scopes`, `/activity`, `/docs`           | [Developer console](#developer-console)                              |
| `/dashboard/organization`, `/dashboard/account`                                          | Settings of the organization, and one's own account                  |

**End users and members are different people** and never share a page. "End users" sign in to applications. "Members" manage IdentityHub.

## Session

```mermaid
sequenceDiagram
    participant T as Tab
    participant A as API
    T->>A: POST /auth/refresh, with the HttpOnly cookie
    A-->>T: Access token, 15 minutes, kept in memory
    T->>A: Requests with the access token
    A-->>T: 401, when the token is no longer good
    T->>A: Refresh once, then the same request again
    A-->>T: 403 STEP_UP_REQUIRED, for sensitive changes
    T->>T: Dialog asks for a code or password, then the same request again
```

- **The access token is only in the memory of the tab.** The refresh token is in a cookie that scripts cannot read. Nothing secret is in browser storage.
- **Refresh tokens work once**, so two refreshes at the same time would look like theft and end the session. Within a tab there is only one at a time. Between tabs, the Web Locks API makes them wait for each other.
- **A reload during a refresh** could lose the new cookie. The request therefore outlives the page, and the next page waits up to 3 seconds for it. Only the time of the refresh is stored for this.
- **Another account in another tab** reloads the page, so that nothing of one person is shown to the next.
- **An unreachable API is not a sign-out.** The page says so and offers to try again.

### Protecting pages

The frame of the dashboard shows nothing until a session exists, and otherwise goes to `/sign-in?returnTo=…`. This runs in the browser, because the cookie belongs to the host of the API and never reaches the Next.js server. Pages contain no data of their own, so what is protected is the data, by the API.

`returnTo` accepts only a path of this site. `//other.example`, `/\other.example`, other schemes and control characters lead to the overview instead.

The token of an invitation is behind the `#` of its link, which browsers do not send to any server. It is never put into a query string or storage.

## Organizations

`useOrganization()` gives a page `{ organization, api, can }`. The `api` is bound to that organization, so a page cannot ask for another by mistake.

- The choice is kept for the tab, so two tabs can show two organizations, and the last one is remembered for the next visit. Only its ID is stored.
- An ID that is not among one's memberships is ignored.
- Switching builds everything below the frame anew. No data of the last organization can remain on the page.

`can('members:update')` uses the permissions that the API returned with the membership. It hides navigation, buttons and panels. A page opened by its address without the permission shows what the API answers: "You do not have access to this".

A test compares every permission that the dashboard asks for with the list of the API.

## Talking to the API

Three layers, each the only one that knows its part:

| File                                        | Knows                                                                 |
| ------------------------------------------- | --------------------------------------------------------------------- |
| `lib/api.js`                                | HTTP: address, JSON, errors as `ApiError` with a `code`               |
| `lib/session.js`                            | Tokens, refreshing, step-up and repeating a request                   |
| `lib/organization-api.js`, `account-api.js` | Paths. IDs are encoded, so one from the address bar stays one segment |

`useQuery` loads, cancels what is no longer needed, and keeps loading, error and data apart. `usePagedQuery` adds pages with cursors and remembers the way back. `useAction` runs a change once and holds its problem. These are about 130 lines, and take the place of a data library, whose shared cache would be a risk between organizations.

**Filters are in the address**, so they survive a reload and can be shared.

**Every list has four states:** loading, an error with the request ID and a way to try again, empty with what belongs there, and data. A field error from the API is shown at its field, and what was typed stays.

**Updates by asking again.** The overview and alerts load again every 60 seconds while the tab is visible. There are no WebSockets: nothing here needs to be known within a second, and a connection for each tab would have to be authenticated and scaled.

## Design system

`identityhub-ui` in `.claude/skills` has the rules. In short: tables and lists for records, few colors with a fixed meaning, and one typeface, Archivo, whose width sets headings apart.

- **Tokens** are in `app/globals.css`. Components use only those, and a test refuses color values in them.
- **Light and dark** are the same tokens with other values, chosen in the account menu: system, light or dark. Sign-in pages stay light, because they are the page of the organization's customers.
- **Radix UI** provides dialogs, menus, tabs, tooltips and messages, since focus and keyboard behavior are hard to get right. **Lucide** provides icons. The chart is plain SVG.
- **Secrets are shown once**, in a dialog that closes only after "I have saved it". Escape and clicks beside it do nothing. Afterwards the secret is gone from the page.
- **Dangerous actions** name the object and the consequence, and the button repeats the verb. Deactivating an end user or organization, or deleting an identity provider, also asks to type which one.

**Responsive.** Below 1024 px the navigation becomes a drawer. Tables drop less important columns, which the details still have, and nothing scrolls sideways but wide tables and code.

**Accessible.** WCAG 2.2 AA is the goal. Everything works by keyboard, dialogs keep the focus and give it back, status is never color alone, and results are announced. The automatic check with axe finds no violation on the pages that were tested. That covers a part of the rules only: nobody has used the dashboard with a screen reader yet.

## Developer console

It shows only what the backend can do.

- **API credentials** are the client IDs and secrets of applications, with their age and last use. There are no API keys for managing IdentityHub, because the API has no such thing.
- **OAuth and OIDC** shows the addresses from the discovery document of the running API.
- **API activity** is the audit log for tokens, OAuth and OpenID Connect.
- **Documentation** has guides whose code uses the real issuer. Tests check the syntax. The sign-in and token examples were run against a server.

## Landing page

`/` presents the product. It shows the engraving of an identity document under an ultraviolet lamp: the same two inks as everywhere else, glowing on black. This look belongs to this page only, under `data-theme="uv"`.

| Part                    | How                                                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Seal                    | A guilloché wound around three rings, drawn by a WebGL shader of our own. The pointer is the lamp                     |
| A sign-in in five steps | SVG and CSS. Shows the real requests of the [authorization code flow](oauth2-architecture.md#authorization-code-flow) |
| Token                   | An encoded ID token. The part that holds a claim is computed, not drawn by hand. It has no signature                  |
| Organizations           | SVG and CSS                                                                                                           |
| Access                  | A pin tumbler lock with the conditions of the API, in its order                                                       |

- There is no animation library, and no picture to load.
- A button pauses everything that moves by itself. With `prefers-reduced-motion` nothing moves.
- When frames are slow, the seal draws fewer lines at a lower resolution, and then stands still. Without WebGL there is an SVG in its place.
- **It claims only what works**, and names what is missing. Change it together with the product.

## Tests

`apps/web/test` runs the real components, with the frame around them, against a `fetch` that answers like the API and fails on any request it does not know. This checks what the interface asks for and shows. **It does not show that the API answers like this.** That is covered by the API's own tests, and was checked by hand in a browser against a running system.

There is no automated browser test in the repository yet.

## Limitations

- **Administrators cannot register**, or reset a forgotten password, in the interface. An operator creates accounts. See [authentication](authentication-architecture.md#current-limitations).
- **There is no email.** In development the invitation link is shown instead.
- **Webhooks, tokens for machines, allowed origins and automatic provisioning** do not exist in the API, so they are not in the interface.
- **Alerts about administrators' own accounts** are [not visible](observability-architecture.md#security-alerts) in the dashboard.
- **The interface is in English only.**
