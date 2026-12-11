# Fatxi Store

Shop management for **Fatxi Store** (wholesale and retail): products and stock with packaging
levels and expiry dates, sales and customer debts, purchases and supplier debts, expenses and the
cash register, safekeeping money held for other people, and profit reports. Staff use it in
English or Somali; customers can sign in to see their account and send order requests.

**Stack:** React 19 + Vite + Tailwind CSS 4 (front end) · Express 5 + MongoDB/Mongoose + zod (API) ·
plain JavaScript (ES modules) with check-only TypeScript on selected files.

## Documentation

| Read this | When you want to… |
|---|---|
| **This README** | install it, run it, and find your way around |
| [docs/business-guide.md](docs/business-guide.md) | understand what each module does and the business rules (stock, debts, cash, safekeeping) |
| [docs/conventions.md](docs/conventions.md) | add or change code the way the rest of the project does it |
| [docs/translations.md](docs/translations.md) | add text to the UI, or fix Somali wording |
| [ARCHITECTURE.md](ARCHITECTURE.md) | see the layers, contracts and how a request flows |
| [docs/platform.md](docs/platform.md) | work on sign-in, permissions, notifications, files, migrations, the component library, the API envelope |
| [back-end/modules/products/README.md](back-end/modules/products/README.md) | change anything in stock: units, batches, FEFO, average cost |
| [CONTRIBUTING.md](CONTRIBUTING.md) | know what "done" means before you hand a change over |
| [CHANGELOG.md](CHANGELOG.md) | see what changed and when |

## Quick start

Requires **Node.js ≥ 20.11** and npm ≥ 10.

```bash
npm ci && npm ci --prefix front-end   # install exact versions (root = API, front-end = web)
npm run setup                         # writes .env with strong secrets (only fills an empty .env)
npm run dev                           # API → http://localhost:4000 · web → http://localhost:5173
```

Then in `.env` set at least:

```ini
MODULES=products,sales,purchases,expenses,reports,safekeeping,partnerships,finance   # the shop's business modules
FEATURE_REGISTRATION=false                                       # staff are invited; customers are created by staff
```

- **Database.** With `MONGODB_URI` empty, an in-memory MongoDB starts (data is lost on restart).
  For real data set `MONGODB_URI`. The products module needs **transactions**, so MongoDB must run
  as a replica set (Atlas works as is; on Windows see `back-end/scripts/windows/enable-mongodb-replica-set.ps1`).
- **E-mail.** Without SMTP settings, verification and reset codes are printed in the API terminal.
- **First account.** `npm run create-super-admin -- you@example.com "Your Name"` creates the owner
  account (super admin). The super admin invites admins and employees from **Administration → Accounts**.

## Everyday commands

| Command | Does |
|---|---|
| `npm run dev` | API + web with reload |
| `npm test` | all API tests (`node --test`, in-memory MongoDB) + web tests (Vitest) |
| `npm run test:api` · `npm test --prefix front-end` | one side only |
| `npm run lint` | type check (back end) + ESLint (front end) |
| `npm run build` then `NODE_ENV=production npm start` | production: the API also serves the built web app |
| `npm run migrate` (`-- --dry` to preview) | apply database migrations (also run at startup) |
| `npm run backup` · `npm run restore-backup` | full store backup to `backups/` and restore (also in the app: Administration → Backups) |
| `npm run set-role -- <email> <role>` | change an account's role from the server |

## Repository map

```
back-end/                     Express API
  app.js, server.js           app factory (used by tests) · process entry
  config/                     validated env, database, mailer, roles & permissions
  core/                       registry for module permissions, notification categories, audit labels
  middleware/                 auth, security headers/CSRF/rate limits, zod validation, uploads, errors
  models/ routes/ services/   platform: users, sessions, notifications, files, audit, backups, e-mail
  migrations/                 NNN-description.js, applied once, in order
  modules/                    the shop — one folder per business module (see below)
  scripts/                    setup, migrate, backups, roles, Windows helpers
  tests/                      platform tests (run without business modules)
front-end/src/                React app
  components/ui/              component library (Button, Field, Dialog, Table, Charts, …)
  components/layout/          app shell: sidebar, header, notification center, command palette
  features/                   platform screens: auth, home dashboard, profile, settings, admin, legal
  modules/                    the shop screens — one folder per business module, same ids as the API
  providers/ hooks/ lib/      app state, data fetching (useApiQuery), API client, formatting
  i18n/                       English + Somali (see docs/translations.md)
  config/                     app identity, navigation, settings sections
shared/preferences.js         options shared by API and web (languages, themes, defaults)
docs/                         guides (this table above)
```

## Business modules

Each module has a back-end folder `back-end/modules/<id>/` and a front-end folder
`front-end/src/modules/<id>/` with the same id. It is switched on by listing it in `MODULES`.

| Module | What it covers | API | Needs |
|---|---|---|---|
| `products` | products, packaging levels, stock, batches & expiry, average cost, categories, recycle bin, employee permissions & activity | `/products` `/inventory` `/product-categories` `/staff` | MongoDB transactions |
| `sales` | selling (POS), invoices, customers, debts, payments, Customer Wallet, payment agreements, returns, customer portal & order requests, finance reports | `/sales` `/customers` `/payments` `/finance` `/orders` `/my` `/customer-permissions` | products |
| `purchases` | suppliers, purchases that receive stock, supplier debts, payments & advances, returns to supplier | `/suppliers` `/purchases` `/supplier-payments` | products |
| `expenses` | expenses by category, cash register (drawer sessions), daily cash report | `/expenses` `/cash` | products |
| `safekeeping` | money held for other people (Amaanada): deposits, returns, transfers, business use, approvals | `/safekeeping` | products |
| `reports` | profit, monthly summary, stock value, slow sellers, the business dashboard | `/reports` | products, sales |
| `support` | help center and contact inbox (optional; off in the shop) | `/support` | — |

## Where do I change…?

| Change | Place |
|---|---|
| a business rule (e.g. what may be sold) | the module's **services** in `back-end/modules/<id>/` — never only in the UI |
| what a request accepts | the zod schema in the module's routes (`routes.js` or `routes/`) |
| who may do it | the module's `permissions.js` (+ `requirePermission()` on the route) |
| a screen | `front-end/src/modules/<id>/` (shop) or `front-end/src/features/` (platform) |
| a menu item | the module's front-end `index.jsx` (`nav`), or `front-end/src/config/navigation.js` |
| text on screen | the string itself + its Somali translation — see [translations.md](docs/translations.md) |
| a database field | the model + a new file in `back-end/migrations/` |
| colors / theme | tokens in `front-end/src/index.css`; options in `shared/preferences.js` |

## Production notes

Run behind HTTPS with `NODE_ENV=production`, a replica-set `MONGODB_URI`, SMTP settings and
`APP_URL`. Set `TRUST_PROXY` behind a proxy. Keep `backups/` copied off the machine.
Administration → Security shows a configuration checklist. Details: [docs/platform.md](docs/platform.md#production).
