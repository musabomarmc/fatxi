# Translations (English · Somali)

Every visible text must exist in English and Somali. The user picks the language in
Settings → General; missing Somali text falls back to English, so a gap is never an error — but it
is a bug. All files are in `front-end/src/i18n/`.

## Three kinds of text, three places

| Text comes from… | Write it as | Somali goes in |
|---|---|---|
| a **business module screen** (sales, purchases, expenses, reports, home dashboard) | `t("sales.newSale.title")` with the English in `locales/en/translation.json` | `locales/so/translation.json` (same key) |
| **any other screen** (products, settings, admin, auth, layout, shared components) | `tx("English text")` — the English sentence is the key | `locales/so/ui.json`: `"English text": "Somali"` |
| the **API** (error messages, field errors, notifications, ledger descriptions, audit labels) | plain English in the back end | `locales/so/server.json` (see below) |

### Keyed `t()` — business modules
- Keys are grouped by module and screen: `sales.payment.subtitle`, `dash.kpi.revenue`.
- Values use `{{name}}` placeholders; plurals use i18next suffixes `_one` / `_other`
  (`"invoicesCount_one": "{{count}} invoice"`).
- Each file has a small hook that adds the module prefix (e.g. `useT()` in `features/home/Home.jsx`
  turns `t("stock.low")` into `home.stock.low`).

### Inline `tx()` — everything else
- `tx("Delete {{v0}}?", { v0: name })` — import from `i18n/tx.js`.
- Tables defined at module level (labels for selects, tabs, statuses) are wrapped so they follow
  the current language when read:
  ```js
  const OPS = translated([{ value: "receive", label: "Receive" }, …]);           // translates `label`
  export const FAQ = translated([{ q: "…", a: "…" }], ["q", "a"]);               // several fields
  ```
  UI components (`Select`, `Tabs`, `Segmented`) do **not** translate labels themselves.

### Server messages — `translateServer()`
The API always writes English. `i18n/server.js` translates it in the browser, so notifications
stored in the database are shown in Somali too. It is applied in the API client (`ApiError`
message and field errors), the notification list, toasts and settings, statements and audit pages.

`server.json` maps the English text to Somali. Dynamic parts are numbered in the order they appear
in the English:

```json
"Only {{0}} {{1}} in stock.": "Kaydka waxaa ku jira {{0}} {{1}} oo keliya.",
"Your order {{0}} was accepted": "Dalabkaaga {{0}} waa la aqbalay"
```

Messages built from several sentences are also matched sentence by sentence. **When you add a
user-facing message in the back end** (`badRequest(...)`, `notifyLater(...)`, a ledger
`description`), add its line to `server.json`. Tests in `i18n/server.test.js` check that every
entry keeps its placeholders.

Still English: **e-mails** and **device push notifications**, which are composed on the server.

## Writing good Somali

The goal is how Somali shop staff actually speak and write — not word-for-word English. Keep
common loanwords people use every day (kaash, barcode, app, server, iskaan garee). Use the agreed
words below so the same thing has the same name everywhere.

| English | Somali |
|---|---|
| Security | Amniga |
| Sign in / sign-in | soo gal / galitaan |
| Password | furaha sirta ah |
| Two-factor authentication | xaqiijinta labada tallaabo |
| Recovery codes | koodhadhka soo-celinta |
| Code | koodh |
| Profile | xogta shakhsiga (menu: Xogtayda) |
| Link | linki |
| Address | ciwaan |
| Phone | taleefan |
| Product · Stock · Batch | alaab · kayd · dufcad |
| Base unit · Unit | halbeegga aasaasiga ah · halbeeg |
| Expired · Expiring soon | dhacay · dhowaan dhacaya |
| Out of stock | kaydka ka dhammaaday (short badge: Dhammaaday) |
| Invoice · Receipt | qaansheeg · rasiid |
| Customer · Supplier | macmiil · alaab-keene |
| Customer Wallet | Jeebka Macmiilka |
| Payment agreement | heshiis lacag-bixin |
| Overdue | waqtigii ka dhaafay |
| Pending | sugaya |
| Cash (payment method) | Kaash |
| Cash register / drawer · Cash session | sanduuqa lacagta · wareegga sanduuqa |
| Expenses | kharashyada |
| Archive / archived | xaree / la xareeyay |
| Recycle Bin | sanduuqa qashinka |
| Backup | nuqul kayd ah |
| Safekeeping | Amaanada |

**Who owes whom** — easy to get backwards:

| Meaning | Somali |
|---|---|
| the customer owes the store | **waxaa lagu leeyahay** (macmiilka waxaa lagu leeyahay $20) |
| the store owes a supplier | **waxay nagu leeyihiin** / **X ayaa kugu leh $20** |
| X owes you | **waxaad X ku leedahay $20** |
| safekeeping money held for an owner | **waxaa loo hayaa** (never "lagu leeyahay") |

Have a native speaker review long texts (legal pages, guides) when they change.

## Checklist when you add text

- [ ] No visible English string without `t()` / `tx()` (or a `server.json` entry for API text).
- [ ] Somali added in the matching file, using the words above.
- [ ] Placeholders (`{{name}}`, `{{v0}}`, `{{0}}`) kept exactly.
- [ ] Checked the screen in Somali at a narrow width — Somali is longer than English.
