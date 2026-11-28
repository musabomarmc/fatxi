# Changelog

Notable changes to Fatxi Store, newest first. Add an entry under **Unreleased** with every change
that affects users or developers.

## Unreleased

### Fixed (found by end-to-end testing of the running app)
- Customers' screens formatted money with a default currency: `/api/products/meta` (currency and
  decimals) was staff-only, so every customer page got a 403 and fell back to USD/2 decimals.
- Dashboard → "Overdue customers" opened a broken list: `/customers?status=overdue` wasn't supported.
  It now lists customers with an unpaid invoice past its due date, and the list has an "Overdue" chip.
- Employee activity and Finance reports → Overdue failed to load the staff list (invalid
  `role=all`, and `limit=200` above the allowed 100).
- Somali: a short server-message template ("{{0}} on {{1}}") could swallow whole messages, leaving
  sign-in alerts half English; device names, stock-movement and activity notes, invoice change
  summaries, payment notes, role/status badges, the user-status confirm dialog, "Search", "In-app",
  the "My account" breadcrumb and the push-not-configured notice are now translated.

### Changed
- Expired stock now counts as unavailable when selling: the sale screen shows expired-only products
  as *Expired* and the customer shop doesn't offer them. Stock that is only close to expiry still sells.
- Somali: the whole interface, API error messages and notifications are now shown in Somali
  (`i18n/server.js` + `locales/so/server.json`); existing Somali wording was reviewed and made
  consistent (see docs/translations.md).
- Codebase organisation: module files follow one naming convention (`services.js`, `models.js`),
  duplicated helpers were merged (`priceInput`, `paginationQuery`/`idParam`/`optionalId`,
  `escapeRegex`, `initials`), unused code was removed, and the documentation was rewritten for
  Fatxi Store (README, ARCHITECTURE, CONTRIBUTING, `docs/`).

## Business modules

products, sales, purchases, expenses, safekeeping and reports were built on the platform below.
Their database changes are recorded in `back-end/migrations/` (004–015).

## [1.0.0] — 2026-11-18 — platform base

The "Foundation" starter release the project was created from (accounts, security, notifications,
files, admin, app shell).

### Core
- Authentication: registration (can be closed), sign-in, sign-out, password reset, email
  verification, TOTP two-factor (replay protection, recovery codes, lockout), optional Google
  sign-in, per-device sessions with rotating refresh tokens and reuse detection.
- **Pending email change**: the current address stays active until the new one is confirmed by code.
- Generic roles and permissions; admin pages for users, audit log and system status.
- Profiles, avatars, data export, account deletion.
- Persistent settings (general, appearance, account, security, notifications, privacy,
  accessibility, data) with **options and defaults shared between API and UI** (`shared/preferences.js`).
- **Privacy enforcement** via `toProfileView()` and `GET /api/users/:handle`.
- Notifications: category registry, inbox, live updates over SSE through a pluggable
  **real-time bus** (`REALTIME_DRIVER`), email, Web Push, Do Not Disturb.
- Files: storage-driver abstraction, metadata, permission-checked serving.
- Migrations, feature flags, configurable rate limits, `/api/config` and `/api/health`.
- Gradual TypeScript: `npm run typecheck` with JSDoc contracts in `back-end/types.d.ts`.
- Legal pages ship as clearly marked templates (`APP.legal.reviewed`).

### Modules
- `support` (optional, off by default): help center, contact form, support inbox.

### Front end
- App shell, design tokens (themes, accents, density, motion, accessibility modes),
  accessible component library, command palette with pluggable search, breadcrumbs.
