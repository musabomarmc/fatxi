import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { client, resetDb, setup, teardown } from "../../tests/helpers.js";
import { User } from "../../models/user.model.js";
import { InventoryBalance } from "../products/models/inventory.model.js";
import { Customer, LedgerEntry, Payment, Sale } from "./models.js";
import { createProduct, inDays, level, makeAdmin, makeEmployee, receive } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

/** A product priced so 4 Bags = 100.00, with 200 Bags in stock. */
async function shop() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", tracksExpiry: true, levels: [{ levelName: "Bag", wholesalePrice: 25 }, { levelName: "Sack", conversionQuantity: 10, wholesalePrice: 240 }] });
    await receive(admin.c, rice, "Bag", 200, { unitCost: 15, expiresAt: inDays(300) });
    return { admin, rice };
}
const newCustomer = async (c, name = "Hodan Ali", phone = "+252 61 555 0101") => (await c.post("/api/customers").send({ name, phone })).body.data.customer;
const sell = (c, rice, customerId, bags, paid, extra = {}) =>
    c.post("/api/sales").send({ customerId, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: bags }], amountPaid: paid, ...extra });
const pay = (c, customerId, amount, extra = {}) => c.post("/api/payments").send({ customerId, amount, method: "evc_plus", ...extra });
const account = async (c, id) => (await c.get(`/api/customers/${id}`)).body.data.customer;

describe("customer debts — the required scenarios", () => {
    test("1–4: buys 100 and pays 0 → 100; buys 100 pays 40 → 60; pays 20 → 40; pays 40 → 0", async () => {
        const { admin, rice } = await shop();
        const a = await newCustomer(admin.c, "Asha");
        const s1 = await sell(admin.c, rice, a.id, 4, 0);
        assert.equal(s1.status, 201, JSON.stringify(s1.body));
        assert.deepEqual([s1.body.data.sale.total, s1.body.data.sale.balanceDue, s1.body.data.sale.status], [100, 100, "unpaid"]);
        assert.equal((await account(admin.c, a.id)).debt, 100);
        assert.equal((await InventoryBalance.findOne({}).lean()).quantity, 196, "stock left with the sale");

        const b = await newCustomer(admin.c, "Bashir", "+252 61 555 0202");
        const s2 = await sell(admin.c, rice, b.id, 4, 40);
        assert.deepEqual([s2.body.data.sale.balanceDue, s2.body.data.sale.status], [60, "partial"]);
        assert.match(s2.body.data.payment.receiptNumber, /^RCT-\d{6}$/);
        let acc = await account(admin.c, b.id);
        assert.deepEqual([acc.debt, acc.totalPaid, acc.totalPurchases], [60, 40, 100]);

        assert.equal((await pay(admin.c, b.id, 20)).status, 201);
        assert.equal((await account(admin.c, b.id)).debt, 40);
        await pay(admin.c, b.id, 40);
        acc = await account(admin.c, b.id);
        assert.deepEqual([acc.debt, acc.totalPaid, acc.status], [0, 100, "paid"], "total receipts = money actually received");
        const inv = (await admin.c.get(`/api/sales/${s2.body.data.sale.id}`)).body.data;
        assert.equal(inv.sale.status, "paid");
        assert.equal(inv.payments.length, 3);
    });

    test("5: several credit purchases add up", async () => {
        const { admin, rice } = await shop();
        const c = await newCustomer(admin.c);
        await sell(admin.c, rice, c.id, 4, 0); // 100
        await sell(admin.c, rice, c.id, 2, 10); // 50 - 10
        await sell(admin.c, rice, c.id, 1, 0); // 25
        const acc = await account(admin.c, c.id);
        assert.deepEqual([acc.debt, acc.totalPurchases, acc.totalPaid, acc.salesCount], [165, 175, 10, 3]);
        assert.equal((await admin.c.get(`/api/customers/${c.id}/invoices`)).body.data.items.length, 3);
    });

    test("6: one payment covers several invoices — oldest first, or the ones chosen", async () => {
        const { admin, rice } = await shop();
        const c = await newCustomer(admin.c);
        const i1 = (await sell(admin.c, rice, c.id, 4, 0)).body.data.sale; // 100
        const i2 = (await sell(admin.c, rice, c.id, 2, 0)).body.data.sale; // 50
        const i3 = (await sell(admin.c, rice, c.id, 1, 0)).body.data.sale; // 25
        const p = (await pay(admin.c, c.id, 120)).body.data.payment;
        assert.deepEqual(p.allocations.map((a) => [a.invoiceNumber, a.amount]), [[i1.invoiceNumber, 100], [i2.invoiceNumber, 20]]);
        const chosen = (await pay(admin.c, c.id, 25, { allocations: [{ saleId: i3.id, amount: 25 }] })).body.data.payment;
        assert.deepEqual(chosen.allocations.map((a) => a.invoiceNumber), [i3.invoiceNumber]);
        const open = (await admin.c.get(`/api/customers/${c.id}/invoices`)).body.data.items;
        assert.deepEqual(open.map((s) => [s.invoiceNumber, s.balanceDue, s.status]), [[i2.invoiceNumber, 30, "partial"]]);
        assert.equal((await account(admin.c, c.id)).debt, 30);
        const bad = await pay(admin.c, c.id, 10, { allocations: [{ saleId: i2.id, amount: 31 }] });
        assert.equal(bad.status, 400, "can't allocate more than an invoice owes");
    });

    test("7: reversing a payment restores the debt — once, with a reason", async () => {
        const { admin, rice } = await shop();
        const c = await newCustomer(admin.c);
        const sale = (await sell(admin.c, rice, c.id, 4, 0)).body.data.sale;
        const p = (await pay(admin.c, c.id, 70)).body.data.payment;
        assert.equal((await account(admin.c, c.id)).debt, 30);
        assert.equal((await admin.c.post(`/api/payments/${p.id}/reverse`).send({ reason: "" })).status, 400);
        const r = await admin.c.post(`/api/payments/${p.id}/reverse`).send({ reason: "Mobile money transfer failed" });
        assert.equal(r.status, 200);
        assert.equal(r.body.data.payment.reversed, true);
        const acc = await account(admin.c, c.id);
        assert.deepEqual([acc.debt, acc.totalPaid], [100, 0]);
        assert.equal((await admin.c.get(`/api/sales/${sale.id}`)).body.data.sale.status, "unpaid");
        assert.equal((await admin.c.post(`/api/payments/${p.id}/reverse`).send({ reason: "Again" })).status, 409, "no duplicate reversals");
        assert.equal(await Payment.countDocuments({}), 1, "the original receipt is kept, marked reversed");
    });

    test("8: a repeated payment request creates one receipt", async () => {
        const { admin, rice } = await shop();
        const c = await newCustomer(admin.c);
        await sell(admin.c, rice, c.id, 4, 0);
        const key = "pay-key-000001";
        const [a, b] = await Promise.all([pay(admin.c, c.id, 30, { idempotencyKey: key }), pay(admin.c, c.id, 30, { idempotencyKey: key })]);
        assert.deepEqual([a.status, b.status].sort(), [200, 201]);
        assert.equal(a.body.data.payment.receiptNumber, b.body.data.payment.receiptNumber);
        assert.equal(await Payment.countDocuments({}), 1);
        assert.equal((await account(admin.c, c.id)).debt, 70);
    });

    test("9: employees without permission can't sell on credit, receive payments or reverse them", async () => {
        const { admin, rice } = await shop();
        const c = await newCustomer(admin.c);
        const cashier = await makeEmployee(["products:view", "customers:view", "sales:sell"], "Cali");
        assert.equal((await sell(cashier.c, rice, c.id, 1, 25)).status, 201, "fully paid sale is fine");
        const credit = await sell(cashier.c, rice, c.id, 4, 0);
        assert.equal(credit.status, 403);
        assert.deepEqual(credit.body.error.missing, ["sales:credit"]);
        assert.equal((await InventoryBalance.findOne({}).lean()).quantity, 199, "the rejected sale took no stock (rolled back)");
        assert.equal(await Sale.countDocuments({}), 1);
        await sell(admin.c, rice, c.id, 4, 0);
        assert.equal((await pay(cashier.c, c.id, 10)).status, 403);
        const p = (await pay(admin.c, c.id, 10)).body.data.payment;
        assert.equal((await cashier.c.post(`/api/payments/${p.id}/reverse`).send({ reason: "Testing" })).status, 403);
        const list = (await cashier.c.get("/api/customers")).body.data.items[0];
        assert.equal(list.debt, undefined, "debts hidden without customers:debts");
        assert.equal((await cashier.c.get(`/api/customers/${c.id}/statement`)).status, 403);
        assert.equal((await cashier.c.get("/api/sales")).status, 403);
        assert.equal((await sell(cashier.c, rice, c.id, 1, 20, { discount: 5 })).status, 403, "discounts need their own permission");
        const noSeller = await makeEmployee(["products:view", "customers:view"], "Nuur");
        assert.equal((await sell(noSeller.c, rice, c.id, 1, 25)).status, 403, "selling needs sales:sell");
        await LedgerEntry.collection.countDocuments();
    });

    test("10: dashboard totals match the customer ledgers", async () => {
        const { admin, rice } = await shop();
        const a = await newCustomer(admin.c, "Asha", "0611");
        const b = await newCustomer(admin.c, "Bashir", "0612");
        const d = await newCustomer(admin.c, "Deqa", "0613");
        await sell(admin.c, rice, a.id, 4, 0);
        await sell(admin.c, rice, b.id, 4, 100);
        await sell(admin.c, rice, d.id, 2, 10);
        await pay(admin.c, a.id, 30);
        await sell(admin.c, rice, null, 1, 25); // walk-in, cash
        const s = (await admin.c.get("/api/customers/summary")).body.data;
        assert.deepEqual([s.totalOutstanding, s.customersWithDebt, s.customersFullyPaid, s.totalCollected], [70 + 40, 2, 1, 30 + 100 + 10 + 25]);
        const ledger = await LedgerEntry.aggregate([{ $group: { _id: "$customer", sum: { $sum: "$amount" } } }]);
        const owed = ledger.filter((l) => l.sum > 0).reduce((t, l) => t + l.sum, 0) / 100;
        assert.equal(s.totalOutstanding, owed);
        assert.deepEqual((await admin.c.get("/api/finance/reconcile")).body.data.mismatches, []);
    });
});

describe("store credit (overpayments)", () => {
    test("paying more than owed keeps the rest as credit, used automatically on the next purchase", async () => {
        const { admin, rice } = await shop();
        const c = await newCustomer(admin.c);
        await sell(admin.c, rice, c.id, 4, 40); // owes 60
        const p = (await pay(admin.c, c.id, 80)).body.data.payment;
        assert.equal(p.creditAdded, 20);
        let acc = await account(admin.c, c.id);
        assert.deepEqual([acc.debt, acc.storeCredit, acc.status], [0, 20, "credit"]);
        const next = (await sell(admin.c, rice, c.id, 4, 0)).body.data.sale;
        assert.deepEqual([next.creditApplied, next.balanceDue, next.status], [20, 80, "partial"]);
        acc = await account(admin.c, c.id);
        assert.deepEqual([acc.debt, acc.storeCredit, acc.totalPaid], [80, 0, 120]);
        // The credit was used, so the payment that created it can't be reversed any more.
        const r = await admin.c.post(`/api/payments/${p.id}/reverse`).send({ reason: "Mistake" });
        assert.equal(r.status, 409);
        assert.equal(r.body.error.code, "CREDIT_USED");
    });

    test("the till never accepts more than is due; walk-ins must pay in full", async () => {
        const { admin, rice } = await shop();
        const over = await sell(admin.c, rice, null, 4, 150);
        assert.equal(over.status, 400);
        assert.equal(over.body.error.code, "OVERPAID_SALE");
        const walkInCredit = await sell(admin.c, rice, null, 4, 50);
        assert.equal(walkInCredit.status, 400, "a walk-in can't leave a debt");
        assert.equal((await InventoryBalance.findOne({}).lean()).quantity, 200);
    });
});

describe("financial integrity", () => {
    test("simultaneous payments can't corrupt the balance", async () => {
        const { admin, rice } = await shop();
        const c = await newCustomer(admin.c);
        await sell(admin.c, rice, c.id, 4, 0);
        const results = await Promise.all(Array.from({ length: 5 }, () => pay(admin.c, c.id, 20)));
        assert.ok(results.every((r) => r.status === 201));
        const acc = await account(admin.c, c.id);
        assert.deepEqual([acc.debt, acc.totalPaid], [0, 100]);
        assert.deepEqual((await admin.c.get("/api/finance/reconcile")).body.data.mismatches, []);
    });

    test("prices come from the product, not the request; the invoice keeps them", async () => {
        const { admin, rice } = await shop();
        const res = await admin.c.post("/api/sales").send({ items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 2, unitPrice: 0.01 }], amountPaid: 50 });
        assert.equal(res.status, 201);
        assert.deepEqual([res.body.data.sale.items[0].unitPrice, res.body.data.sale.total], [25, 50]);
    });

    test("the ledger is append-only and the statement balances", async () => {
        const { admin, rice } = await shop();
        const c = await newCustomer(admin.c);
        await sell(admin.c, rice, c.id, 4, 40);
        await pay(admin.c, c.id, 10);
        await assert.rejects(LedgerEntry.updateOne({}, { $set: { amount: 0 } }), /append-only/);
        await assert.rejects(LedgerEntry.deleteMany({}), /append-only/);
        const st = (await admin.c.get(`/api/customers/${c.id}/statement`)).body.data.statement;
        assert.deepEqual(st.entries.map((e) => [e.type, e.amount, e.balanceAfter]), [["SALE", 100, 100], ["PAYMENT", -40, 60], ["PAYMENT", -10, 50]]);
        assert.deepEqual([st.openingBalance, st.closingBalance], [0, 50]);
    });
});

describe("customers are records, not system users", () => {
    test("acceptance: search → not found → create during the sale → sell → dashboard", async () => {
        const { rice } = await shop();
        const emp = await makeEmployee(["products:view", "customers:view", "customers:create", "sales:sell", "sales:credit"], "Sahra");
        const usersBefore = await User.countDocuments({});
        assert.equal((await emp.c.get("/api/customers?search=Hodan")).body.data.total, 0);
        const created = await emp.c.post("/api/customers").send({ name: "Hodan Warsame", phone: "0615 123 456" });
        assert.equal(created.status, 201);
        assert.equal(await User.countDocuments({}), usersBefore, "no login account was created");
        const stored = await Customer.findById(created.body.data.customer.id).lean();
        assert.equal(stored.createdByName, "Sahra Employee");
        assert.deepEqual([stored.email, stored.loginEnabled, stored.user], ["", false, null], "a record only — can't sign in");
        const sale = await sell(emp.c, rice, created.body.data.customer.id, 4, 30);
        assert.equal(sale.status, 201);
        assert.equal(sale.body.data.sale.customer.name, "Hodan Warsame");
        const admin = await makeAdmin();
        const card = (await admin.c.get("/api/customers?search=0615123")).body.data.items[0];
        assert.deepEqual([card.name, card.debt, card.totalPaid], ["Hodan Warsame", 70, 30]);
        assert.ok(card.lastPurchaseAt);
    });

    test("duplicates are caught; a second customer with the same phone needs a manager", async () => {
        const admin = await makeAdmin();
        await newCustomer(admin.c, "Hodan Ali", "+252 61 555 0101");
        const emp = await makeEmployee(["customers:view", "customers:create"]);
        const samePhone = await emp.c.post("/api/customers").send({ name: "Someone Else", phone: "252615550101" });
        assert.equal(samePhone.status, 409);
        assert.equal(samePhone.body.error.similar[0].samePhone, true);
        assert.equal((await emp.c.post("/api/customers").send({ name: "Someone Else", phone: "252615550101", confirmDuplicate: true })).status, 403);
        const similar = await emp.c.post("/api/customers").send({ name: "Hodan  Aly" });
        assert.equal(similar.status, 409);
        assert.equal((await emp.c.post("/api/customers").send({ name: "Hodan  Aly", confirmDuplicate: true })).status, 201);
        assert.equal((await admin.c.post("/api/customers").send({ name: "Second", phone: "+252 61 555 0101", confirmDuplicate: true })).status, 201);
    });

    test("editing contact details never touches money", async () => {
        const { admin, rice } = await shop();
        const c = await newCustomer(admin.c);
        await sell(admin.c, rice, c.id, 4, 0);
        const res = await admin.c.patch(`/api/customers/${c.id}`).send({ name: "Hodan A. Ali", address: "Hodan district", balance: 0, totalPaid: 999 });
        assert.equal(res.status, 200);
        assert.deepEqual([res.body.data.customer.name, res.body.data.customer.debt, res.body.data.customer.totalPaid], ["Hodan A. Ali", 100, 0]);
        const emp = await makeEmployee(["customers:view"]);
        assert.equal((await emp.c.patch(`/api/customers/${c.id}`).send({ name: "X Y" })).status, 403);
    });
});

describe("customer typed on the sale screen", () => {
    const sale = (c, rice, newCustomer, bags, paid) => c.post("/api/sales").send({ newCustomer, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: bags }], amountPaid: paid });

    test("a new name + phone creates the customer with the sale; the same phone later finds them", async () => {
        const { admin, rice } = await shop();
        const first = await sale(admin.c, rice, { name: "Ayaan Warsame", phone: "0615 777 888" }, 4, 40);
        assert.equal(first.status, 201, JSON.stringify(first.body));
        const created = await Customer.findOne({ phoneDigits: "0615777888" }).lean();
        assert.ok(created, "customer created");
        assert.equal(first.body.data.sale.customer.id, String(created._id));
        assert.equal((await User.countDocuments({ email: /ayaan/i })), 0, "never a login account");

        // Same phone typed differently, even with a misspelled name → same customer, no duplicate.
        const second = await sale(admin.c, rice, { name: "Ayan W", phone: "+0615-777-888" }, 1, 0);
        assert.equal(second.status, 201, JSON.stringify(second.body));
        assert.equal(second.body.data.sale.customer.id, String(created._id));
        assert.equal(await Customer.countDocuments({}), 1);
        const acc = (await admin.c.get(`/api/customers/${created._id}`)).body.data.customer;
        assert.equal(acc.debt, 60 + 25);
    });

    test("creating needs customers:create, and a failed sale creates nobody", async () => {
        const { admin, rice } = await shop();
        const cashier = await makeEmployee(["products:view", "customers:view", "sales:sell", "sales:credit"], "Cali");
        assert.equal((await sale(cashier.c, rice, { name: "New Person", phone: "0619 000 111" }, 1, 25)).status, 403);
        const tooMuch = await sale(admin.c, rice, { name: "Ghost Buyer", phone: "0619 222 333" }, 99999, 0);
        assert.notEqual(tooMuch.status, 201);
        assert.equal(await Customer.countDocuments({}), 0, "rolled back with the sale");
    });
});

describe("customers who can sign in (optional)", () => {
    test("with an email: the customer signs in with the customer password, changes it, and sees only their own account", async () => {
        const { admin, rice } = await shop();
        const res = await admin.c.post("/api/customers").send({ name: "Ayaan Warsame", phone: "0615 777 888", canSignIn: true, email: "ayaan@example.com" });
        assert.equal(res.status, 201, JSON.stringify(res.body));
        assert.deepEqual(res.body.data.customer.login, { enabled: true, email: "ayaan@example.com" });
        const other = (await admin.c.post("/api/customers").send({ name: "Someone Else", phone: "0615 000 999" })).body.data.customer;
        await sell(admin.c, rice, res.body.data.customer.id, 4, 30); // owes 70
        await sell(admin.c, rice, other.id, 2, 0);

        const c = await client();
        const login = await c.post("/api/auth/login").send({ email: "ayaan@example.com", password: "Cu12345678" });
        assert.equal(login.status, 200, JSON.stringify(login.body));
        assert.deepEqual([login.body.data.user.role, login.body.data.user.mustChangePassword], ["customer", true]);
        assert.equal((await c.get("/api/my/account")).body.error.code, "PASSWORD_CHANGE_REQUIRED");
        assert.equal((await c.post("/api/me/password").send({ newPassword: "Ayaan4Password!" })).status, 200);

        const mine = (await c.get("/api/my/account")).body.data;
        assert.equal(mine.customer.name, "Ayaan Warsame");
        assert.equal(mine.customer.debt, 70);
        assert.equal(mine.openInvoices.length, 1);
        const inv = mine.openInvoices[0];
        assert.equal((await c.get(`/api/my/sales/${inv.id}`)).status, 200);
        const othersSale = (await admin.c.get(`/api/sales?customerId=${other.id}`)).body.data.items[0];
        assert.equal((await c.get(`/api/my/sales/${othersSale.id}`)).status, 404, "never another customer's invoice");
        assert.equal((await c.get("/api/customers")).status, 403, "no staff pages");
        assert.equal((await c.get("/api/sales")).status, 403);
        assert.equal((await c.get("/api/my/statement")).body.data.statement.closingBalance, 70);
    });

    test("without an email the customer can't sign in; turning it off blocks them; reset; taken emails", async () => {
        const { admin } = await shop();
        const plain = (await admin.c.post("/api/customers").send({ name: "No Login", phone: "0611 111 111" })).body.data.customer;
        assert.equal(plain.login.enabled, false);
        assert.equal((await admin.c.post("/api/customers").send({ name: "Needs Email", phone: "0611 111 112", canSignIn: true })).status, 400);

        const on = await admin.c.post(`/api/customers/${plain.id}/login`).send({ enabled: true, email: "late@example.com" });
        assert.equal(on.status, 200, JSON.stringify(on.body));
        const c = await client();
        assert.equal((await c.post("/api/auth/login").send({ email: "late@example.com", password: "Cu12345678" })).status, 200);

        assert.equal((await admin.c.post(`/api/customers/${plain.id}/login`).send({ enabled: false })).status, 200);
        const c2 = await client();
        assert.notEqual((await c2.post("/api/auth/login").send({ email: "late@example.com", password: "Cu12345678" })).status, 200, "turned off: can't sign in");
        assert.equal((await c.get("/api/auth/me")).status, 401, "signed out everywhere");

        assert.equal((await admin.c.post(`/api/customers/${plain.id}/login`).send({ enabled: true })).status, 200, "back on, same email");
        assert.equal((await admin.c.post(`/api/customers/${plain.id}/login/reset`)).status, 200);

        const before = await Customer.countDocuments({});
        const taken = await admin.c.post("/api/customers").send({ name: "Copy Cat", phone: "0611 111 113", canSignIn: true, email: "late@example.com" });
        assert.equal(taken.status, 409);
        assert.equal(await Customer.countDocuments({}), before, "nothing half-made");

        const viewer = await makeEmployee(["products:view", "customers:view"], "Viewer");
        assert.equal((await viewer.c.post(`/api/customers/${plain.id}/login`).send({ enabled: false })).status, 403, "needs customers:edit");
    });
test("finding a customer: by part of the name, or the phone written any way (0617…, 617…, +252 617…)", async () => {
        const admin = await makeAdmin();
        await newCustomer(admin.c, "Cali Xasan Nuur", "0617 009 001");
        await newCustomer(admin.c, "Faadumo Cali", "+252 61 7009002");
        const found = async (q) => (await admin.c.get(`/api/customers?search=${encodeURIComponent(q)}&limit=6`)).body.data.items.map((c) => c.name).sort();
        assert.deepEqual(await found("cali"), ["Cali Xasan Nuur", "Faadumo Cali"]);
        assert.deepEqual(await found("xasan"), ["Cali Xasan Nuur"]);
        assert.deepEqual(await found("0617009001"), ["Cali Xasan Nuur"]);
        assert.deepEqual(await found("+252617009001"), ["Cali Xasan Nuur"], "country code ignored");
        assert.deepEqual(await found("617009002"), ["Faadumo Cali"], "leading 0 / country code ignored");
        assert.deepEqual(await found("061 700"), ["Cali Xasan Nuur", "Faadumo Cali"], "partial numbers match as you type");
    });
});
