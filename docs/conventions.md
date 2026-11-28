# Code conventions

How code is organised and written in Fatxi Store. Follow the pattern of the code around you; when
in doubt, copy how an existing module does it (`expenses` is a small, complete example;
`products` and `sales` show the larger layout).

---

## 1. Where code goes

### Back end — one folder per business module: `back-end/modules/<id>/`

| File / folder | Contains |
|---|---|
| `index.js` | the module definition: routes to mount, permissions, notification categories, audit labels, hooks; checks its dependencies |
| `permissions.js` | the permissions the module adds, with labels and descriptions (shown on the permissions screen) |
| `models.js` *or* `models/` | Mongoose schemas. Append-only collections block updates/deletes in model hooks |
| `routes.js` *or* `routes/` | HTTP only: `requireAuth` → `requirePermission` → `validate(zod)` → call a service → `ok(res, data)` |
| `services.js` *or* `services/` | the business rules and database work. **All rules live here**, never in routes or the UI |
| `lib/` | pure helpers with no database access (math, parsing), easy to unit test |
| `system.js` | built-in records (Walking Customer, Unknown Supplier) |
| `README.md` | the module's business rules, when they are not obvious (see `products/README.md`) |
| `*.test.js`, `test-env.js` | the module's tests; `test-env.js` enables exactly the modules the tests need |

**Small module → single files** (`routes.js`, `services.js`). When a layer grows to several
unrelated areas, **split it into a folder** with one file per area, named `<area>.<layer>.js`
(e.g. `services/wallet.service.js`, `routes/inventory.routes.js`). Files are named after what they
contain, in the plural for collections of things (`services.js`, `models.js`).

Platform code (not shop-specific) lives outside `modules/`: `config/`, `core/`, `middleware/`,
`models/`, `routes/` (`*.routes.js`), `services/` (`*.service.js`), `utils/`. Business modules may
import platform code; **platform code never imports a module**.

### Front end — one folder per business module: `front-end/src/modules/<id>/`

| File | Contains |
|---|---|
| `index.jsx` | the module definition: routes, navigation items, notification icons, command-palette search |
| `PageName.jsx` (PascalCase) | a page or a group of closely related pages (`Customers.jsx`, `NewSale.jsx`) |
| `PageNameParts.jsx` | pieces of a large page, split out to keep the page readable (`CustomerProfileParts.jsx`) |
| `components.jsx` | components shared by several pages of this module |
| `shared.js` | constants, label tables, small helpers for this module (no JSX) |

Shared across modules: `components/ui/` (library — check here before writing a new button, dialog,
table or chart), `lib/` (API client, formatting, utils), `hooks/` (`useApiQuery`, `useAction`, …),
`features/` (platform screens). If two modules need the same helper, move it to `lib/` or
`components/ui/` instead of copying it.

## 2. Writing back-end code

- **Validate at the route** with zod and read only `req.valid`. Reuse `fields`, `idParam`,
  `optionalId` and `paginationQuery()` from `middleware/validate.js`.
- **Errors** are thrown with the helpers in `utils/AppError.js` (`badRequest`, `notFound`,
  `conflict`, `new AppError(status, CODE, message, extras)`). The message is shown to the user, so
  write it as a clear sentence, and attach `fields: { name: "…" }` to highlight a form field.
  The API writes English; **add every new message to `front-end/src/i18n/locales/so/server.json`**
  (see [translations.md](translations.md)).
- **Money:** integers only, via `products/lib/money.js`. Parse user input with `priceInput(value, field)`.
- **Several writes that belong together** go in one transaction: `inTransaction(session => …)`
  from `products/services/common.js`. Use the `*InSession` variants of other modules' services
  inside it.
- **Retries:** money/stock endpoints accept an `idempotencyKey`; store it on the record with a
  unique index and return the earlier result when it repeats.
- **History:** never update or delete ledger, movement or activity records; add a reversal entry.
- **Record who did what:** `audit(req, "action")` for security/admin events, the module's activity
  log for business events. Register human-readable labels in the module's `index.js`.
- **Notify** with `notifyLater(userId, { category, title, body, link })` (also English → server.json).
- New files start with `// @ts-check` and have JSDoc on exported functions (`npm run typecheck`).
- **Schema change → a migration**: `back-end/migrations/NNN-short-description.js` (next number;
  never edit one that may have run).

## 3. Writing front-end code

- **Data:** `useApiQuery(path)` for reading (cached, refreshed with `invalidate(prefix)`), the `api`
  client from `lib/api.js` for writing. Errors arrive as `ApiError` with `message` and `fields`
  already translated.
- **Permissions:** hide what the user can't do with `can("perm")`, but remember the server checks
  again.
- **Text:** never hard-code visible English. Business modules use keyed `t("module.key")`; other
  screens use `tx("English text")`; label tables at module level are wrapped in `translated()`.
  See [translations.md](translations.md).
- **Styling:** Tailwind utilities with the design tokens (`bg-surface`, `text-fg-muted`,
  `border-line`, …), never raw colors. Somali text is long and users enlarge text, so grids use
  `.fit-tiles` / `.fit-cards` / `.fit-stats` (auto-fill) instead of fixed column counts, and card
  headers with a badge must wrap.
- **Forms** use `Field` (label, hint, error wiring) and the inputs from `components/ui/`.
- Components are function components with hooks; one main export per page file.

## 4. Style

- 4-space indentation, double quotes, semicolons, ES modules (`import`/`export`), `const` by default.
  `.editorconfig` sets the basics; there is no auto-formatter — keep changes to the lines you touch
  and don't reformat whole files.
- Names: `camelCase` for functions and variables, `PascalCase` for components and models,
  `UPPER_SNAKE` for constant tables (`PAYMENT_METHODS`), `resource:action` for permissions.
- Comments explain **why** (a business rule, a trap), not what the next line does. A short header
  comment on each module file says what it is for.
- Prefer a small helper or an existing component over a new abstraction; no new dependency without
  a real need.

## 5. Tests

| Where | Runs with | Covers |
|---|---|---|
| `back-end/tests/*.test.js` | `npm run test:api` | platform: auth, security, accounts, backups |
| `back-end/modules/<id>/*.test.js` | `npm run test:api` | each module's business rules, with only the modules it needs |
| `front-end/src/**/*.test.js(x)` | `npm test --prefix front-end` | API client, formatting, translations, components |

API tests use an in-memory MongoDB and run one file at a time (`--test-concurrency=1`); don't run
them in parallel. Add a test for every business rule you add or change, especially money, stock and
permissions.
