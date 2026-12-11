import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDb, setup, teardown } from "../../tests/helpers.js";
import { Category, Product } from "./models/product.model.js";
import { Activity } from "./models/inventory.model.js";
import { LEVELS, createProduct, makeAdmin, receive } from "./test-fixtures.js";
import { RECYCLE_BIN_DAYS, emptyExpiredRecycleBin } from "./services/recycleBin.service.js";

before(setup);
after(teardown);
beforeEach(resetDb);

const DAY = 86_400_000;
const ok = (r, status = 200) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    return r.body.data;
};
const ago = (days) => new Date(Date.now() - days * DAY);
/** Every product needs its own barcodes. */
const levels = (tag) => LEVELS().map((l) => ({ ...l, barcode: `${l.barcode}-${tag}` }));

describe("Recycle Bin: emptied automatically after 30 days", () => {
    test("old items go, newer ones and products with stock stay; the bin shows when each goes", async () => {
        const { c } = await makeAdmin();
        const old = await createProduct(c, { productName: "Old Biscuits", tracksExpiry: false, levels: levels("a") });
        const recent = await createProduct(c, { productName: "Recent Tea", tracksExpiry: false, levels: levels("b") });
        const stocked = await createProduct(c, { productName: "Stocked Rice", tracksExpiry: false, levels: levels("c") });
        ok(await receive(c, stocked, "Piece", 5, { expiresAt: undefined }), 201);
        for (const p of [old, recent, stocked]) ok(await c.post(`/api/products/${p.id}/delete`).send({ confirm: true, confirmText: "DELETE" }));
        const cat = ok(await c.post("/api/product-categories").send({ name: "Seasonal" }), 201).category;
        ok(await c.post(`/api/product-categories/${cat.id}/delete`).send({ confirmText: "DELETE" }));

        // The bin says when each item will be deleted: 30 days after it was deleted.
        const bin = ok(await c.get("/api/products/recycle-bin")).items;
        const tea = bin.find((p) => p.productName === "Recent Tea");
        assert.equal(new Date(tea.autoDeleteAt) - new Date(tea.deletedAt), RECYCLE_BIN_DAYS * DAY);
        assert.ok(ok(await c.get("/api/product-categories/recycle-bin")).items[0].autoDeleteAt);

        await Product.updateMany({ _id: { $in: [old.id, stocked.id] } }, { archivedAt: ago(31) });
        await Product.updateOne({ _id: recent.id }, { archivedAt: ago(29) });
        await Category.updateOne({ _id: cat.id }, { archivedAt: ago(40) });

        const r = await emptyExpiredRecycleBin();
        assert.deepEqual(r, { products: 1, categories: 1, kept: 1 });
        assert.equal(await Product.exists({ _id: old.id }), null, "deleted after 30 days");
        assert.ok(await Product.exists({ _id: recent.id }), "29 days: still in the bin");
        assert.ok(await Product.exists({ _id: stocked.id }), "stock is never silently written off");
        assert.equal(await Category.exists({ _id: cat.id }), null);
        const act = await Activity.findOne({ action: "product.purge", productName: "Old Biscuits" }).lean();
        assert.match(act.notes, /automatically/);
        assert.equal(act.actorName, "Automatic");

        // Running again changes nothing.
        assert.deepEqual(await emptyExpiredRecycleBin(), { products: 0, categories: 0, kept: 1 });
    });
});
