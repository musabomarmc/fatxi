import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDb, setup, teardown } from "../../tests/helpers.js";
import { LedgerEntry } from "./models.js";
import { createProduct, inDays, level, makeAdmin, makeEmployee, receive, stockOf } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

/** Rice: 1 Bag = 25.00, 200 Bags in stock. Oil: 1 Bottle = 10.00, 50 in stock. */
async function shop() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", tracksExpiry: true, levels: [{ levelName: "Bag", wholesalePrice: 25 }, { levelName: "Sack", conversionQuantity: 10, wholesalePrice: 240 }] });
    const oil = await createProduct(admin.c, { productName: "Cooking Oil", tracksExpiry: false, levels: [{ levelName: "Bottle", wholesalePrice: 10 }] });
    await receive(admin.c, rice, "Bag", 200, { unitCost: 15, expiresAt: inDays(300) });
    await receive(admin.c, oil, "Bottle", 50, { unitCost: 6 });
    return { admin, rice, oil };
}
const newCustomer = async (c, name = "Hodan Ali", phone = "+252 61 555 0101") => (await c.post("/api/customers").send({ name, phone })).body.data.customer;
const bags = (rice, quantity, extra = {}) => ({ productId: rice.id, levelId: level(rice, "Bag"), quantity, ...extra });
const account = async (c, id) => (await c.get(`/api/customers/${id}`)).body.data.customer;
const invoice = async (c, id) => (await c.get(`/api/sales/${id}`)).body.data;
const lineOf = (sale, rice) => ({ itemIndex: 0, productId: rice.id, levelId: level(rice, "Bag") });

describe("pending → completed", () => {
    test("a pending invoice holds stock but owes nothing; completing it pays part and registers the rest as debt", async () => {
        const { admin, rice } = await shop();
        const a = await newCustomer(admin.c);
        const r = await admin.c.post("/api/sales").send({ customerId: a.id, items: [bags(rice, 4)], complete: false });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const s = r.body.data.sale;
        assert.deepEqual([s.stage, s.status, s.total, s.pendingAmount, s.balanceDue, s.completed], ["pending", "pending", 100, 100, 0, false]);
        assert.equal(await stockOf(admin.c, rice), 196, "stock is held for the customer");
        let acc = await account(admin.c, a.id);
        assert.deepEqual([acc.debt, acc.totalPurchases, acc.salesCount], [0, 0, 0], "nothing owed yet");
        assert.equal(await LedgerEntry.countDocuments(), 0);
        assert.equal((await admin.c.get("/api/finance/summary")).body.data.salesToday, 0, "not a sale yet");
        assert.equal((await admin.c.get("/api/sales?status=pending")).body.data.items.length, 1);

        // Ticks only after completion.
        assert.equal((await admin.c.put(`/api/sales/${s.id}/items/0/taken`).send({ taken: true })).status, 409);

        const done = await admin.c.post(`/api/sales/${s.id}/complete`).send({ amountPaid: 40 });
        assert.equal(done.status, 200, JSON.stringify(done.body));
        assert.deepEqual([done.body.data.sale.stage, done.body.data.sale.status, done.body.data.sale.balanceDue, done.body.data.sale.pendingAmount], ["completed", "partial", 60, 0]);
        acc = await account(admin.c, a.id);
        assert.deepEqual([acc.debt, acc.totalPurchases, acc.totalPaid, acc.salesCount], [60, 100, 40, 1]);
        assert.equal((await admin.c.get("/api/finance/summary")).body.data.salesToday, 100);
        assert.equal((await admin.c.post(`/api/sales/${s.id}/complete`).send({ amountPaid: 0 })).status, 409, "nothing left waiting");
    });

    test("a walk-in pending invoice can only be completed with full payment; complete:true still works in one step", async () => {
        const { admin, rice } = await shop();
        const s = (await admin.c.post("/api/sales").send({ items: [bags(rice, 2)], complete: false })).body.data.sale;
        assert.equal((await admin.c.post(`/api/sales/${s.id}/complete`).send({ amountPaid: 10 })).status, 400);
        assert.equal((await admin.c.post(`/api/sales/${s.id}/complete`).send({ amountPaid: 50 })).body.data.sale.status, "paid");
        const one = await admin.c.post("/api/sales").send({ items: [bags(rice, 1)], amountPaid: 25 });
        assert.deepEqual([one.status, one.body.data.sale.stage, one.body.data.sale.status], [201, "completed", "paid"]);
        assert.equal((await admin.c.post("/api/sales").send({ items: [bags(rice, 1)] })).status, 400, "completing needs the amount received");
    });

    test("a pending invoice can be cancelled: stock goes back and it never counts as a sale", async () => {
        const { admin, rice } = await shop();
        const s = (await admin.c.post("/api/sales").send({ items: [bags(rice, 5)], complete: false })).body.data.sale;
        assert.equal((await admin.c.post(`/api/sales/${s.id}/returns`).send({ cancel: true, reason: "test" })).status, 409, "returns are for completed invoices");
        const c = await admin.c.post(`/api/sales/${s.id}/cancel`).send({ reason: "Customer left" });
        assert.equal(c.status, 200, JSON.stringify(c.body));
        assert.deepEqual([c.body.data.sale.stage, c.body.data.sale.status], ["cancelled", "cancelled"]);
        assert.equal(await stockOf(admin.c, rice), 200);
        assert.equal((await admin.c.post(`/api/sales/${s.id}/complete`).send({ amountPaid: 125 })).status, 409);
    });
});

describe("ticking what the customer took", () => {
    test("tick and untick per product; ticked products can't be reduced or removed by an edit", async () => {
        const { admin, rice, oil } = await shop();
        const a = await newCustomer(admin.c);
        const s = (await admin.c.post("/api/sales").send({ customerId: a.id, items: [bags(rice, 4), { productId: oil.id, levelId: level(oil, "Bottle"), quantity: 2 }], amountPaid: 120 })).body.data.sale;
        assert.deepEqual(s.items.map((i) => i.taken), [false, false], "unknown until ticked");
        const t = await admin.c.put(`/api/sales/${s.id}/items/0/taken`).send({ taken: true });
        assert.equal(t.status, 200, JSON.stringify(t.body));
        assert.deepEqual(t.body.data.sale.items.map((i) => i.taken), [true, false]);
        assert.ok(t.body.data.sale.items[0].takenBy);

        const reduce = await admin.c.put(`/api/sales/${s.id}`).send({ items: [{ ...lineOf(s, rice), quantity: 3 }, { itemIndex: 1, productId: oil.id, levelId: level(oil, "Bottle"), quantity: 2 }] });
        assert.equal(reduce.status, 400, "already taken → use Return");
        const remove = await admin.c.put(`/api/sales/${s.id}`).send({ items: [{ itemIndex: 1, productId: oil.id, levelId: level(oil, "Bottle"), quantity: 2 }] });
        assert.equal(remove.status, 400);

        const untick = await admin.c.put(`/api/sales/${s.id}/items/0/taken`).send({ taken: false });
        assert.deepEqual(untick.body.data.sale.items.map((i) => i.taken), [false, false]);

        const clerk = await makeEmployee(["sales:view"], "Clerk");
        assert.equal((await clerk.c.put(`/api/sales/${s.id}/items/1/taken`).send({ taken: true })).status, 403);
    });
});

describe("editing a completed invoice", () => {
    test("total goes up → the difference waits until it is paid or registered as debt", async () => {
        const { admin, rice, oil } = await shop();
        const a = await newCustomer(admin.c);
        const s = (await admin.c.post("/api/sales").send({ customerId: a.id, items: [bags(rice, 4)], amountPaid: 100 })).body.data.sale;
        const e = await admin.c.put(`/api/sales/${s.id}`).send({ items: [{ ...lineOf(s, rice), quantity: 6 }, { productId: oil.id, levelId: level(oil, "Bottle"), quantity: 1 }] });
        assert.equal(e.status, 200, JSON.stringify(e.body));
        const sale = e.body.data.sale;
        assert.deepEqual([sale.total, sale.pendingAmount, sale.stage, sale.status, sale.balanceDue], [160, 60, "pending", "paid", 0]);
        assert.equal(await stockOf(admin.c, rice), 194);
        assert.equal(await stockOf(admin.c, oil), 49);
        assert.equal((await account(admin.c, a.id)).debt, 0, "nothing owed until the difference is settled");

        const done = (await admin.c.post(`/api/sales/${s.id}/complete`).send({ amountPaid: 0 })).body.data.sale;
        assert.deepEqual([done.stage, done.status, done.balanceDue, done.pendingAmount], ["completed", "partial", 60, 0]);
        const acc = await account(admin.c, a.id);
        assert.deepEqual([acc.debt, acc.totalPurchases, acc.salesCount], [60, 160, 1], "still one sale");
        assert.ok(done.changes.some((c) => c.kind === "edit"));
    });

    test("total goes down → reduces the debt first, the rest becomes store credit; stock comes back", async () => {
        const { admin, rice } = await shop();
        const a = await newCustomer(admin.c);
        const s = (await admin.c.post("/api/sales").send({ customerId: a.id, items: [bags(rice, 4)], amountPaid: 40 })).body.data.sale; // owes 60
        const e = await admin.c.put(`/api/sales/${s.id}`).send({ items: [{ ...lineOf(s, rice), quantity: 1 }] }); // now 25
        assert.equal(e.status, 200, JSON.stringify(e.body));
        const sale = e.body.data.sale;
        assert.deepEqual([sale.total, sale.balanceDue, sale.amountPaid, sale.status, sale.stage], [25, 0, 25, "paid", "completed"]);
        assert.equal(e.body.data.saleReturn.refundAmount, 15);
        assert.equal(await stockOf(admin.c, rice), 199);
        const acc = await account(admin.c, a.id);
        assert.deepEqual([acc.debt, acc.storeCredit, acc.totalPurchases], [0, 15, 25]);
        const rec = (await admin.c.get("/api/finance/reconcile")).body.data;
        assert.deepEqual(rec.mismatches, [], "ledger matches balances");
    });

    test("a decrease first cancels a difference that is still waiting; returns do too", async () => {
        const { admin, rice } = await shop();
        const a = await newCustomer(admin.c);
        const s = (await admin.c.post("/api/sales").send({ customerId: a.id, items: [bags(rice, 2)], amountPaid: 50 })).body.data.sale;
        await admin.c.put(`/api/sales/${s.id}`).send({ items: [{ ...lineOf(s, rice), quantity: 6 }] }); // +100 waiting
        const down = (await admin.c.put(`/api/sales/${s.id}`).send({ items: [{ ...lineOf(s, rice), quantity: 4 }] })).body.data.sale;
        assert.deepEqual([down.total, down.pendingAmount, down.stage, down.amountPaid], [100, 50, "pending", 50]);
        const ret = await admin.c.post(`/api/sales/${s.id}/returns`).send({ items: [{ itemIndex: 0, quantity: 1 }], reason: "Torn bag" });
        assert.equal(ret.status, 201, JSON.stringify(ret.body));
        const after1 = (await invoice(admin.c, s.id)).sale;
        assert.deepEqual([after1.pendingAmount, after1.balanceDue, after1.stage], [25, 0, "pending"]);
        assert.deepEqual([(await account(admin.c, a.id)).debt, (await account(admin.c, a.id)).storeCredit], [0, 0], "the return only cancelled the waiting part");
    });

    test("a pending invoice can be edited freely; completed invoices need 'Edit completed invoices'", async () => {
        const { admin, rice } = await shop();
        const cashier = await makeEmployee(["products:view", "customers:view", "sales:sell", "sales:view"], "Cali");
        const p = (await cashier.c.post("/api/sales").send({ items: [bags(rice, 2)], complete: false })).body.data.sale;
        const e = await cashier.c.put(`/api/sales/${p.id}`).send({ items: [{ ...lineOf(p, rice), quantity: 3 }] });
        assert.equal(e.status, 200, JSON.stringify(e.body));
        assert.deepEqual([e.body.data.sale.total, e.body.data.sale.pendingAmount, e.body.data.sale.stage], [75, 75, "pending"]);
        await cashier.c.post(`/api/sales/${p.id}/complete`).send({ amountPaid: 75 });
        assert.equal((await cashier.c.put(`/api/sales/${p.id}`).send({ items: [{ ...lineOf(p, rice), quantity: 4 }] })).status, 403);
        assert.equal((await admin.c.put(`/api/sales/${p.id}`).send({ items: [{ ...lineOf(p, rice), quantity: 3 }] })).status, 400, "nothing changed");
    });

    test("removing a line keeps line numbers stable for later returns", async () => {
        const { admin, rice, oil } = await shop();
        const a = await newCustomer(admin.c);
        const s = (await admin.c.post("/api/sales").send({ customerId: a.id, items: [{ productId: oil.id, levelId: level(oil, "Bottle"), quantity: 3 }, bags(rice, 2)], amountPaid: 80 })).body.data.sale;
        const e = await admin.c.put(`/api/sales/${s.id}`).send({ items: [{ itemIndex: 1, productId: rice.id, levelId: level(rice, "Bag"), quantity: 2 }] });
        assert.equal(e.status, 200, JSON.stringify(e.body));
        assert.deepEqual(e.body.data.sale.items.map((i) => [i.removed, i.quantity]), [[true, 0], [false, 2]]);
        assert.equal(await stockOf(admin.c, oil), 50);
        const ret = await admin.c.post(`/api/sales/${s.id}/returns`).send({ items: [{ itemIndex: 1, quantity: 1 }], reason: "Wrong rice" });
        assert.equal(ret.status, 201, JSON.stringify(ret.body));
        assert.equal(await stockOf(admin.c, rice), 199);
    });
});
