# Contributing to Fatxi Store

How to make a change safely. Read the [README](README.md) first, then
[docs/conventions.md](docs/conventions.md) for where code goes and how it is written.

## Workflow

1. **Start from a clean tree** on `main`, then create a branch: `git checkout -b feature/short-name`
   (or `fix/…`, `chore/…`).
2. **Understand the rule before changing it.** Business rules are described in
   [docs/business-guide.md](docs/business-guide.md) and the module READMEs; the code that enforces
   them is in the module's `services`.
3. **Make the change in the right layer** (rule → service, input → route schema, permission →
   `permissions.js`, screen → front-end module) and keep it small and focused.
4. **Run the checks** (below), commit with a message that says *what* and *why*, and merge.

## Hard rules

1. **The server is authoritative.** Every rule and permission is checked in the API; the UI only
   reflects it.
2. **Platform code never imports a business module**; modules use the registry and hooks.
3. **Never rewrite history.** Ledgers, stock movements and activity logs are append-only; correct
   mistakes with a reversal. Don't add endpoints that update or delete them.
4. **Money is integers** (`products/lib/money.js`); several writes that belong together run in one
   transaction.
5. **Validate every input** with zod at the route and read only `req.valid`.
6. **No secrets** in front-end code, logs, errors or git (`.env` is ignored).
7. **Schema changes ship with a migration** in `back-end/migrations/`; never edit one that may have run.
8. **One source of truth.** Shared helpers go in `lib/`, `utils/`, `middleware/validate.js` or the
   owning module — don't copy a function into a second file.
9. **Every visible text is translated** (English + Somali), including new API messages —
   see [docs/translations.md](docs/translations.md).
10. **No new dependency** without a concrete need.

## Definition of done

- [ ] `npm test` passes (API and web).
- [ ] `npm run lint` passes (type check + ESLint).
- [ ] New or changed business rules have a test (money, stock, permissions especially).
- [ ] New text has Somali in the right file; checked the screen in Somali.
- [ ] The UI works in light and dark mode, on a phone-width screen and with large text.
- [ ] Docs updated when behaviour changed: the module README / business guide, and CHANGELOG.md.
