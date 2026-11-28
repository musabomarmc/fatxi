// Customer Wallet: advance deposits, automatic use, overpayments (debts first), refunds, adjustments.
process.env.TEST_MODULES = "products,sales,expenses";
process.env.PRODUCTS_CURRENCY = "USD";
process.env.PRODUCTS_CURRENCY_DECIMALS = "2";
const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const mongoose = (await import("mongoose")).default;
const { resetDb, setup, teardown } = await import("../../tests/helpers.js");
const { Customer, WalletTransaction } = await import("./models.js");
const { createProduct, inDays, level, makeAdmin, makeEmployee, receive } = await import("../products/test-fixtures.js");
const { up } = await import("../../migrations/014-customer-wallet.js");

before(setup);
after(teardown);
beforeEach(resetDb);

/** A Bag costs 10.00 to sell; 500 Bags in stock. */
async function shop() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", levels: [{ levelName: "Bag", wholesalePrice: 10 }] });
    await receive(admin.c, rice, "Bag", 500, { unitCost: 6, expiresAt: inDays(300) });
    const cust = (await admin.c.post("/api/customers").send({ name: "Hodan Ali", phone: "0615 555 0101" })).body.data.customer;
    return { admin, rice, cust };
}
const sell = (c, rice, customerId, bags, paid, extra = {}) => c.post("/api/sales").send({ customerId, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: bags }], amountPaid: paid, ...extra });
const wallet = async (c, id) => (await c.get(`/api/customers/${id}/wallet`)).body.data;
const account = async (c, id) => (await c.get(`/api/customers/${id}`)).body.data.customer;
const deposit = (c, id, amount, extra = {}) => c.post(`/api/customers/${id}/wallet/deposit`).send({ amount, method: "cash", ...extra });
const reconciled = async (c) => assert.deepEqual((await c.get("/api/finance/reconcile")).body.data.mismatches, [], "ledger and balances agree");

describe("Customer Wallet", () => {
    test("deposit 100, buy 60 → 40 left; the deposit is not revenue; every step is a transaction", async () => {
        const { admin, rice, cust } = await shop();
        const d = await deposit(admin.c, cust.id, 100);
        assert.equal(d.status, 201, JSON.stringify(d.body));
        assert.match(d.body.data.payment.receiptNumber, /^RCT-/);
        let w = await wallet(admin.c, cust.id);
        assert.deepEqual([w.balance, w.items[0].type], [100, "DEPOSIT"]);
        const s = (await sell(admin.c, rice, cust.id, 6, 0)).body.data.sale; // 60, paid from the wallet automatically
        assert.deepEqual([s.status, s.balanceDue, s.creditApplied], ["paid", 0, 60]);
        w = await wallet(admin.c, cust.id);
        assert.deepEqual([w.balance, w.items[0].type, w.items[0].amount, w.items[0].invoiceNumber], [40, "PURCHASE", -60, s.invoiceNumber]);
        const acc = await account(admin.c, cust.id);
        assert.deepEqual([acc.wallet, acc.debt, acc.totalPurchases], [40, 0, 60]);
        const sum = (await admin.c.get("/api/finance/summary")).body.data;
        assert.equal(sum.salesToday, 60, "only the sale is revenue — the deposit isn't");
        await reconciled(admin.c);
    });

    test("example 1 — invoice 80, pays 100: invoice paid, 20 into the wallet with its source invoice", async () => {
        const { admin, rice, cust } = await shop();
        assert.equal((await sell(admin.c, rice, cust.id, 8, 100)).status, 400, "without asking, extra money is refused (give change)");
        const s = (await sell(admin.c, rice, cust.id, 8, 100, { extraToWallet: true })).body.data.sale;
        assert.deepEqual([s.status, s.amountPaid, s.balanceDue], ["paid", 80, 0]);
        const w = await wallet(admin.c, cust.id);
        assert.deepEqual([w.balance, w.items[0].type, w.items[0].amount, w.items[0].invoiceNumber], [20, "OVERPAYMENT", 20, s.invoiceNumber]);
        assert.ok(w.items[0].receiptNumber);
        await reconciled(admin.c);
    });

    test("example 2 — 30 already in the wallet, invoice 150, pays 200 → wallet 80", async () => {
        const { admin, rice, cust } = await shop();
        await deposit(admin.c, cust.id, 30);
        await sell(admin.c, rice, cust.id, 15, 200, { extraToWallet: true });
        assert.equal((await wallet(admin.c, cust.id)).balance, 80);
        await reconciled(admin.c);
    });

    test("example 3 — invoice 100, pays 60: nothing goes into the wallet, 40 is debt", async () => {
        const { admin, rice, cust } = await shop();
        await sell(admin.c, rice, cust.id, 10, 60);
        const acc = await account(admin.c, cust.id);
        assert.deepEqual([acc.wallet, acc.debt], [0, 40]);
        assert.equal((await wallet(admin.c, cust.id)).items.length, 0);
    });

    test("debts first: extra money pays this invoice, then other debts (oldest first), then the wallet", async () => {
        const { admin, rice, cust } = await shop();
        const old = (await sell(admin.c, rice, cust.id, 5, 0)).body.data.sale; // owes 50
        const s = (await sell(admin.c, rice, cust.id, 8, 150, { extraToWallet: true })).body.data.sale; // 80 + 50 + 20
        assert.equal(s.balanceDue, 0);
        assert.equal((await admin.c.get(`/api/sales/${old.id}`)).body.data.sale.balanceDue, 0, "the older debt was paid");
        const acc = await account(admin.c, cust.id);
        assert.deepEqual([acc.debt, acc.wallet], [0, 20]);
        await reconciled(admin.c);
    });

    test("a payment bigger than the debt: debt paid, the rest into the wallet (never lost)", async () => {
        const { admin, rice, cust } = await shop();
        await sell(admin.c, rice, cust.id, 4, 0); // owes 40
        const p = (await admin.c.post("/api/payments").send({ customerId: cust.id, amount: 100, method: "cash" })).body.data.payment;
        assert.equal(p.creditAdded, 60);
        const acc = await account(admin.c, cust.id);
        assert.deepEqual([acc.debt, acc.wallet], [0, 60]);
        assert.equal((await wallet(admin.c, cust.id)).items[0].type, "OVERPAYMENT");
        await reconciled(admin.c);
    });

    test("an advance while owing pays the debt first; only the rest goes into the wallet", async () => {
        const { admin, rice, cust } = await shop();
        await sell(admin.c, rice, cust.id, 4, 0); // owes 40
        const d = (await deposit(admin.c, cust.id, 100)).body.data;
        assert.equal(d.paidDebts.length, 1);
        const acc = await account(admin.c, cust.id);
        assert.deepEqual([acc.debt, acc.wallet], [0, 60]);
        await reconciled(admin.c);
    });

    test("a return refunded into the wallet pays other debts first", async () => {
        const { admin, rice, cust } = await shop();
        const paidSale = (await sell(admin.c, rice, cust.id, 3, 30)).body.data.sale; // fully paid 30
        await sell(admin.c, rice, cust.id, 2, 0); // owes 20
        await admin.c.post(`/api/sales/${paidSale.id}/returns`).send({ cancel: true, refundMethod: "store_credit", reason: "Wrong product" });
        const acc = await account(admin.c, cust.id);
        assert.deepEqual([acc.debt, acc.wallet], [0, 10], "30 back: 20 paid the other debt, 10 left");
        await reconciled(admin.c);
    });

    test("use the wallet on chosen invoices (partial), refund unused money in cash, adjust with a reason", async () => {
        const { admin, rice, cust } = await shop();
        const a = (await sell(admin.c, rice, cust.id, 5, 0, { useWallet: false })).body.data.sale; // owes 50
        await deposit(admin.c, cust.id, 0.01); // tiny: debts first → pays 0.01 of a
        let acc = await account(admin.c, cust.id);
        assert.equal(acc.debt, 49.99);
        // A fresh customer with money in the wallet and a debt left on purpose.
        const b = (await admin.c.post("/api/customers").send({ name: "Bashir", phone: "0615 777 888" })).body.data.customer;
        await deposit(admin.c, b.id, 70);
        const inv = (await sell(admin.c, rice, b.id, 6, 0, { useWallet: false })).body.data.sale; // owes 60, wallet 70 kept
        const pay = await admin.c.post(`/api/customers/${b.id}/wallet/pay`).send({ allocations: [{ saleId: inv.id, amount: 25 }] });
        assert.equal(pay.status, 200, JSON.stringify(pay.body));
        acc = await account(admin.c, b.id);
        assert.deepEqual([acc.debt, acc.wallet], [35, 45]);
        assert.equal((await admin.c.post(`/api/customers/${b.id}/wallet/refund`).send({ amount: 50, method: "cash", reason: "Wants it back" })).status, 409, "more than the wallet holds");
        assert.equal((await admin.c.post(`/api/customers/${b.id}/wallet/refund`).send({ amount: 15, method: "cash" })).status, 400, "a reason is required");
        assert.equal((await admin.c.post(`/api/customers/${b.id}/wallet/refund`).send({ amount: 15, method: "cash", reason: "Wants it back" })).status, 201);
        assert.equal((await admin.c.post(`/api/customers/${b.id}/wallet/adjust`).send({ amount: -5, reason: "Counted wrong" })).status, 201);
        const w = await wallet(admin.c, b.id);
        assert.equal(w.balance, 25);
        assert.deepEqual(w.items.slice(0, 2).map((t) => t.type), ["ADJUSTMENT", "REFUND"]);
        const cash = (await admin.c.get("/api/cash/flow").catch(() => null))?.body?.data;
        if (cash?.walletRefunds !== undefined) assert.equal(cash.walletRefunds, 15);
        await reconciled(admin.c);
        assert.ok(a.id);
    });

    test("the same money can't be used twice — two refunds at once, only one succeeds", async () => {
        const { admin, cust } = await shop();
        await deposit(admin.c, cust.id, 60);
        const [r1, r2] = await Promise.all([1, 2].map(() => admin.c.post(`/api/customers/${cust.id}/wallet/refund`).send({ amount: 40, method: "cash", reason: "Closing account" })));
        assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
        assert.equal((await Customer.findById(cust.id).lean()).wallet, 2000, "20.00 left, never negative");
    });

    test("reversing a deposit takes the money back out; refused once it was spent", async () => {
        const { admin, rice, cust } = await shop();
        const d1 = (await deposit(admin.c, cust.id, 30)).body.data.payment;
        assert.equal((await admin.c.post(`/api/payments/${d1.id}/reverse`).send({ reason: "Entered twice" })).status, 200);
        assert.equal((await account(admin.c, cust.id)).wallet, 0);
        const d2 = (await deposit(admin.c, cust.id, 30)).body.data.payment;
        await sell(admin.c, rice, cust.id, 2, 0); // uses 20 of it
        assert.equal((await admin.c.post(`/api/payments/${d2.id}/reverse`).send({ reason: "Mistake" })).status, 409);
        await reconciled(admin.c);
    });

    test("only permitted staff refund or adjust; the wallet survives a suspended account", async () => {
        const { admin, cust } = await shop();
        await deposit(admin.c, cust.id, 50);
        const e = await makeEmployee(["customers:view", "customers:debts", "payments:receive"]);
        assert.equal((await e.c.post(`/api/customers/${cust.id}/wallet/refund`).send({ amount: 5, method: "cash", reason: "Asked" })).status, 403);
        assert.equal((await e.c.post(`/api/customers/${cust.id}/wallet/adjust`).send({ amount: 5, reason: "Asked" })).status, 403);
        await admin.c.put(`/api/customers/${cust.id}/rules`).send({ accountStatus: "suspended", reason: "Late payments" });
        assert.equal((await account(admin.c, cust.id)).wallet, 50);
        assert.equal((await admin.c.post(`/api/customers/${cust.id}/wallet/refund`).send({ amount: 50, method: "cash", reason: "Closing account" })).status, 201);
    });

    test("the 014 migration moves old store credit into the wallet, once", async () => {
        const { admin, cust } = await shop();
        await Customer.updateOne({ _id: cust.id }, { $set: { balance: -2500 }, $unset: { wallet: 1 } });
        await mongoose.connection.db.collection("customer_ledger").insertOne({ customer: new mongoose.Types.ObjectId(cust.id), type: "RETURN", amount: -2500, balanceAfter: -2500, actor: new mongoose.Types.ObjectId(), actorName: "x", createdAt: new Date() });
        assert.equal((await up(mongoose.connection.db)).customers, 1);
        assert.equal((await up(mongoose.connection.db)).customers, 0);
        const c = await Customer.findById(cust.id).lean();
        assert.deepEqual([c.balance, c.wallet], [0, 2500]);
        assert.equal((await WalletTransaction.findOne({ customer: c._id }).lean()).type, "CARRIED_OVER");
        await reconciled(admin.c);
    });
});
