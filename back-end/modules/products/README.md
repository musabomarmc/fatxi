# Products & Inventory module (Fatxi Store)

Products with packaging levels, stock counted in the base unit, batches with expiry dates (FEFO),
weighted average cost, barcodes, per-employee permissions and an append-only activity history.

- Back end: `back-end/modules/products/` · Front end: `front-end/src/modules/products/`
- Enable: `MODULES=products` (comma-separate with other modules).

## Requirements

**MongoDB transactions are required.** Every stock operation updates the balance, the batches, the
movement ledger and the activity log in one transaction. Transactions need a replica set:

- MongoDB Atlas: works as is.
- Local `mongod`: start it with `--replSet rs0`, run `rs.initiate()` once in `mongosh`, and add
  `?replicaSet=rs0` to `MONGODB_URI`.
- No `MONGODB_URI` (development): the in-memory database already starts as a single-node replica set.

The module checks this at startup and refuses to load without it.

Optional settings (`.env`):

| Variable | Default | Meaning |
|---|---|---|
| `PRODUCTS_CURRENCY` | `USD` | ISO currency code for prices and costs |
| `PRODUCTS_CURRENCY_DECIMALS` | `2` | Decimal places for selling prices (0–3) |

The expiry warning period (default 30 days) is set by the Admin in **Product settings**.

## Business rules

| Rule | How it is enforced |
|---|---|
| The smallest level ("base unit") is the only stock unit | `inventory_balances.quantity` (base units) is the single stock figure; packaging levels have no quantity field |
| Conversions are derived | Each level stores `conversionQuantity` (relative to the next smaller level); the server computes `conversionToBaseUnit` (`lib/packaging.js`) |
| Quantities are whole numbers of the chosen level | Loose items are entered in the base unit. A base-unit operation on a product that has larger packaging is **partial**; whole numbers of a larger level are **whole** |
| Opening a package doesn't change stock | `PACKAGE_OPEN` is a recorded event with no stock change; the packed breakdown is always calculated from the base-unit total |
| Negative stock is impossible | Checked inside the transaction plus conditional updates (`remainingQuantity >= n`); concurrent writes conflict and are retried |
| Balance = Σ batch remainders | Every stock-in creates a batch; every stock-out draws from batches |
| Expiry belongs to batches | FEFO: soonest-expiring unexpired batch first, batches without expiry last. Expired stock is excluded from normal removals and can only be written off with reason **Expired** |
| History is never rewritten | `inventory_movements` and `product_activity` are append-only (model hooks block updates and deletes; there are no endpoints for either). Mistakes are corrected with a **reversal**, at most once per movement |
| Historical conversion factors are kept | Each movement and batch stores the level name and conversion factor used at that time |
| Packaging edits protect existing stock | Changing a conversion factor or removing a level when stock or history exists returns `409 CONFIRMATION_REQUIRED` with a before/after impact summary. The base unit can't change once history exists. Removed levels with history are kept as `retiredLevels` |
| No duplicates | Exact normalized names are blocked (`DUPLICATE_PRODUCT`, links to the existing product). Similar names (≥ 80% similarity) need `confirmSimilar`. Barcodes are unique across all products, including archived ones |
| Archive, never delete | Archiving keeps all history and blocks stock changes; it warns when stock remains. There is no delete endpoint |

### Cost (weighted average)

Money is stored as scaled integers (`lib/money.js`): prices in the currency's minor unit, costs in
1/10,000 of the currency.

| Operation | Effect on value / average |
|---|---|
| Receipt | Purchase cost is required (per package or total). New average = (old value + new value) / (old qty + new qty). The batch keeps its own cost |
| Adjustment in / return | Uses the entered cost, otherwise the current average cost |
| Removal / adjustment out / write-off | Leaves at the current average cost; the average doesn't change |
| Stock reaches 0 | Value becomes 0; the last average cost is kept for reference |
| Reversal of a stock-in | Removes the batch at its own cost (only if the batch is untouched) |
| Reversal of a stock-out | Returns the units to the same batches at the value they left with |

## Permissions

Employees are accounts with the `employee` role. An admin invites them (they confirm their email and
choose their own password) and grants module permissions individually (**Administration → Employees & permissions**).
The `admin` role has every module permission and `super_admin` has every permission in the app. Customers
(public sign-up) can never receive module permissions. Permissions are re-read from the database on every request,
so changes and suspensions apply immediately.

A stock operation needs both the general permission and the whole/partial permission:

| Operation | General | Whole level | Base unit (partial) |
|---|---|---|---|
| Receive / return | `inventory:receive` | `whole:add` | `partial:add` |
| Remove | `inventory:remove` | `whole:remove` | `partial:remove` |
| Adjust in/out | `inventory:adjust` | `whole:modify` | `partial:modify` |
| Reverse (correct) a movement | `inventory:adjust` | `whole:edit` | `partial:edit` |
| Open a package | — | — | `partial:open` |

Product edits are checked per field group:

| Field group | Permission |
|---|---|
| Name, keywords, category, description, expiry tracking | `products:edit` |
| Packaging structure | `packaging:manage` |
| Barcodes | `barcodes:manage` |
| Wholesale prices | `prices:wholesale` |
| Retail prices | `prices:retail` |
| Minimum stock threshold | `products:min-stock` |

Creating a product needs `products:create`. Setting barcodes, prices or a threshold at creation also
needs those permissions.

What employees can see is limited too:
- Costs require `inventory:view-cost`, and total valuation requires `inventory:view-valuation`.
- Stock requires `inventory:view-stock`.

These are removed from responses on the server, not just hidden in the UI.

`sales:retail` / `sales:wholesale` gate `GET /api/products/quote`, the price lookup the future Sales
module will use.

Admin-only: `staff:manage`, `staff:activity`, `products:settings`. They can't be granted to employees.
Nobody can change their own permissions.

## Identity and audit

The operator is always `req.user`, taken from the session cookie. Fields such as `actor` or
`employeeId` sent by the client are removed by validation and never read.

Every operation writes a `product_activity` record with:
- the employee's id and a name snapshot;
- the action and its status (`success` / `denied`);
- the product (with a name snapshot), level and quantity;
- before and after values;
- notes and IP address.

Denied attempts are recorded too. Permission changes are also written to the core audit log.

## API (all under `/api`, all require sign-in)

| Method & path | Purpose |
|---|---|
| `GET /products` | List / search / filter (`search, barcode, categoryId, stock, expiry, archived, sort, page, limit`) |
| `GET /products/summary` | Dashboard counts (valuation only with permission) |
| `GET /products/meta` · `PUT /products/settings` | Currency/precision · expiry warning period |
| `GET /products/duplicate-check?name=` | Exact and similar products |
| `GET /products/barcode/:code` | Product, level, conversion, prices, stock |
| `GET /products/quote?channel=&barcode=` | Price for a sales channel |
| `POST /products` · `GET/PATCH /products/:id` | Create · detail · update (`version`, `confirmSimilar`, `confirmPackagingChange`) |
| `POST /products/:id/archive` · `/restore` | Archive (`confirm` when stock remains) · restore |
| `POST/DELETE /products/:id/image`, `/products/:id/levels/:levelId/image` | Images |
| `GET /products/:id/activity` | Activity for one product |
| `POST /inventory/receive · return · remove · adjust · open` | Stock operations (optional `idempotencyKey`) |
| `POST /inventory/movements/:id/reverse` | Reverse a movement (reason required) |
| `GET /inventory/batches · movements · low-stock · expiring` | Inventory views |
| `GET/POST /product-categories`, `PATCH /product-categories/:id` | Categories |
| `GET /staff/catalog · employees · employees/:id · employees/:id/permission-history · activity` | Admin |
| `POST /staff/employees` · `PUT /staff/employees/:id/permissions` | Create employee · set permissions |

## Data

| Collection | Notes |
|---|---|
| `products` | Embedded `levels` (stable ids), derived `barcodes` with a unique index, `retiredLevels` |
| `product_categories` | Categories |
| `warehouses` | One default `MAIN` warehouse, created on demand; every inventory record references a warehouse |
| `inventory_balances` | Unique per product + warehouse |
| `inventory_batches` | Batches with expiry and cost |
| `inventory_movements` | Append-only stock ledger |
| `product_activity` | Append-only activity history, never expires |
| `product_settings` | Module settings |
| `product_counters` | Counters (batch numbers) |

## Tests

`npm run test:api` runs three test files:
- `engine.test.js`: pure conversion, cost, FEFO and name logic.
- `inventory.test.js`: stock operations, concurrency, rollback, append-only history.
- `products.test.js`: catalogue, permissions, audit.
