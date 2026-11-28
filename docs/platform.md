# Platform reference

The infrastructure every part of Fatxi Store is built on: accounts and sign-in, permissions, settings,
notifications, security, files, audit, migrations, the module system and the component library.
It came from the "Foundation" starter the project was created from, so it contains no shop logic —
for that see the [business guide](business-guide.md). Start with the [README](../README.md).

**Stack:** React 19 · Vite · Tailwind CSS 4 · Motion — Express 5 · MongoDB (Mongoose) · zod. JavaScript (ES modules) with gradual, check-only TypeScript.

---

## Contents

1. [What's included](#whats-included)
2. [Project structure](#project-structure)
3. [Configuration](#configuration)
4. [Writing a module](#writing-a-module)
5. [Extension points](#extension-points)
6. [Authentication & security](#authentication--security)
7. [Notifications](#notifications)
8. [Files & storage](#files--storage)
9. [Database & migrations](#database--migrations)
10. [Design system & components](#design-system--components)
11. [API reference](#api-reference)
12. [Testing](#testing)
13. [Production](#production)
14. [Known limitations](#known-limitations)

---

## What's included

| Layer | Provides |
|---|---|
| **Authentication** | Registration (can be closed), login, logout, forgot/reset password, email verification, TOTP two-factor with recovery codes, optional Google sign-in, account lockout, account status (active/suspended) |
| **Authorization** | Roles → permissions map, per-user extra permissions, `requirePermission()` on the server, `can()` + route guards on the client |
| **User & profile** | Generic profile (name, username, bio, phone, location, website), avatar, verified email change (pending until confirmed), password change, data export, account deletion, privacy-filtered profile view of other users |
| **Settings** | General (language, time zone, formats), appearance (theme, accent, density, motion), account, security (2FA, sessions, sign-in history), notifications, privacy, accessibility, data |
| **Notifications** | Category registry, in-app inbox, live updates (SSE), toasts, sound, Do Not Disturb, email delivery, Web Push with device management |
| **Security** | CSRF, strict CSP and security headers, rate limits, input validation, safe errors, secret-redacting logs, audit log |
| **Files** | Storage driver abstraction, file metadata with visibility rules, image validation/re-encoding |
| **Audit** | Event registry, per-user activity history, admin audit log |
| **Admin** | Users (search, roles, suspend), audit log, system status |
| **App shell** | Responsive sidebar + mobile drawer, header, breadcrumbs, footer, ⌘K command palette with pluggable search, error boundaries, loading/empty/error states |
| **Design system** | Tokens, light/dark/system themes, 7 accents, density, motion, accessibility modes, ~40 accessible components |
| **Business modules** | products, sales, purchases, expenses, safekeeping, reports — see the [business guide](business-guide.md) |
| **Optional module: support** (off by default) | Help Center (FAQ + contact form) and a support inbox. Doubles as the smallest reference module. |

## Project structure

```
shared/
  preferences.js           single source of truth for preference options & defaults (API + UI)
back-end/
  app.js, server.js        App factory (used by tests) and process entry
  types.d.ts               type contracts for modules and drivers (checked by npm run typecheck)
  core/                    registry.js (extension points), defaults.js (core categories & audit labels)
  config/                  env (validated), db, mailer, permissions (roles)
  middleware/              auth, security (CSRF/headers/rate limits), validate (zod), upload, error
  models/                  user, session, notification, push subscription, audit log, file
  routes/                  auth, me, users, notifications, files, admin, system (/config, /health)
  services/                sessions, 2FA, one-time codes, privacy, notifications, realtime/, audit, files, storage/, email, serializers
  migrations/              runner + NNN-*.js migrations
  modules/                 business modules (products, sales, …) + the loader (index.js); see conventions.md
  scripts/                 setup, migrate, set-role, create-super-admin, backup, restore-backup, windows/ (MongoDB replica set helper)
  tests/                   core integration tests (always run core-only)
front-end/src/
  config/                  app.js (project identity + public contact), navigation.js (core nav + settings sections)
  providers/               Config, Toast, Auth, Preferences, Notifications
  lib/                     api client, formatting, push, password rules, utils
  hooks/                   useApiQuery, useAction, useNavigation, useHotkey, …
  components/ui/           component library
  components/layout/       app shell, sidebar, palette, notification center, menus, public layout
  features/                auth, home, notifications, profile, settings, admin, legal, system
  modules/                 the matching front-end modules (index.js registry)
  i18n/                    translations: keyed t(), inline tx(), server messages (see translations.md)
```

## Configuration

**Server.** All settings are validated at startup in `back-end/config/env.js`. Invalid or missing required values stop the server with a clear message. Full list with comments: `.env.example`.

| Variable | Default | Purpose |
|---|---|---|
| `APP_NAME`, `APP_URL` | Foundation, :5173 | Name in emails/2FA apps; public URL for email links |
| `JWT_SECRET` | — (required, ≥32 chars) | Signs access tokens; keys one-time-code hashes |
| `ENCRYPTION_KEY` | `JWT_SECRET` | Encrypts 2FA secrets at rest |
| `MONGODB_URI` | in-memory (dev) | Required in production |
| `SMTP_*`, `MAIL_FROM` | console (dev) | Any SMTP provider (`EMAIL`/`EMAIL_PASSWORD` for Gmail also works) |
| `VAPID_PUBLIC_KEY/PRIVATE_KEY` | — | Web Push keys (`npm run setup` generates them) |
| `GOOGLE_CLIENT_ID` | — | Shows "Sign in with Google" |
| `FEATURE_REGISTRATION` | true | Allow new sign-ups |
| `FEATURE_NOTIFICATIONS` | true | Whole notification system (inbox, live updates, push, email alerts) |
| `FEATURE_PUSH` | true | Device push only |
| `MODULES` | *(empty)* | Comma-separated optional modules, e.g. `support`; empty = core only |
| `STORAGE_DRIVER`, `UPLOAD_DIR` | local, uploads | File storage |
| `MIGRATE_ON_START` | true | Apply pending migrations at startup |
| `TRUST_PROXY` | — | Set behind a reverse proxy (e.g. `1`) |
| `RATE_LIMIT_API` | 3000 | General API requests per client IP per 15 min (sign-in endpoints are stricter) |
| `REALTIME_DRIVER` | memory | Live-update bus; `memory` = single instance (see ARCHITECTURE.md §8 to scale out) |
| `SUPPORT_EMAIL` | — | *support module only:* also email contact-form submissions here |

**Client.** The browser reads non-secret settings from `GET /api/config` (flags, providers, enabled modules) — the server is authoritative and the client never guesses: if the config can't be loaded, the app retries and then shows a "can't connect" screen rather than assuming defaults. Front-end code must never contain secrets.

**Enabling, disabling and removing modules**

| Action | Steps |
|---|---|
| Enable | add the id to `MODULES` in `.env` (e.g. `MODULES=support`) and restart |
| Disable | remove it from `MODULES`. Its routes and UI disappear; its data stays in the database |
| Remove | disable it, delete `back-end/modules/<id>/` and `front-end/src/modules/<id>/`, and remove its line from `front-end/src/modules/index.js` |
| Replace | write a module with the same id (the core never imports module internals) |

If `MODULES` names a module whose folder doesn't exist, the server refuses to start and says exactly which entry to fix.

## Writing a module

A module is a back-end folder plus a front-end folder with the same id. `support` is the complete reference.

**Back end:** `back-end/modules/<id>/index.js`

```js
export default {
    id: "orders",
    routes: [{ path: "/orders", router }],                       // mounted at /api/orders
    permissions: { admin: ["orders:manage"], user: ["orders:view"] },
    notificationCategories: [{ id: "orders", label: "Orders", description: "Order updates", defaults: { inApp: true, email: true } }],
    auditActions: { "orders.refund": "Order refunded" },
    hooks: {
        exportData: async (userId) => ({ orders: await Order.find({ user: userId }).lean() }), // added to data export
        userDeleted: (userId) => Order.updateMany({ user: userId }, { $set: { user: null } }),  // on account deletion
    },
};
```

Enable it with `MODULES=orders` (comma-separate several). Put the module's tests next to it (`back-end/modules/orders/*.test.js`, see `support/support.test.js`): `npm test` picks them up, and core tests keep running core-only. A module reads its own settings from `process.env` (as `support` does with `SUPPORT_EMAIL`) rather than adding them to the core schema. In routes, reuse the core building blocks: `requireAuth`, `requirePermission("orders:view")`, `validate({ body: zodSchema })`, `limits.write`, `audit(req, "orders.refund")`, `notifyLater(userId, { category: "orders", title, body, link })`, `saveImage()`, `AppError`.

**Front end:** `front-end/src/modules/<id>/index.jsx`, then add it to `modules/index.js`:

```jsx
export default {
    id: "orders",
    routes: {
        app: [{ path: "orders", element: <Orders />, handle: { crumb: "Orders" }, permission: "orders:view" }],
        public: [],                                            // pages visible signed in or out
    },
    nav: [{ section: "main", to: "/orders", label: "Orders", icon: Package, permission: "orders:view" }],
    userMenu: [],
    notificationIcons: { orders: Package },                     // icons for categories the module registers
    search: async (query) => [{ id, label, icon, to }],         // ⌘K palette results
};
```

Navigation, the palette, breadcrumbs, permissions and the module's on/off state are all handled for you. If the server hasn't enabled a module, its routes show "not found" and its items are hidden.

## Extension points

| Need | Where |
|---|---|
| Notification category | `registerNotificationCategory()` or a module's `notificationCategories` |
| Audit event label | `registerAuditActions()` or `auditActions` |
| Role / permission | `config/permissions.js`, or a module's `permissions` |
| React to account deletion / add to data export | module `hooks` (`userDeleted`, `exportData`) |
| Navigation item | `config/navigation.js` (core) or module `nav` |
| Command palette results | module `search` provider |
| Storage backend | add a driver in `services/storage/` (implements `put`, `stream`, `remove`) |
| Feature flag | add to `env.js` → expose in `routes/system.routes.js` → read with `useConfig().feature()` |
| Language | add it to `LANGUAGES` in `shared/preferences.js`, then add `front-end/src/i18n/locales/<code>/translation.json` and import it in `i18n/index.js` (a test fails if the file is missing) |
| Accent color / preference options | `shared/preferences.js` (API validation and UI follow automatically) |
| Showing users to other users | `toProfileView(target, viewer)` in `services/privacy.service.js` (applies privacy settings) |
| Real-time bus | add a driver in `services/realtime/` (implements `publish`, `subscribe`, `listenerCount`) |
| Schema change | a new file in `back-end/migrations/` |

## Authentication & security

- **Sessions:** a 15-minute access JWT plus a rotating refresh token, both in `httpOnly`, `SameSite=Lax` cookies (`Secure` in production). Each device has a server-side session checked on every request, so "sign out this device" is immediate. Refresh-token **reuse is detected** and revokes the session; a 20-second grace window absorbs legitimate races (two tabs refreshing, a response lost during navigation).
- **Resilience:** only a `401` means "signed out". Transient failures (offline, `429`, `5xx`) during startup are retried, then shown as a retry screen — users are never logged out by a hiccup.
- **CSRF:** double-submit token (`csrf_token` cookie + `X-CSRF-Token` header) on every state-changing request. The API client handles it automatically.
- **Passwords:** bcrypt (cost 12, upgraded on login). Generic errors and dummy hashing prevent account enumeration. 5 failures lock sign-in for 15 minutes.
- **2FA:** TOTP with secrets encrypted at rest (AES-256-GCM), replay protection (each code works once), wrong codes counting toward the account lockout, and 10 single-use hashed recovery codes.
- **Registration:** `FEATURE_REGISTRATION=false` closes sign-up everywhere, including first-time Google sign-in.
- **Email change:** password-confirmed, then a code is sent to the new address; the current address stays active (and is alerted) until the code is entered. Cancel any time.
- **Privacy:** `profileVisibility` (public / members / private), `showEmail` and `activityStatus` are enforced by `toProfileView()` for every viewer except the user themself and staff with `users:view`. Profiles a viewer may not see return 404. Phone numbers are never shown to others.
- **Input:** zod validation on every route (blocks NoSQL operator injection; unknown fields stripped, so no mass assignment). Search input is regex-escaped.
- **Output:** React escapes all rendered text. Only intentional `AppError` messages reach clients; everything else becomes a generic 500 with a request id. Logs redact secrets.
- **Headers:** strict CSP (no inline scripts; the theme bootstrap is an external file), `frame-ancestors 'none'`, HSTS in production, a restrictive Permissions-Policy.
- **Rate limits:** global, sign-in, per-account sensitive actions, code checks and writes.
- **Redirects:** post-login `?next=` and notification deep links are restricted to in-app paths.
- **Dependencies:** `npm run audit:deps`.

## Notifications

`notify(userId, { category, title, body, link, level })` (or the fire-and-forget `notifyLater`) is the single entry point. It checks the category is registered, then fans out to the channels the user enabled for it:

- **In-app:** stored, then pushed live over SSE. Badge, toast, sound and tab title update instantly. Channels listed in a category's `locked` (e.g. in-app security alerts) can't be turned off.
- **Device push:** Web Push via `public/sw.js`. Permission is requested only from the "Enable on this device" button. Duplicates are avoided with per-notification tags, and the OS notification is skipped when the app is focused. Dead subscriptions are cleaned up. Signing out unsubscribes the device. On iOS, push requires "Add to Home Screen".
- **Email:** per category.
- **Do Not Disturb:** suppresses push, sound and toasts in the user's quiet hours (their time zone).

> Live updates go through a pluggable bus (`services/realtime/`, `REALTIME_DRIVER`). The default `memory` driver serves one API instance; ARCHITECTURE.md §8 describes the drop-in Redis driver for several instances.

## Files & storage

- `uploadSingle({ maxBytes, types })` parses one in-memory upload. The MIME check is only a first filter.
- `saveImage(buffer, { owner, purpose, width, height, visibility })` decodes and re-encodes to WebP (rejecting non-images, stripping EXIF/GPS), stores the result under a random key, and creates a `File` record.
- `GET /api/files/:id` serves a file only if `visibility` is `public`, or the requester is the owner or has `files:read-any`. Anything else gets a 404.
- Storage drivers implement `put / stream / remove`. `local` ships by default. A user's files are deleted with their account.

## Database & migrations

Collections: `users`, `sessions`, `notifications`, `push_subscriptions`, `audit_logs` (1-year TTL), `files`, `migrations`, plus module collections. Notifications expire after 90 days, sessions at their expiry.

Schema changes go in `back-end/migrations/NNN-description.js`:

```js
export const description = "Backfill display names";
export async function up(db) { await db.collection("users").updateMany({ displayName: null }, [{ $set: { displayName: "$firstName" } }]); }
```

They run once, in order, at startup (`MIGRATE_ON_START`) or with `npm run migrate` (`-- --dry` lists pending ones). A unique index makes concurrent starts safe. Migrations use the native driver, so they keep working when models change.

## Design system & components

- **Tokens** (`front-end/src/index.css`): semantic CSS variables (`--canvas`, `--surface`, `--fg`, `--fg-muted`, `--accent`, `--line`, status colors) mapped to Tailwind utilities (`bg-surface`, `text-fg-muted`, `border-line`, …). Components never use raw palette colors, so theme, accent, contrast, density and text size are pure token changes.
- **Typography:** Inter Variable (self-hosted) on a rem scale. **Spacing:** Tailwind's scale (compact density tightens it globally). **Radius / shadows:** `rounded-xl`/`2xl`, `shadow-xs`/`card`/`pop`.
- **Motion:** subtle, purposeful transitions (page fade, dialogs, menus, toasts, tabs, sidebar, skeleton shimmer, theme cross-fade). No decorative animation. Everything honors `prefers-reduced-motion` and the in-app Motion setting.
- **Icons:** `lucide-react` only, at consistent sizes.

**Components** (`components/ui`): `Button`, `IconButton`, `Field` (wires label/hint/error ARIA automatically), `Input`, `PasswordInput`, `Textarea`, `Select`, `Checkbox`, `RadioGroup`, `Switch`, `SettingRow`, `SearchInput`, `CodeInput`, `PasswordStrength`, `Card`/`CardHeader`/`CardBody`/`CardFooter`, `Badge`, `StatusDot`, `CountBadge`, `Avatar`, `Kbd`, `Dialog` (native `<dialog>`, a sheet on mobile), `ConfirmDialog` (optional type-to-confirm), `Menu`/`MenuItem`, `Popover`, `Tooltip`, `Tabs`/`TabPanel`, `Segmented`, `Accordion`/`Collapsible`, `Table`, `Pagination`, `Spinner`, `Skeleton`, `SkeletonList`, `ProgressBar`, `EmptyState`, `ErrorState`, `Alert`, `ErrorBoundary`, `Breadcrumbs`, `Stagger`/`Reveal`. Toasts come from `useToast()`.

**Data & state:** `api.get/post/patch/del` (CSRF, silent session refresh, typed `ApiError` with `fields`), `useApiQuery(path)` (cached, de-duplicated, stale-while-revalidate), `useAction(fn)` (loading/error for mutations), `invalidate(prefix)`.

## API reference

All responses are `{ success: true, data }` or `{ success: false, error: { code, message, fields? }, requestId }`. Unsafe methods need the CSRF header.

| Area | Endpoints |
|---|---|
| System | `GET /api/config` · `GET /api/health` |
| Auth | `GET /auth/csrf` · `POST /auth/register` · `POST /auth/login` · `POST /auth/login/2fa` · `POST /auth/google` · `POST /auth/refresh` · `POST /auth/logout` · `GET /auth/me` · `POST /auth/forgot-password` · `POST /auth/verify-reset-code` · `POST /auth/reset-password` · `POST /auth/verify-email/request` · `POST /auth/verify-email/confirm` |
| Users | `GET /users/:handle` (username or id; privacy-filtered) |
| Account (`/me`) | `PATCH /profile` · `POST/DELETE /avatar` · `PATCH /preferences` · `POST /password` · `POST /email` · `POST /email/confirm` · `DELETE /email/pending` · `GET /sessions` · `DELETE /sessions[/:id]` · `GET /activity` · `GET /overview` · `GET /export` · `POST /2fa/setup` · `POST /2fa/enable` · `POST /2fa/disable` · `POST /2fa/recovery-codes` · `DELETE /` |
| Notifications | `GET /` · `GET /categories` · `GET /unread-count` · `GET /stream` (SSE) · `PATCH /:id` · `POST /read-all` · `DELETE /:id` · `DELETE /?scope=read\|all` · `POST /test` · `GET /push/config` · `POST /push/subscribe` · `POST /push/unsubscribe` · `DELETE /push/devices/:id` |
| Files | `GET /files/:id` |
| Admin | `GET /admin/roles` · `GET /admin/users` · `PATCH /admin/users/:id` · `GET /admin/audit` |
| Support module (when enabled) | `POST /support/tickets` · `GET /support/tickets` · `PATCH /support/tickets/:id` |

## Testing

```bash
npm test          # API integration tests + web unit tests
npm run lint      # type check (tsc, check-only) + ESLint incl. React Compiler correctness rules
npm run typecheck # type check only
```

- **API — core** (`back-end/tests`, `node --test` + supertest + in-memory MongoDB, always core-only and independent of your `.env`): registration, login, lockout, enumeration resistance, NoSQL injection, CSRF, session rotation, reuse detection and its grace window, revocation, password reset, 2FA incl. replay and lockout, RBAC, security headers, profile/preferences, pending email change, privacy enforcement, avatars, file access control, the notification category registry, data export, account deletion, migrations, and that module routes are absent without modules.
- **API — modules** (`back-end/modules/*/*.test.js`): each module tests itself with only itself enabled.
- **Web** (`front-end/src/**/*.test.*`, Vitest + Testing Library): API client (CSRF, refresh-and-retry, session expiry, transient-error retry, errors), open-redirect protection, password rules parity with the server, shared-config consistency (languages ↔ translation files, valid defaults), formatting, quiet hours, component accessibility.

## Production

```bash
npm run build && NODE_ENV=production npm start
```

The API serves the built SPA from the same origin (first-party cookies, no CORS). Hashed assets are cached as immutable, `index.html` is `no-cache`. Run behind HTTPS and set `TRUST_PROXY` when behind a proxy.

## Known limitations

- **Translations:** the interface and API messages are translated into Somali in the browser (see [translations.md](translations.md)). E-mails and device push notifications are still composed in English on the server.
- **TypeScript is gradual:** contracts and new back-end files are type-checked; most existing files are plain JavaScript (see ARCHITECTURE.md §9).
- **Multi-instance real-time** needs a shared bus driver (Redis plan in ARCHITECTURE.md §8); the in-memory driver serves one instance.
- **No member-directory UI:** other users' profiles are available through `GET /api/users/:handle` (privacy enforced) for projects to build on.
- **Legal pages** (`features/legal/LegalPages.jsx`) are templates until a legal professional reviews them; then set `legal.reviewed: true` in `front-end/src/config/app.js`.
