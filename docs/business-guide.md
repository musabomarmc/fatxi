# Business guide

What each Fatxi Store module does, the rules it enforces, and how stock and money move between
modules. Read this before changing business code. File paths are relative to
`back-end/modules/<module>/` (API) and `front-end/src/modules/<module>/` (screens).

---

## Contents

1. [Principles that apply everywhere](#1-principles-that-apply-everywhere)
2. [People and roles](#2-people-and-roles)
3. [Products & stock](#3-products--stock-products)
4. [Sales & customers](#4-sales--customers-sales)
5. [Purchases & suppliers](#5-purchases--suppliers-purchases)
6. [Expenses & cash register](#6-expenses--cash-register-expenses)
7. [Safekeeping (Amaanada)](#7-safekeeping-amaanada-safekeeping)
8. [Reports & dashboard](#8-reports--dashboard-reports)
9. [How the modules fit together](#9-how-the-modules-fit-together)
10. [Glossary](#10-glossary)

---

## 1. Principles that apply everywhere

| Principle | In practice |
|---|---|
| **The server decides.** | Every rule (stock, credit, permissions) is checked in the API's services. The UI may hide a button, but that is only convenience. |
| **Money is integers.** | Prices are stored in minor units (cents): `1.30 → 130`. Costs use 1/10,000 of the currency, because a cost per piece is often a fraction of a cent. Helpers: `products/lib/money.js` (`priceToMinor`, `priceFromMinor`, `priceInput`, `costToUnits`, …). Never use floating-point sums for money. |
| **History is never rewritten.** | Stock movements, customer and supplier ledgers, wallet entries, safekeeping ledgers and activity logs are append-only (model hooks block updates/deletes). A mistake is corrected with a **reversal** entry, never by editing. |
| **Nothing is deleted.** | Products and categories go to the **Recycle Bin**; customers and suppliers are **archived**; expenses are **voided**. Only the super admin can delete from the Recycle Bin, and past documents keep their names. |
| **One operation = one transaction.** | A sale updates stock, the invoice, the customer ledger and the wallet together in a MongoDB transaction (this is why a replica set is required). |
| **Retries are safe.** | Money and stock requests carry an `idempotencyKey` (generated in the UI with `newIdempotencyKey()`); sending the same request twice records it once. |
| **Names are snapshotted.** | Documents store the customer/product/employee name at the time, so history stays readable after renames. |

## 2. People and roles

Defined in `back-end/config/permissions.js`.

| Role | Who | Gets |
|---|---|---|
| `super_admin` | the owner; created only from the server (`npm run create-super-admin`) | every permission, backups, deleting from the Recycle Bin, approving large safekeeping amounts |
| `admin` | managers, invited by the super admin | manage employees and the business |
| `employee` | staff, invited by an admin | **only** the permissions granted to them individually (Administration → Employees & permissions), optionally from a **role template** (Salesperson, Accountant, Inventory manager…) |
| `customer` | a buyer whose sign-in was switched on by staff | only `portal:*` permissions: see their debt, invoices, payments, statement; browse products and send order requests |

Public sign-up is off (`FEATURE_REGISTRATION=false`). A **customer is a record first**; a login is
optional. Each module declares its permissions in its `permissions.js`; routes enforce them with
`requirePermission()`; the UI reads them with `can()`.

## 3. Products & stock (`products`)

The full rule book is in [back-end/modules/products/README.md](../back-end/modules/products/README.md). In short:

- **Packaging levels.** A product is sold in levels from biggest to smallest, e.g. Carton → Box → Piece.
  Each level has its own price, cost, barcode and image. Stock is counted only in the smallest level
  (the **base unit**); "3 Box · 4 Piece" is calculated for display.
- **Batches & expiry.** Every stock-in creates a batch with its quantity, cost and expiry date.
  Stock leaves **FEFO** (first-expired, first-out). **Expired stock can't be sold** — it can only be
  removed with the reason *Expired*. Stock that is merely close to expiry sells normally.
  The product list reports `stock.sellable` (stock minus expired) so the sale screen shows
  expired-only products as unavailable.
- **Average cost.** The value of stock uses the weighted average cost (MWAC); every sale records the
  cost at that moment, which reports use for profit.
- **Operations.** Receive, remove (with a reason), adjust, return, open a package, and reverse a
  movement. Opening a package doesn't change the stock total.
- **Staff screens.** The products module also hosts **Employees & permissions**, **role templates**
  and **Employee activity** (who did what), because those were built first for stock work.

Key files: `services/inventory.service.js` (the stock engine, also used by sales and purchases),
`services/product.service.js`, `lib/` (pure helpers: packaging, money, FEFO allocation, names).

## 4. Sales & customers (`sales`)

### Customers
- A customer has contact details, a **status** (`active`, `pending`, `suspended`, `cancelled`) and
  **credit rules**: may they buy on credit, a debt limit, and "no new debt while a debt is overdue".
  These are enforced in `services/rules.service.js`; an employee with the override permission can
  sell anyway, but must give a reason, which is saved in the customer's activity history.
- **Walking Customer** is a built-in system record for walk-in sales. It always pays in full and
  can't be archived, renamed or given credit (`services/system.js`). A name and phone typed for one
  walk-in sale are printed on the invoice without creating a customer.

### Invoices
- **Stages:** an invoice is either **pending** (stock is held, nothing paid or owed yet) or
  **completed** (paid and/or the rest registered as debt), or **cancelled**.
  Payment status: `unpaid`, `partial`, `paid`, `returned`.
- **Completing a sale:** the amount received pays this invoice; anything more can pay the customer's
  other debts and then go to their **Customer Wallet** instead of being given back as change.
  What is left unpaid becomes debt, with a due date (default from Sales settings).
- **Editing a completed invoice** is allowed with a permission: an increase waits to be paid or
  registered as debt; a decrease is given back. Products the customer already took can't be reduced
  (use a return).
- **Collection:** separately from payment, staff tick which products the customer has taken from
  the shop. The dashboard warns about paid invoices whose goods are still waiting.
- **Returns** put goods back into stock (or not, if damaged) and reduce debt or refund the customer
  in cash or to the wallet. **Cancel sale** returns everything on a completed invoice.

### Money from customers
- **Payments** pay the oldest open invoices first, unless specific invoices are chosen. A payment
  can be **reversed** (with a reason) if its money hasn't been used since.
- **Customer Wallet** (`services/wallet.service.js`): money the customer has with the store
  (advances, overpayments, return credit). It is a **liability, not revenue** — it becomes revenue
  only when it pays an invoice. It can be used for invoices, refunded, or adjusted with a reason.
- **Payment agreements** (`services/agreements.service.js`): "the customer promises to pay X on
  date D". They don't change the debt. Staff with the reminders notification get reminders a few
  days before (Sales settings), on the day and every day while overdue. A payment closes the
  agreement as *kept* or *partly kept*.
- **Ledger:** every charge and payment is a ledger entry with the running balance → the customer
  **statement**.

### Customer portal & order requests
- When a customer's sign-in is on, they see the parts their **customer permissions** allow
  (Administration → Customer permissions; per customer or for everyone).
- **Shop / order requests:** a customer fills a cart and sends a request (`services/orders.service.js`).
  Staff **approve** it into a pending invoice or **reject** it with a reason the customer sees.
  Expired stock is not offered.

## 5. Purchases & suppliers (`purchases`)

- A **purchase** receives goods from a supplier into stock through the products stock engine,
  with cost per package (or total) and expiry dates. Each line is ticked as *received* when checked in.
- Unpaid amounts become **supplier debt**; buying on credit needs the `purchases:credit` permission.
- **Supplier payments** pay the oldest purchases first; paying more than owed creates an
  **advance**, used automatically on the next purchase. Payments can be reversed with a reason.
- **Returns to supplier / cancel purchase:** goods leave stock at the purchase's own cost, so the
  stock value comes back exactly; the debt is reduced or the supplier refunds (cash or credit).
- **Unknown Supplier** is a built-in system record for goods whose supplier isn't known (`system.js`).
- The supplier **ledger** and **statement** work like the customer ones, with the sign reversed
  ("we owe").

## 6. Expenses & cash register (`expenses`)

- **Expenses** (rent, salaries, fuel…) by category. Mistakes are **voided** with a reason, never
  deleted. Categories can be hidden; old expenses keep theirs.
- **Cash register** = the physical cash drawer, one **session** (shift) at a time:
  1. *Open* with the cash already in the drawer (the float).
  2. During the day the system adds every **cash** movement from the other modules: cash sales and
     debt payments, wallet deposits and refunds, supplier payments and refunds, cash expenses,
     safekeeping money in and out. Staff record only manual cash in/out (with a reason).
  3. *Close*: count the cash; the difference (short/over) is saved on the session.
  EVC Plus, eDahab, bank transfers and sales on credit don't touch the drawer. Using the register is
  optional — selling works without an open drawer. The in-app guide (*How this page works*) explains
  it to staff with a worked example.
- **Daily cash report:** sales, money received by method, expenses by category, purchases and
  supplier payments for one day.

## 7. Safekeeping — Amaanada (`safekeeping`)

Money people leave with the business **to keep for them**. Owners don't have to be customers. It is
never revenue or profit; the dashboard shows it separately.

| Transaction | Meaning |
|---|---|
| `DEPOSIT` | the owner leaves money |
| `WITHDRAWAL` | money is given back to the owner (part or all) |
| `TRANSFER` | money is paid to another person on the owner's instruction (how it was given and proof are recorded; the recipient confirms) |
| `BUSINESS_USE` | the business borrows held money; it stays owed to the owner |
| `BUSINESS_REPAY` | the business puts it back (oldest open use first) |
| `ADJUSTMENT` | corrects a counting mistake, with a reason |
| `REVERSAL` | undoes a completed transaction; the original stays, marked reversed |

**Approvals:** withdrawals, transfers and business use may need approval before money moves; large
amounts (limit set in safekeeping settings) need the super admin; the person who registered a
transaction can't approve it. Statuses: `pending_authorization` → `pending_payment` (approved,
waiting to be handed over) → `completed`, or `rejected` / `cancelled` / `reversed`. Every step is in
the transaction's history, and balances come from an append-only double-entry ledger.

## 8. Reports & dashboard (`reports`)

Read-only. **Profit** = net sales (after discounts and returns) − cost of goods sold (the cost
recorded on each sale) − expenses. Also: profit by day, product, packaging level and employee;
monthly summary; stock value at cost and at selling price; slow sellers.

The **business dashboard** (home page for staff, `front-end/src/features/home/dashboard/`) is built
by `back-end/modules/reports/dashboard.js`. Each section is computed only if the viewer has the
permission for it (e.g. profit needs `reports:profit`).

## 9. How the modules fit together

```
                 ┌──────────── products (stock engine: FEFO, batches, average cost) ───────────┐
                 │                         ▲                         ▲                         │
   sales ── stock out at sale,      purchases ── stock in,     expenses ── cash drawer counts  │
   returns back in                  returns out at cost         cash movements of all modules  │
     │                                                                                          │
     └──► reports / dashboard read sales, purchases, expenses, stock, safekeeping (read-only) ◄─┘
   safekeeping ── own ledger; its cash movements appear in the cash register
```

- Business modules depend on `products` (and `reports` on `sales`); each `index.js` refuses to load
  if its dependencies aren't in `MODULES`. Optional cross-module features (e.g. the cash register
  counting supplier payments) check whether the other module is enabled.
- Modules talk through **service functions**, not HTTP: e.g. sales calls
  `removeStockInSession()` from `products/services/inventory.service.js` inside its own transaction.
- The platform (auth, notifications, files, audit) never imports a module; modules register their
  permissions, notification categories and audit labels in their `index.js`.

## 10. Glossary

| Term | Meaning | Somali in the app |
|---|---|---|
| Base unit | the smallest packaging level; all stock is counted in it | halbeegga aasaasiga ah |
| Batch | one delivery of a product, with its own cost and expiry | dufcad |
| FEFO | first-expired, first-out | — |
| MWAC | moving weighted average cost | qiimaha celceliska |
| Pending invoice | stock held, nothing owed yet | qaansheeg sugaya |
| Customer Wallet | money a customer has with the store; a liability | Jeebka Macmiilka |
| Advance | money paid to a supplier before buying | lacag horay loo bixiyay |
| Payment agreement | a customer's promise to pay on a date | heshiis lacag-bixin |
| Collection | the customer physically taking the goods | qaadashada |
| Walking Customer | system record for walk-in sales | Walking Customer |
| Cash session | one opening-to-closing of the cash drawer | wareegga sanduuqa |
| Safekeeping | money held for other people | Amaanada |
| Recycle Bin | where deleted products/categories go | sanduuqa qashinka |
