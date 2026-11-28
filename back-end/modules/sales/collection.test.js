process.env.TEST_MODULES = "products,sales";
process.env.PRODUCTS_CURRENCY = "USD";
process.env.PRODUCTS_CURRENCY_DECIMALS = "2";

const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { resetDb, setup, teardown } = await import("../../tests/helpers.js");
const { createProduct, inDays, level, makeAdmin, makeEmployee, receive } = await import("../products/test-fixtures.js");

before(setup);
after(teardown);
beforeEach(resetDb);

const ok = (r, status = 200) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    return r.body.data;
};

describe("product collection status (separate from payment)", () => {
    test("paid in full but not collected → waiting; ticks make it partial, then collected; lists filter by it", async () => {
        const { c } = await makeAdmin();
        const rice = await createProduct(c, { productName: "Rice", levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
        const oil = await createProduct(c, { productName: "Oil", levels: [{ levelName: "Bottle", wholesalePrice: 4 }] });
        await receive(c, rice, "Bag", 20, { unitCost: 15, expiresAt: inDays(300) });
        await receive(c, oil, "Bottle", 20, { unitCost: 2, expiresAt: inDays(300) });
        const sale = ok(
            await c.post("/api/sales").send({ items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 2 }, { productId: oil.id, levelId: level(oil, "Bottle"), quantity: 3 }], amountPaid: 62 }),
            201
        ).sale;
        assert.equal(sale.status, "paid");
        assert.deepEqual([sale.collection.status, sale.collection.taken, sale.collection.total], ["waiting", 0, 2], "fully paid, nothing taken yet");

        const list = ok(await c.get("/api/sales?collection=waiting"));
        assert.deepEqual(list.items.map((s) => s.id), [sale.id]);
        assert.equal(list.totals.waitingCollection, 1);

        const one = ok(await c.put(`/api/sales/${sale.id}/items/0/taken`).send({ taken: true })).sale;
        assert.deepEqual([one.collection.status, one.collection.taken], ["partial", 1]);

        const all = ok(await c.put(`/api/sales/${sale.id}/taken`).send({ taken: true })).sale;
        assert.deepEqual([all.collection.status, all.collection.taken], ["collected", 2]);
        assert.ok(all.collection.lastTakenAt);
        assert.ok(all.items.every((i) => i.taken && i.takenBy === "Amina Admin"));
        assert.equal(ok(await c.get("/api/sales?collection=waiting")).items.length, 0);
        assert.deepEqual(ok(await c.get("/api/sales?collection=collected")).items.map((s) => s.id), [sale.id]);

        const undone = ok(await c.put(`/api/sales/${sale.id}/taken`).send({ taken: false })).sale;
        assert.equal(undone.collection.status, "waiting");
    });

    test("a pending invoice isn't ready for collection; ticking needs the deliver permission", async () => {
        const { c } = await makeAdmin();
        const rice = await createProduct(c, { productName: "Rice", levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
        await receive(c, rice, "Bag", 20, { unitCost: 15, expiresAt: inDays(300) });
        const pending = ok(await c.post("/api/sales").send({ items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 1 }], amountPaid: 0, complete: false }), 201).sale;
        assert.equal(pending.collection.status, "notReady");
        assert.equal(ok(await c.get("/api/sales?collection=waiting")).items.length, 0);
        assert.equal((await c.put(`/api/sales/${pending.id}/taken`).send({ taken: true })).status, 409);

        const done = ok(await c.post("/api/sales").send({ items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 1 }], amountPaid: 25 }), 201).sale;
        const viewer = await makeEmployee(["sales:view"]);
        assert.equal((await viewer.c.put(`/api/sales/${done.id}/taken`).send({ taken: true })).status, 403);
    });
});
