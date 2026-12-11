import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDb, setup, teardown } from "../../tests/helpers.js";
import { createProduct, inDays, level, makeAdmin, makeEmployee, receive } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

const categoryId = async (c, name = "Rent") => (await c.get("/api/expenses/categories")).body.data.items.find((x) => x.name === name).id;
const spend = async (c, amount, extra = {}) => c.post("/api/expenses").send({ categoryId: await categoryId(c, extra.category ?? "Rent"), amount, method: "evc_plus", description: "Shop rent", ...extra, category: undefined });

describe("expenses", () => {
    test("default categories, recording, summary and voiding with a reason", async () => {
        const admin = await makeAdmin();
        const cats = (await admin.c.get("/api/expenses/categories")).body.data.items.map((c) => c.name);
        assert.ok(cats.includes("Rent") && cats.includes("Salaries") && cats.includes("Electricity"));
        const a = await spend(admin.c, 300);
        assert.equal(a.status, 201, JSON.stringify(a.body));
        assert.match(a.body.data.expense.expenseNumber, /^EXP-\d{6}$/);
        await spend(admin.c, "45.50", { category: "Electricity", method: "edahab" });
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
        const none = await makeEmployee([], "Nobody");
        assert.equal((await none.c.get("/api/expenses")).status, 403);
    });
});

describe("daily report", () => {
    test("one day's sales, money received by method, expenses and purchases", async () => {
        const admin = await makeAdmin();
        const rice = await createProduct(admin.c, { productName: "Rice 5kg", levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
        await receive(admin.c, rice, "Bag", 100, { unitCost: 15, expiresAt: inDays(300) });
        const sell = (bags, paid, extra = {}) => admin.c.post("/api/sales").send({ items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: bags }], amountPaid: paid, ...extra });
        assert.equal((await sell(4, 100)).status, 201, "EVC Plus unless another method is chosen");
        assert.equal((await sell(2, 50, { paymentMethod: "edahab" })).status, 201);
        await spend(admin.c, 12);
        const sup = (await admin.c.post("/api/suppliers").send({ name: "Bakaro" })).body.data.supplier;
        await admin.c.post("/api/purchases").send({ supplierId: sup.id, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 2, unitCost: 15, expiresAt: inDays(300) }], amountPaid: 30 });

        const d = (await admin.c.get("/api/expenses/daily")).body.data;
        assert.deepEqual([d.sales.net, d.receivedTotal, d.expenses.total, d.purchases.total, d.purchases.paidToSuppliers], [150, 150, 12, 30, 30]);
        assert.deepEqual(d.moneyReceived, { evc_plus: 100, edahab: 50 });
        const clerk = await makeEmployee(["expenses:view"]);
        assert.equal((await clerk.c.get("/api/expenses/daily")).status, 403);
    });

    test("cash and mobile money can't be chosen any more, but old records can still be found", async () => {
        const admin = await makeAdmin();
        for (const method of ["cash", "mobile_money"]) {
            assert.equal((await spend(admin.c, 10, { method })).status, 400);
            assert.equal((await admin.c.get(`/api/expenses?method=${method}`)).status, 200);
        }
        assert.ok(!(await admin.c.get("/api/sales/settings")).body.data.paymentMethods.includes("cash"));
    });
});
