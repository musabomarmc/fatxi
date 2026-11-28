import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDb, setup, teardown } from "../../tests/helpers.js";
import { createProduct, inDays, level, makeAdmin, makeEmployee, receive } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

const categoryId = async (c, name = "Rent") => (await c.get("/api/expenses/categories")).body.data.items.find((x) => x.name === name).id;
const spend = async (c, amount, extra = {}) => c.post("/api/expenses").send({ categoryId: await categoryId(c, extra.category ?? "Rent"), amount, method: "cash", description: "Shop rent", ...extra, category: undefined });

describe("expenses", () => {
    test("default categories, recording, summary and voiding with a reason", async () => {
        const admin = await makeAdmin();
        const cats = (await admin.c.get("/api/expenses/categories")).body.data.items.map((c) => c.name);
        assert.ok(cats.includes("Rent") && cats.includes("Salaries") && cats.includes("Electricity"));
        const a = await spend(admin.c, 300);
        assert.equal(a.status, 201, JSON.stringify(a.body));
        assert.match(a.body.data.expense.expenseNumber, /^EXP-\d{6}$/);
        await spend(admin.c, "45.50", { category: "Electricity", method: "mobile_money" });
        let sum = (await admin.c.get("/api/expenses/summary")).body.data;
        assert.equal(sum.total, 345.5);
        assert.deepEqual(sum.byCategory.map((x) => x.category), ["Rent", "Electricity"]);

        assert.equal((await admin.c.post(`/api/expenses/${a.body.data.expense.id}/void`).send({ reason: "" })).status, 400);
        const v = await admin.c.post(`/api/expenses/${a.body.data.expense.id}/void`).send({ reason: "Entered twice" });
        assert.equal(v.body.data.expense.voided, true);
        assert.equal((await admin.c.post(`/api/expenses/${a.body.data.expense.id}/void`).send({ reason: "Again" })).status, 409);
        sum = (await admin.c.get("/api/expenses/summary")).body.data;
        assert.equal(sum.total, 45.5, "voided expenses don't count");
        const list = (await admin.c.get("/api/expenses")).body.data;
        assert.equal(list.items.length, 2, "voided expenses stay in the history");
        assert.equal(list.totals.amount, 45.5);

        const dup = await admin.c.post("/api/expenses/categories").send({ name: "rent" });
        assert.equal(dup.status, 409);
        assert.equal((await admin.c.post("/api/expenses/categories").send({ name: "Internet" })).status, 201);
    });

    test("permissions", async () => {
        await makeAdmin();
        const clerk = await makeEmployee(["expenses:view"]);
        assert.equal((await clerk.c.get("/api/expenses")).status, 200);
        assert.equal((await spend(clerk.c, 10)).status, 403);
        assert.equal((await clerk.c.post("/api/expenses/categories").send({ name: "Snacks" })).status, 403);
        assert.equal((await clerk.c.get("/api/cash/current")).status, 403);
        const none = await makeEmployee([], "Nobody");
        assert.equal((await none.c.get("/api/expenses")).status, 403);
    });
});

describe("cash register", () => {
    test("expected cash counts every cash movement; the difference shows a shortage", async () => {
        const admin = await makeAdmin();
        const rice = await createProduct(admin.c, { productName: "Rice 5kg", levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
        await receive(admin.c, rice, "Bag", 100, { unitCost: 15, expiresAt: inDays(300) });
        assert.equal((await admin.c.post("/api/cash/close").send({ countedCash: 0 })).status, 409, "nothing to close");

        const open = await admin.c.post("/api/cash/open").send({ openingFloat: 50 });
        assert.equal(open.status, 201, JSON.stringify(open.body));
        assert.match(open.body.data.session.sessionNumber, /^CSH-\d{6}$/);
        assert.equal((await admin.c.post("/api/cash/open").send({ openingFloat: 10 })).status, 409, "only one drawer open");

        const sell = (bags, paid, method = "cash", customerId = null) => admin.c.post("/api/sales").send({ customerId, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: bags }], amountPaid: paid, paymentMethod: method });
        await sell(4, 100); // +100 cash
        await sell(2, 50, "mobile_money"); // not cash
        const cust = (await admin.c.post("/api/customers").send({ name: "Hodan Ali", phone: "0611" })).body.data.customer;
        await sell(2, 0, "cash", cust.id);
        await admin.c.post("/api/payments").send({ customerId: cust.id, amount: 30, method: "cash" }); // +30
        const walkIn = (await sell(1, 25)).body.data.sale; // +25
        await admin.c.post(`/api/sales/${walkIn.id}/returns`).send({ cancel: true, refundMethod: "cash", reason: "Wrong item" }); // −25
        const sup = (await admin.c.post("/api/suppliers").send({ name: "Bakaro" })).body.data.supplier;
        await admin.c.post("/api/purchases").send({ supplierId: sup.id, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 2, unitCost: 15, expiresAt: inDays(300) }], amountPaid: 30, paymentMethod: "cash" }); // −30
        await spend(admin.c, 12); // −12
        await spend(admin.c, 99, { method: "bank_transfer" }); // not cash
        await admin.c.post("/api/cash/entries").send({ direction: "out", amount: 20, reason: "Bank deposit" }); // −20
        await admin.c.post("/api/cash/entries").send({ direction: "in", amount: 5, reason: "Change from bank" }); // +5

        const cur = (await admin.c.get("/api/cash/current")).body.data.session;
        const b = cur.breakdown;
        assert.deepEqual([b.salesCash, b.debtCollected, b.refunds, b.supplierPayments, b.expenses, b.cashIn, b.cashOut], [125, 30, 25, 30, 12, 5, 20]);
        assert.equal(cur.expectedCash, 50 + 125 + 30 - 25 - 30 - 12 + 5 - 20); // 123

        const closed = await admin.c.post("/api/cash/close").send({ countedCash: 120, notes: "Short by 3" });
        assert.equal(closed.status, 200, JSON.stringify(closed.body));
        assert.deepEqual([closed.body.data.session.expectedCash, closed.body.data.session.countedCash, closed.body.data.session.difference, closed.body.data.session.status], [123, 120, -3, "closed"]);
        assert.equal((await admin.c.get("/api/cash/current")).body.data.session, null);

        const daily = (await admin.c.get("/api/cash/daily")).body.data;
        assert.equal(daily.sessions.length, 1);
        assert.equal(daily.sales.net, 225 - 25);
        assert.equal(daily.expenses.total, 111);
        assert.equal(daily.moneyReceived.cash, 125 + 30);
        assert.equal(daily.moneyReceived.mobile_money, 50);
        assert.equal(daily.purchases.total, 30);
        assert.equal((await admin.c.get("/api/cash/sessions")).body.data.items[0].difference, -3);
    });

    test("cash in/out needs an open drawer and a reason", async () => {
        const admin = await makeAdmin();
        assert.equal((await admin.c.post("/api/cash/entries").send({ direction: "in", amount: 5, reason: "Float" })).status, 409);
        await admin.c.post("/api/cash/open").send({ openingFloat: 0 });
        assert.equal((await admin.c.post("/api/cash/entries").send({ direction: "in", amount: 5, reason: "" })).status, 400);
        const cashier = await makeEmployee(["cash:register"]);
        assert.equal((await cashier.c.post("/api/cash/entries").send({ direction: "out", amount: 5, reason: "Tea for staff" })).status, 201);
        assert.equal((await cashier.c.get("/api/cash/sessions")).status, 403, "reports need cash:view");
    });
});
