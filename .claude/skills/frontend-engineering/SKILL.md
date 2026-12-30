---
name: frontend-engineering
description: Engineering conventions for the Next.js app in apps/web. Use when writing or changing React components, routes, data fetching, forms, client state, frontend configuration or web security headers.
---

# Frontend engineering

Stack: Next.js App Router, React 19, Tailwind CSS 4, JavaScript only. Visual decisions belong to `identityhub-ui`.

## Structure

```
apps/web/src/
  app/          Routes, layouts, metadata, global CSS. Keep these thin.
  components/   One directory for each area. `ui/` is the design system.
  hooks/        `useQuery`, `usePagedQuery`, `useAction`, `useFilters`.
  config/       Environment schema, evaluated by next.config.js.
  lib/          Non-visual code: API client, formatting.
apps/web/test/  Tests.
```

- Files are kebab-case. Use `.jsx` when a file contains JSX, `.js` otherwise. Components are PascalCase named exports. Only files where Next.js requires it use a default export.
- Import with `@/` inside the app and `@identityhub/shared` for constants the API also uses.
- A component used by one route may live beside that route. Move it to `components/` on its second use.

## Server and client components

- Components are Server Components by default. Add `'use client'` only for state, effects, event handlers or browser APIs, and put it on the smallest leaf that needs it.
- Props passed from a server to a client component are serialized into the page. Pass the fields the component displays, never a whole user, client or session record.
- Import `server-only` in modules that handle credentials, once such modules exist.
- In Next.js 15 and later, `params`, `searchParams`, `cookies()` and `headers()` are asynchronous and must be awaited.

## Data

- Pages of the dashboard use the `api` from `useOrganization()`, and `account` from `lib/account-api.js`. They add tokens, refresh, step-up and the organization. Components do not build URLs or call `fetch` directly.
- Load with `useQuery` or `usePagedQuery`, change with `useAction`, and keep filters in the address with `useFilters`. Do not add a data library beside them.
- Handle loading, empty, error and success explicitly. Branch on `error.code` from the API, never on `error.message`.
- Cancel requests on unmount with `AbortController`, and ignore results after an abort.
- Do not cache per-user or per-tenant responses in a shared cache. Be explicit with `cache: 'no-store'` for authenticated data.
- Derive values during render. Do not copy props into state or use an effect to compute something.

## Forms

- Use native form elements and validation attributes first, then a Zod schema for the same rules. Server validation is the authority, and field errors it returns are shown beside their fields.
- Prevent double submission by disabling the submit button while pending, and rely on the API for idempotency.

## Security

- **Never store tokens in `localStorage`, `sessionStorage` or readable cookies.** Browser sessions use `HttpOnly`, `Secure`, `SameSite` cookies set by the server.
- Hiding a button is a convenience, not authorization. The API must enforce every rule the interface reflects.
- A layout check does not protect its pages, and Next.js proxy/middleware must not be the only access check. Verify access where data is read.
- Validate redirect targets such as `returnTo` as same-origin relative paths. Reject `//host`, `/\host` and any scheme.
- `dangerouslySetInnerHTML` is not allowed without a reviewed sanitizer. User-supplied URLs (logos, homepages) must be `https:` before use in `href` or `src`.
- Only `NEXT_PUBLIC_` values reach the browser. They are public by definition.
- Framing is denied in `next.config.js`. Do not relax it for authentication or consent pages.

## Configuration

Add a variable in four places: `src/config/env.js`, `.env.example`, `next.config.js` if the browser needs it, and the `env` list in `turbo.json` if it affects the build. Skipping the last one makes Turborepo serve a stale cached build.

## Dependencies

Prefer the platform and React before adding a library. A new package needs a present use, active maintenance and an acceptable client bundle cost.

## Testing

See `testing-engineering`. `test/support` has the frame of the dashboard and a `fetch` that fails on requests it does not know. Query by role and accessible name. Test what a person can observe, not state or class names.

## Common mistakes

- Marking a whole page `'use client'` for one button.
- Reading `window` or the current time during render, which causes hydration mismatches.
- Building Tailwind class names dynamically (`bg-${color}`). Tailwind only finds complete strings, so map states to full class names.
- Adding `tailwind.config.js`. Tailwind 4 is configured in CSS.
- Adding a `.ts` or `.tsx` file, which makes Next.js generate TypeScript configuration.
