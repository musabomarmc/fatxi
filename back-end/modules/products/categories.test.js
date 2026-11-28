process.env.TEST_MODULES = "products";
process.env.PRODUCTS_CURRENCY = "USD";
process.env.PRODUCTS_CURRENCY_DECIMALS = "2";

const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { registerUser, resetDb, setup, teardown } = await import("../../tests/helpers.js");
const { User } = await import("../../models/user.model.js");
const { makeAdmin, makeEmployee, LEVELS } = await import("./test-fixtures.js");

before(setup);
after(teardown);
beforeEach(resetDb);

const ok = (r, status = 200) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    return r.body.data;
};
const newProduct = async (c, categoryId, productName) => ok(await c.post("/api/products").send({ categoryId, productName, tracksExpiry: false, levels: LEVELS() }), 201).product;

describe("product categories: delete → Recycle Bin", () => {
    test("delete moves products to another category, then restore and permanent delete", async () => {
        const admin = await makeAdmin();
        const c = admin.c;
        const drinks = ok(await c.post("/api/product-categories").send({ name: "Drinks" }), 201).category;
        const food = ok(await c.post("/api/product-categories").send({ name: "Food" }), 201).category;
        const juice = await newProduct(c, drinks.id, "Mango Juice");

        // A category with products can't be deleted without saying where they go.
        const blocked = await c.post(`/api/product-categories/${drinks.id}/delete`).send({ confirmText: "DELETE" });
        assert.equal(blocked.status, 409);
        assert.equal(blocked.body.error.code, "CATEGORY_HAS_PRODUCTS");
        assert.equal((await c.post(`/api/product-categories/${drinks.id}/delete`).send({ moveTo: drinks.id, confirmText: "DELETE" })).status, 400);

        const del = ok(await c.post(`/api/product-categories/${drinks.id}/delete`).send({ moveTo: food.id, confirmText: "DELETE" }));
        assert.equal(del.movedProducts, 1);
        assert.equal(del.movedTo.name, "Food");
        const moved = ok(await c.get(`/api/products/${juice.id}`)).product;
        assert.equal(moved.category.name, "Food");

        // Gone from the pickers, shown in the Recycle Bin with who deleted it.
        assert.ok(!ok(await c.get("/api/product-categories")).items.some((x) => x.name === "Drinks"));
        const bin = ok(await c.get("/api/product-categories/recycle-bin")).items;
        assert.equal(bin.length, 1);
        assert.equal(bin[0].name, "Drinks");
        assert.ok(bin[0].deletedAt);
        assert.equal(bin[0].deletedBy.name, "Amina Admin");
        // Its name is taken while it is in the bin.
        assert.equal((await c.post("/api/product-categories").send({ name: "drinks" })).status, 409);

        // Restore brings it back.
        ok(await c.post(`/api/product-categories/${drinks.id}/restore`).send({}));
        assert.ok(ok(await c.get("/api/product-categories")).items.some((x) => x.name === "Drinks"));
        assert.equal((await c.post(`/api/product-categories/${drinks.id}/restore`).send({})).status, 409);

        // Permanent delete: super admin only, from the bin, name typed back.
        ok(await c.post(`/api/product-categories/${drinks.id}/delete`).send({ confirmText: "DELETE" }));
        assert.equal((await c.post(`/api/product-categories/${drinks.id}/purge`).send({ confirmText: "PERMANENTLY DELETE" })).status, 403, "admins can't purge");
        const boss = await registerUser({ firstName: "Sam", lastName: "Owner" });
        await User.updateOne({ email: boss.email }, { role: "super_admin" });
        assert.equal((await boss.c.post(`/api/product-categories/${drinks.id}/purge`).send({ confirmText: "PERMANENTLY" })).status, 400);
        ok(await boss.c.post(`/api/product-categories/${drinks.id}/purge`).send({ confirmText: "PERMANENTLY DELETE" }));
        assert.equal(ok(await c.get("/api/product-categories/recycle-bin")).items.length, 0);
    });

    test("a deleted product keeps its category: no permanent delete, and restoring the product waits for the category", async () => {
        const admin = await makeAdmin();
        const c = admin.c;
        const drinks = ok(await c.post("/api/product-categories").send({ name: "Drinks" }), 201).category;
        const juice = await newProduct(c, drinks.id, "Mango Juice");
        ok(await c.post(`/api/products/${juice.id}/delete`).send({ confirm: true, confirmText: "DELETE" }));
        // Only a product in the Recycle Bin belongs to it: the category can go to the bin without moving anything.
        assert.equal(ok(await c.post(`/api/product-categories/${drinks.id}/delete`).send({ confirmText: "DELETE" })).movedProducts, 0);
        assert.equal(ok(await c.get("/api/product-categories/recycle-bin")).items[0].productCount, 1);

        const restore = await c.post(`/api/products/${juice.id}/restore`).send({});
        assert.equal(restore.status, 409);
        assert.equal(restore.body.error.code, "CATEGORY_IN_RECYCLE_BIN");

        const boss = await registerUser({ firstName: "Sam", lastName: "Owner" });
        await User.updateOne({ email: boss.email }, { role: "super_admin" });
        const purge = await boss.c.post(`/api/product-categories/${drinks.id}/purge`).send({ confirmText: "PERMANENTLY DELETE" });
        assert.equal(purge.status, 409);
        assert.equal(purge.body.error.code, "CATEGORY_IN_USE");

        ok(await c.post(`/api/product-categories/${drinks.id}/restore`).send({}));
        ok(await c.post(`/api/products/${juice.id}/restore`).send({}));
    });

    test("only category managers delete and restore; the bin needs a permission", async () => {
        const admin = await makeAdmin();
        const cat = ok(await admin.c.post("/api/product-categories").send({ name: "Drinks" }), 201).category;
        const viewer = await makeEmployee(["products:view"]);
        assert.equal((await viewer.c.post(`/api/product-categories/${cat.id}/delete`).send({ confirmText: "DELETE" })).status, 403);
        assert.equal((await viewer.c.get("/api/product-categories/recycle-bin")).status, 403);
        const mgr = await makeEmployee(["products:view", "categories:manage"], "Mo");
        ok(await mgr.c.post(`/api/product-categories/${cat.id}/delete`).send({ confirmText: "DELETE" }));
        ok(await mgr.c.post(`/api/product-categories/${cat.id}/restore`).send({}));
    });
});
