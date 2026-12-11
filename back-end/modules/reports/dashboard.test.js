process.env.TEST_MODULES = "products,sales,purchases,expenses,reports";
process.env.PRODUCTS_CURRENCY = "USD";
process.env.PRODUCTS_CURRENCY_DECIMALS = "2";

const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { resetDb, setup, teardown } = await import("../../tests/helpers.js");
const { createProduct, inDays, level, makeAdmin, makeEmployee, receive } = await import("../products/test-fixtures.js");
const { buckets, unitFor } = await import("./dashboard.js");

before(setup);
after(teardown);
beforeEach(resetDb);

const ok = (r) => {
    assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data;
};
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

describe("business dashboard", () => {
    test("every figure comes from the records: sales, profit, cash flow, debts, wallets, inventory", async () => {
        const admin = await makeAdmin();
        const c = admin.c;
        const rice = await createProduct(c, { productName: "Rice", levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
        const oil = await createProduct(c, { productName: "Oil", levels: [{ levelName: "Bottle", wholesalePrice: 4 }] });
        await receive(c, rice, "Bag", 100, { unitCost: 15, expiresAt: inDays(300) });
        await receive(c, oil, "Bottle", 50, { unitCost: 2, expiresAt: inDays(300) });
        const ali = ok(await c.post("/api/customers").send({ name: "Ali Debt", phone: "0617000001" })).customer;
        const hodan = ok(await c.post("/api/customers").send({ name: "Hodan Wallet", phone: "0617000002" })).customer;
        ok(await c.post("/api/sales").send({ customerId: ali.id, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 4 }], amountPaid: 60 })); // 100, 40 on credit
        ok(await c.post("/api/sales").send({ items: [{ productId: oil.id, levelId: level(oil, "Bottle"), quantity: 10 }], amountPaid: 40 })); // walk-in, paid
        ok(await c.post("/api/payments").send({ customerId: ali.id, amount: 20, method: "evc_plus" }));
        ok(await c.post(`/api/customers/${hodan.id}/wallet/deposit`).send({ amount: 30, method: "evc_plus" }));
        const rent = ok(await c.get("/api/expenses/categories")).items.find((x) => x.name === "Rent").id;
        ok(await c.post("/api/expenses").send({ categoryId: rent, amount: 10, method: "evc_plus" }));
        const sup = ok(await c.post("/api/suppliers").send({ name: "Bakaaro Traders" })).supplier;
        ok(await c.post("/api/purchases").send({ supplierId: sup.id, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 10, unitCost: 15, expiresAt: inDays(200).slice(0, 10) }], amountPaid: 100 })); // 150, 50 owed

        const today = iso(new Date());
        const d = ok(await c.get(`/api/reports/dashboard?from=${today}&to=${today}`));
        assert.equal(d.range.unit, "hour");
        const k = d.kpis;
        assert.deepEqual([k.sales.value, k.revenue.value, k.salesCount.value, k.pendingInvoices.value], [140, 140, 2, 0]);
        assert.deepEqual([d.finance.costOfGoods, d.finance.grossProfit, d.finance.expenses, d.finance.netProfit, k.profit.value], [80, 60, 10, 50, 50]);
        // Money in: 60 + 40 at the till + 20 debt payment + 30 advance; out: 100 to the supplier + 10 rent.
        assert.deepEqual([d.cash.customerPayments, d.cash.advances, d.cash.moneyIn, d.cash.supplierPayments, d.cash.moneyOut, d.cash.net], [120, 30, 150, 100, 110, 40]);
        assert.equal(d.cash.walletBalances, 30, "wallet money is held for the customer");
        assert.equal(d.cash.receivables, 20);
        assert.deepEqual([k.customerDebt.value, k.customerDebt.previous], [20, 0]);
        assert.deepEqual([k.supplierDebt.value, k.purchases.value], [50, 150]);
        // Stock at cost: rice 100 + 10 − 4 = 106 × 15; oil 40 × 2.
        assert.deepEqual([k.inventoryValue.value, k.inventoryValue.previous], [1670, 0]);
        assert.equal(d.inventory.value, 1670);
        assert.deepEqual([d.customers.total, d.customers.active, d.customers.new, d.customers.withDebt, d.customers.withWallet], [2, 1, 2, 1, 1]);
        assert.deepEqual([d.customers.creditGiven, d.customers.debtCollected, d.customers.collectionRate], [40, 20, 50]);
        assert.equal(d.salesAnalytics.topProducts[0].productName, "Rice");
        assert.equal(d.salesAnalytics.topProducts[0].quantity, "4 Bag");
        assert.deepEqual(d.salesAnalytics.topCustomers.map((x) => x.name), ["Ali Debt"], "walk-in sales are not a customer");
        assert.equal(d.salesAnalytics.mostProfitable[0].productName, "Rice");
        assert.equal(d.suppliers.topSuppliers[0].name, "Bakaaro Traders");
        // The series add up to the totals.
        const sum = (key) => Math.round(d.series.reduce((a, r) => a + r[key], 0) * 100) / 100;
        assert.deepEqual([sum("revenue"), sum("netProfit"), sum("moneyIn"), sum("moneyOut")], [140, 50, 150, 110]);
        assert.equal(d.series.at(-1).moneyIn !== undefined, true);
        assert.ok(d.insights.some((i) => i.id === "topProfit"));
        assert.ok(d.activity.some((a) => a.kind === "sale") && d.activity.some((a) => a.kind === "purchase") && d.activity.some((a) => a.kind === "deposit"));
        assert.deepEqual(Object.keys(d.comparisons).sort(), ["day", "month", "week", "year"]);
        assert.equal(d.comparisons.day.current.revenue, 140);

        // A range before anything happened: zeros, and balances as they were then.
        const old = iso(new Date(Date.now() - 40 * 86_400_000));
        const e = ok(await c.get(`/api/reports/dashboard?from=${old}&to=${old}`));
        assert.deepEqual([e.kpis.revenue.value, e.kpis.customerDebt.value, e.kpis.inventoryValue.value], [0, 0, 0]);
    });

    test("sections follow permissions; no dashboard permission → 403", async () => {
        await makeAdmin();
        const nobody = await makeEmployee(["products:view"]);
        assert.equal((await nobody.c.get("/api/reports/dashboard")).status, 403);
        const stock = await makeEmployee(["inventory:view-stock"], "Stock");
        const d = ok(await stock.c.get("/api/reports/dashboard"));
        assert.equal(d.kpis.revenue, undefined);
        assert.equal(d.finance, undefined);
        assert.equal(d.cash, undefined);
        assert.equal(d.inventory.value, undefined, "no stock value without inventory:view-valuation");
        assert.ok(d.inventory);
        const bad = await stock.c.get("/api/reports/dashboard?from=2026-05-02&to=2026-05-01");
        assert.equal(bad.status, 400);
    });

    test("time buckets", () => {
        const from = new Date(2026, 0, 1);
        assert.equal(unitFor(from, new Date(2026, 0, 1, 23, 59)), "hour");
        assert.equal(unitFor(from, new Date(2026, 0, 31)), "day");
        assert.equal(unitFor(from, new Date(2026, 4, 31)), "week");
        assert.equal(unitFor(from, new Date(2026, 11, 31)), "month");
        assert.equal(buckets(from, new Date(2026, 0, 31, 23), "day").length, 31);
        assert.equal(buckets(from, new Date(2026, 11, 31), "month").length, 12);
        assert.equal(buckets(from, new Date(2026, 0, 1, 23, 59), "hour").length, 24);
        const w = buckets(new Date(2026, 0, 7), new Date(2026, 0, 20), "week");
        assert.ok(w.every((x) => x.getDay() === 6), "weeks start on Saturday");
    });
});
