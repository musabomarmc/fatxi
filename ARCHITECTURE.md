# Foundation architecture

This document describes the **stable architecture** of the foundation: the layers, the contracts
between them, and the extension points projects build on. Anything described here is a contract —
changing it is a breaking change (see [CONTRIBUTING.md](CONTRIBUTING.md)).

---

## 1. Principles

1. **Universal core, project features in modules.** The core contains only infrastructure every
   application needs. Anything specific to a product lives in a module.
2. **The core never depends on a module.** Modules depend on the core through documented
   extension points; deleting a module never breaks the core.
3. **The server is authoritative.** Permissions, feature flags, enabled modules, preference
   options and notification categories are decided by the API. The UI only reflects them.
4. **One source of truth per fact.** Shared options live in `shared/`; navigation in
   `config/navigation.js`; roles in `back-end/config/permissions.js`; flags in `.env`.
5. **Secure by default.** Every endpoint validates input, every protected endpoint checks
   permissions on the server, and nothing secret reaches the browser or the logs.
6. **Small and boring.** Prefer a few clear patterns over clever abstractions; no dependency is
   added without a concrete need.

## 2. Layers

| Layer | Back end | Front end |
|---|---|---|
| Shared | `shared/preferences.js` — options and defaults used by both sides | (same file, via the `@shared` alias) |
| Core infrastructure | `config/` (env, db, mailer, roles), `core/registry.js`, `middleware/`, `migrations/` | `providers/` (Config, Toast, Auth, Preferences, Notifications), `lib/api.js` |
| Identity & access | `routes/auth.routes.js`, `services/session`, `twoFactor`, `password`, `oneTimeCode` | `features/auth/` (pages, guards) |
| Accounts | `routes/me.routes.js`, `routes/users.routes.js`, `services/privacy.service.js` | `features/profile/`, `features/settings/` |
| Notifications | `services/notification.service.js`, `services/realtime/`, `routes/notifications.routes.js` | `providers/NotificationsProvider.jsx`, notification UI |
| Files | `services/storage/`, `services/file.service.js`, `routes/files.routes.js` | avatar editor |
| Audit & admin | `services/audit.service.js`, `routes/admin.routes.js`, `routes/system.routes.js` | `features/admin/` |
| Presentation | — | `components/ui/` (library), `components/layout/` (shell), `index.css` (tokens) |
| Optional modules | `modules/<id>/` | `modules/<id>/` |

Dependencies point **downwards** only: modules → core features → core infrastructure → shared.

## 3. Request lifecycle (API)

```
request → requestId → helmet headers → compression → /api router:
          json(100kb) → cookies → rate limit → CSRF check → no-store
          → route: [requireAuth] → [requirePermission] → validate(zod) → handler
          → { success, data }  |  AppError → { success:false, error:{code,message,fields?}, requestId }
                                |  anything else → generic 500 (details only in server logs)
```

Handlers read input only from `req.valid` (validated, unknown fields stripped).

## 4. Contracts (extension points)

Types for these contracts live in `back-end/types.d.ts`.

| Contract | Defined in | Used for |
|---|---|---|
| **Module** (`FoundationModule`) | `back-end/modules/index.js`, `front-end/src/modules/index.js` | routes, nav, permissions, notification categories + icons, audit labels, search provider, `exportData` / `userDeleted` hooks |
| **Notification category** | `core/registry.js → registerNotificationCategory` | delivery preferences, filters, locked channels |
| **Audit action** | `registerAuditActions` | human-readable activity history |
| **Permission** | `config/permissions.js`, `registerPermissions` | `requirePermission()`, `can()` |
| **Storage driver** (`StorageDriver`) | `services/storage/` | `put / stream / remove` |
| **Realtime bus** (`RealtimeBus`) | `services/realtime/` | `publish / subscribe / listenerCount` |
| **Migration** | `migrations/NNN-*.js` | `export async function up(db)` |
| **Public config** | `GET /api/config` | flags, providers, enabled modules for the UI |
| **Profile view** | `services/privacy.service.js → toProfileView` | showing a user to another user |
| **API envelope** | all routes | `{ success, data }` / `{ success:false, error, requestId }` |

## 5. Data model

| Collection | Purpose | Retention |
|---|---|---|
| `users` | identity, profile, preferences, 2FA (secrets encrypted, select-false) | until deleted |
| `sessions` | one per signed-in device; hashed refresh tokens | TTL at expiry |
| `notifications` | in-app inbox | 90 days |
| `push_subscriptions` | Web Push endpoints per device | until revoked/expired |
| `audit_logs` | security-relevant events | 1 year |
| `files` | file metadata + visibility (bytes in the storage driver) | until deleted (with owner) |
| `migrations` | applied migration names | permanent |

Modules own their own collections and must clean up via the `userDeleted` hook.

## 6. Security model (summary)

Cookie sessions (`httpOnly`, `SameSite=Lax`, `Secure` in production) with a 15-minute access JWT and
a rotating refresh token; reuse of a superseded refresh token revokes the session (20-second grace
for benign races). CSRF double-submit token on every unsafe request. bcrypt passwords, lockout after
5 failures (passwords and 2FA codes combined). TOTP with replay protection. One-time codes stored as
HMACs with expiry and attempt limits. Email changes stay pending until the new address is proven.
Strict CSP, rate limits, zod validation, generic errors, redacted logs, audit trail. Files are
re-encoded and served only after a visibility check. See README → Authentication & security.

## 7. Configuration flow

`.env` → `config/env.js` (validated with zod; the process exits on invalid config) → `env` object
→ server behaviour **and** `GET /api/config` → `ConfigProvider` → `useConfig().feature()/moduleEnabled()`.
The client never assumes defaults: if `/api/config` can't be loaded it retries, then shows a
retry screen.

Shared, non-secret options (languages, accents, themes, formats, privacy options, preference
defaults) live in `shared/preferences.js`, imported by the Mongoose schema, the request validators
and the UI.

## 8. Scaling real-time (multiple API instances)

**Today:** `REALTIME_DRIVER=memory` — an in-process bus. Correct for one instance.

**What breaks with several instances:** a notification created on instance A is only delivered to
SSE connections held by A. Everything else (sessions, data, files on shared storage) is already
stateless or database-backed.

**Plan (no core changes needed):**

1. Add `back-end/services/realtime/redis.driver.js` implementing `RealtimeBus` with two Redis
   connections (one publisher, one subscriber):
   ```js
   export function createRedisBus(url) {
       const pub = new Redis(url), sub = new Redis(url);
       const local = new EventEmitter(); local.setMaxListeners(0);
       sub.on("message", (channel, raw) => local.emit(channel, JSON.parse(raw)));
       return {
           publish: (channel, message) => pub.publish(channel, JSON.stringify(message)),
           subscribe(channel, handler) {
               if (local.listenerCount(channel) === 0) sub.subscribe(channel);
               local.on(channel, handler);
               return () => { local.off(channel, handler); if (local.listenerCount(channel) === 0) sub.unsubscribe(channel); };
           },
           listenerCount: (channel) => local.listenerCount(channel),
       };
   }
   ```
2. Register it in `services/realtime/index.js`, add `"redis"` to `REALTIME_DRIVER` and a
   `REDIS_URL` setting in `config/env.js`.
3. Also move the **rate-limit store** to Redis (`express-rate-limit` supports external stores),
   otherwise each instance counts separately.
4. Use a **shared storage driver** (e.g. S3) instead of `local` so every instance sees every file.
5. SSE needs no sticky sessions once the bus is shared. Behind a proxy, disable response
   buffering for `/api/notifications/stream` (the API already sends `X-Accel-Buffering: no`).

Web Push and email delivery are already instance-independent.

## 9. TypeScript strategy (gradual)

- Nothing is compiled; JavaScript stays JavaScript. `npm run typecheck` (TypeScript in
  check-only mode, `tsconfig.json`) verifies every file that starts with `// @ts-check`, using
  JSDoc types and the contracts in `back-end/types.d.ts`.
- **Already checked:** `shared/preferences.js`, `core/registry.js`, the privacy, one-time-code,
  storage, realtime and migration services.
- **Rules:** new back-end files opt in with `// @ts-check`; when you substantially edit an existing
  file, opt it in and add JSDoc for its exports. Don't rewrite stable code just to add types.
- **Front end, next step:** Vite already compiles `.ts/.tsx`; when adopting TypeScript there, add
  `typescript-eslint` to the front-end ESLint config and start with `lib/` and new modules.

## 10. Known boundaries

- Languages beyond English need translation files; Somali covers navigation and auth screens.
- The foundation has no public member directory UI; profiles of others are available through
  `GET /api/users/:handle` with privacy enforced, for projects to build on.
- Legal pages are templates until `APP.legal.reviewed` is set after a real legal review.
