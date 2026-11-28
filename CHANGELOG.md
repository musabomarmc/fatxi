# Changelog

All notable changes to the foundation. Versioning rules: [CONTRIBUTING.md](CONTRIBUTING.md#4-versioning).

## [1.0.0] — 2026-11-18

First stable release of the master foundation.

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
