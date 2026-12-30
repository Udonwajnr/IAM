---
name: identityhub-ui
description: IdentityHub's visual identity and interface patterns. Use when creating or changing anything a person sees in apps/web, including pages, components, styling, copy, empty states and error messages. Pair it with the frontend-design plugin skill for new visual work.
---

# IdentityHub UI

This skill holds the decisions already made for this product. The `frontend-design` plugin skill covers the general design process. Where they conflict, this file wins.

## Who it is for

- **Developers** integrating sign-in. They want exact values, copyable identifiers and fast answers.
- **Administrators** managing people and access. They want to know who can do what, and what a change will affect before they make it.
- **End users** signing in. They want to get through quickly and to trust the page.

## Visual identity

The subject is identity documents: passports, certificates, security printing.

| Token          | Value     | Use                                                      |
| -------------- | --------- | -------------------------------------------------------- |
| `paper`        | `#edf3f4` | Page background                                          |
| `ink`          | `#17254a` | Text and primary actions                                 |
| `ink-soft`     | `#46557a` | Secondary text                                           |
| `engrave-teal` | `#187a80` | Focus rings, positive state, first ink of the rosette    |
| `engrave-rose` | `#b03a6c` | Problem and destructive state, second ink of the rosette |

- Tokens live in the `@theme` block of `apps/web/src/app/globals.css`. Add a token there before using a new color. No hex values in components.
- One typeface: Archivo, a variable font with a width axis. Headings are wider (`font-stretch` 112 to 118%), body text is normal width. Hierarchy comes from width, weight and size, not a second family.
- The dashboard has light and dark values for every token, plus `surface`, `sunken`, `line`, `amber` and two chart colors. Check new pairs in both.
- The guilloché rosette (`components/guilloche.jsx`) is the one signature element. Use it on public and sign-in pages. Keep it out of the dashboard, where it would compete with data.
- Content is left-aligned.

### Landing page

`/` is the document under an ultraviolet lamp: near-black, with the teal and rose inks glowing (`data-theme="uv"`). It may be bolder than the rest, and nothing of it belongs in the dashboard.

- Every drawing explains something about the product and comes from the curves in `landing/geometry.js`. No stock illustrations.
- What moves by itself stops with the button in the header and with `prefers-reduced-motion`.
- Claim only what works. No invented customers, numbers or quotes.

### Avoid

- All-caps labels above headings, or a single accented word in a headline.
- Grids of identical rounded cards. Use tables and lists for records, which is what most IAM data is.
- Gradients as decoration. The rosette is the only gradient.
- Scroll-triggered entrances. Motion should answer an action or show a change of state.

## Interface patterns for IAM

- **Destructive actions** name the object and the consequence: "Delete the Billing API client? Apps using it will stop being able to sign users in." The confirm button repeats the verb: "Delete client", not "OK". Require typing the name only when the loss is broad and permanent.
- **Secrets shown once** (client secrets, API keys, recovery codes) need a copy button, a statement that the value cannot be shown again, and an explicit "I have saved it" step. Never put one in a URL, toast, or browser storage.
- **Identifiers** (client IDs, tenant IDs) are shown in full, selectable, with a copy button that confirms.
- **Status** is always text plus color, never color alone.
- **Time** is shown relative ("3 minutes ago") with the exact timestamp and zone available. Audit views show the exact time first.
- **Permissions** describe the effect ("Can invite and remove members") with the machine name secondary.
- **Tenant context** is always visible in the dashboard. Acting in the wrong organization is the costliest mistake an admin can make.

## Authentication screens

- Do not reveal whether an account exists. Use "Email or password is incorrect" and "If an account exists for that address, we have sent a link."
- Allow pasting into every field. Set `autocomplete` correctly: `username`, `current-password`, `new-password`, `one-time-code`, and `username webauthn` for passkey autofill.
- Use one input for a one-time code, not six boxes, with `inputmode="numeric"`.
- Show the organization or application the person is signing in to.
- Keep what the person typed after an error, except passwords and codes.

## Copy

- Sentence case, active voice, plain verbs. An action keeps one name throughout: a "Revoke session" button leads to "Session revoked".
- Say "Sign in" and "Sign out", not "Login" or "Log in". Say "organization" in the interface, even where the code says tenant.
- Errors say what happened and what to do next. No apologies, no codes without an explanation. Offer the request ID for unexpected errors.
- Empty states say what belongs there and offer the action that creates it.

## Accessibility floor (WCAG 2.2 AA)

- Text contrast of at least 4.5:1, and 3:1 for large text and control boundaries. Check any new token pairing.
- Everything works by keyboard with visible focus. Dialogs trap focus and return it on close.
- Every input has a visible label. Errors are linked with `aria-describedby`, and `aria-invalid` is set.
- Asynchronous results are announced through `role="status"`, or `role="alert"` for failures that need attention.
- Targets are at least 24 by 24 CSS pixels. Respect `prefers-reduced-motion`.

## Before finishing

Look at the page in a browser at about 390px and 1440px wide. Check the loading, empty, error and long-content states, not only the ideal one. Then remove anything that does not help the person do their task.
