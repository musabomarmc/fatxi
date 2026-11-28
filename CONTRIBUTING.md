# Rules for modifying the foundation

This repository is the **master foundation**. Projects are created *from* it and extend it; they
must not turn it into a project-specific application. These rules keep it universal, secure and
small. Read [ARCHITECTURE.md](ARCHITECTURE.md) first.

## 1. What belongs here

A change belongs in the foundation only if **all** of these are true:

- Nearly every application with user accounts would need it.
- It contains no business terminology, data or workflow (no "orders", "customers", "tickets"…).
- It can't reasonably be built as a module on top of the existing extension points.

If it fails any test, build it as a **module** — in the project, or as an optional module here if
it's broadly reusable (like `support`). Optional modules are always **off by default**.

When an extension point is missing, add the *extension point* to the core (small, documented,
tested), not the feature.

## 2. Hard rules

1. **The core never imports a module.** Modules use the registry, hooks and module definitions.
2. **The server is authoritative.** Every permission check, flag and option is decided by the API.
   UI hiding is cosmetic only.
3. **No secrets in front-end code, logs, errors or the repository.** Configuration goes through
   `config/env.js` (validated) and `.env` (git-ignored).
4. **Validate every input** with zod at the route; read only from `req.valid`.
5. **No duplicated sources of truth.** Shared options go in `shared/`; navigation in
   `config/navigation.js`; roles in `config/permissions.js`.
6. **Schema changes ship with a migration** (`back-end/migrations/NNN-*.js`). Never edit a migration
   that may already have run — add a new one.
7. **Contracts are stable.** Changing anything listed in ARCHITECTURE.md §4 (module shape, registry
   functions, drivers, API envelope, public config) is a breaking change: avoid it, or bump the major
   version and document the migration path in CHANGELOG.md.
8. **No new dependency without a concrete need** and a check that it's maintained and audit-clean.
9. **No decorative features.** Motion and visuals must serve usability; respect reduced motion.
10. **Accessibility is not optional:** keyboard support, labels, focus states, contrast.

## 3. Definition of done for any change

- [ ] `npm test` passes (core tests run core-only; module tests run with only their module).
- [ ] `npm run lint` passes (includes `npm run typecheck`).
- [ ] New back-end files start with `// @ts-check` and have JSDoc on exports.
- [ ] Security-relevant behaviour has a test (authorization, validation, data exposure).
- [ ] UI works in light and dark mode, at 375 px width, by keyboard, and with reduced motion.
- [ ] `npm run audit:deps` reports no vulnerabilities.
- [ ] Docs updated: README (usage), ARCHITECTURE (contracts), CHANGELOG (every change).
- [ ] A fresh install still starts core-only with only `npm run setup`.

## 4. Versioning

The foundation uses semantic versioning in `CHANGELOG.md` (tag releases as `foundation-vX.Y.Z`):

- **Patch** — fixes and internal improvements, no contract changes.
- **Minor** — new extension points, new optional modules, additive settings.
- **Major** — any change to a contract in ARCHITECTURE.md §4.

## 5. Keeping projects up to date

Projects keep the foundation as a second git remote (`foundation`) and merge new foundation releases.
To make that painless, projects should:

- put product code in modules and in files the foundation doesn't own;
- change core files only through documented configuration points
  (`config/app.js`, `config/permissions.js`, `config/navigation.js`, `shared/preferences.js`,
  `features/home/Home.jsx`, `index.css` tokens, legal texts);
- upstream generally useful fixes to the foundation instead of patching them locally.
