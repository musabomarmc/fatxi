import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDb, setup, teardown } from "../../tests/helpers.js";
import { Activity, InventoryBalance, InventoryBatch, InventoryMovement } from "./models/inventory.model.js";
import { createProduct, inDays, level, makeAdmin, receive, stockOf } from "./test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

const batchesOf = async (c, p, status = "active") => (await c.get(`/api/inventory/batches?productId=${p.id}&status=${status}&limit=50`)).body.data.items;

describe("inventory engine", () => {
    test("5 Big Cartons = 480; −5 Pieces = 475; −1 Box = 463 — with full movement records", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        const r1 = await receive(c, p, "Big Carton", 5, { unitCost: 96 });
        assert.equal(r1.status, 201);
        assert.equal(r1.body.data.movement.quantityBase, 480);
        assert.equal(await stockOf(c, p), 480);

        const r2 = await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 5 });
        assert.equal(r2.status, 201);
        assert.equal(r2.body.data.movement.previousQuantity, 480);
        assert.equal(r2.body.data.movement.newQuantity, 475);
        assert.equal(r2.body.data.movement.operationKind, "partial");

        const r3 = await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Box"), quantity: 1 });
        const m = r3.body.data.movement;
        assert.deepEqual([m.previousQuantity, m.newQuantity, m.quantity, m.quantityBase, m.level.conversionToBaseUnit, m.operationKind], [475, 463, 1, 12, 12, "whole"]);

        const detail = (await c.get(`/api/products/${p.id}`)).body.data.product;
        assert.equal(detail.stock.quantity, 463);
        assert.deepEqual(detail.stock.packed.map((x) => x.count), [4, 3, 0, 7]);
        const bal = await InventoryBalance.findOne({}).lean();
        const batchSum = (await InventoryBatch.find({}).lean()).reduce((s, b) => s + b.remainingQuantity, 0);
        assert.equal(bal.quantity, batchSum, "balance always equals the sum of batch remainders");
    });

    test("opening a Box doesn't change stock; removing 5 of its 12 pieces leaves 7", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Box", 1);
        const open = await c.post("/api/inventory/open").send({ productId: p.id, levelId: level(p, "Box"), quantity: 1 });
        assert.equal(open.status, 201);
        assert.equal(open.body.data.movement.type, "PACKAGE_OPEN");
        assert.equal(open.body.data.movement.newQuantity, 12);
        assert.equal(await stockOf(c, p), 12);
        await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 5 });
        assert.equal(await stockOf(c, p), 7);
        assert.equal((await c.post("/api/inventory/open").send({ productId: p.id, levelId: level(p, "Box"), quantity: 1 })).status, 409, "can't open a box that isn't there");
    });

    test("negative stock is prevented", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Piece", 10);
        const res = await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Box"), quantity: 1 });
        assert.equal(res.status, 409);
        assert.equal(res.body.error.code, "INSUFFICIENT_STOCK");
        assert.equal(await stockOf(c, p), 10);
    });

    test("weighted average cost: 100 @ 2 + 100 @ 3 = 2.50, batch costs preserved", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Piece", 100, { unitCost: 2 });
        await receive(c, p, "Piece", 100, { unitCost: 3 });
        const detail = (await c.get(`/api/products/${p.id}`)).body.data.product;
        assert.equal(detail.averageCost, 2.5);
        assert.equal(detail.inventoryValue, 500);
        const costs = (await batchesOf(c, p)).map((b) => b.unitCost).sort();
        assert.deepEqual(costs, [2, 3]);
        // Removing doesn't change the average.
        await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 50 });
        assert.equal((await c.get(`/api/products/${p.id}`)).body.data.product.averageCost, 2.5);
        // Receiving by package: 1 Box at 18.00 → 1.50 per piece.
        await receive(c, p, "Box", 1, { unitCost: 18 });
        const d2 = (await c.get(`/api/products/${p.id}`)).body.data.product;
        assert.equal(d2.inventoryValue, 375 + 18);
    });

    test("separate batches keep their expiry dates; FEFO removes the soonest-expiring first", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Piece", 150, { expiresAt: inDays(200) });
        await receive(c, p, "Piece", 100, { expiresAt: inDays(60) });
        await receive(c, p, "Piece", 200, { expiresAt: inDays(120) });
        const res = await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 130 });
        assert.deepEqual(res.body.data.movement.allocations.map((a) => a.quantity), [100, 30]);
        const batches = await batchesOf(c, p, "all");
        const byExpiry = Object.fromEntries(batches.map((b) => [b.expiresAt.slice(0, 10), [b.receivedQuantity, b.remainingQuantity]]));
        assert.deepEqual(byExpiry[inDays(60)], [100, 0]);
        assert.deepEqual(byExpiry[inDays(120)], [200, 170]);
        assert.deepEqual(byExpiry[inDays(200)], [150, 150]);
    });

    test("expired and expiring batches are detected; expired stock is only removed as a write-off", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        assert.equal((await receive(c, p, "Piece", 10, { expiresAt: inDays(-1) })).status, 400, "can't receive already-expired stock");
        // A customer return of stock that's already expired.
        const ret = await c.post("/api/inventory/return").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 10, unitCost: 1, expiresAt: inDays(-1) });
        assert.equal(ret.status, 201);
        await receive(c, p, "Piece", 20, { expiresAt: inDays(10) });
        await receive(c, p, "Piece", 30, { expiresAt: inDays(300) });

        assert.equal((await c.get("/api/inventory/expiring?status=expired")).body.data.items.length, 1);
        assert.equal((await c.get("/api/inventory/expiring?status=expiring")).body.data.items.length, 1);
        const summary = (await c.get("/api/products/summary")).body.data;
        assert.equal(summary.expiredBatches, 1);
        assert.equal(summary.productsApproachingExpiry, 1);
        assert.equal((await c.get("/api/products?expiry=expired")).body.data.total, 1);

        const tooMuch = await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 55 });
        assert.equal(tooMuch.status, 409, "expired stock isn't available for normal removal");
        const writeOff = await c.post("/api/inventory/adjust").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 10, direction: "out", reasonCode: "EXPIRED" });
        assert.equal(writeOff.status, 201);
        assert.equal((await c.get("/api/inventory/expiring?status=expired")).body.data.items.length, 0);
        assert.equal((await batchesOf(c, p, "depleted")).length, 1, "the expired batch is kept, just depleted");
    });

    test("low stock and out of stock are separate states", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c, { minimumStockQuantity: 24 });
        const status = async () => (await c.get(`/api/products/${p.id}`)).body.data.product.stock.status;
        assert.equal(await status(), "out");
        await receive(c, p, "Piece", 30);
        assert.equal(await status(), "ok");
        await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 10 });
        assert.equal(await status(), "low");
        assert.equal((await c.get("/api/inventory/low-stock")).body.data.total, 1);
        assert.equal((await c.get("/api/inventory/low-stock?status=out")).body.data.total, 0);
        await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 20 });
        assert.equal(await status(), "out");
        const summary = (await c.get("/api/products/summary")).body.data;
        assert.deepEqual([summary.lowStockProducts, summary.outOfStockProducts], [0, 1]);
        // Threshold 0 disables low-stock alerts.
        const q = await createProduct(c, { productName: "Plain Water", minimumStockQuantity: 0, levels: [{ levelName: "Bottle" }] });
        await receive(c, q, "Bottle", 1);
        assert.equal((await c.get(`/api/products/${q.id}`)).body.data.product.stock.status, "ok");
    });

    test("reversals restore stock, keep the original conversion factor, and happen at most once", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Big Carton", 1);
        const out = (await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Box"), quantity: 2 })).body.data.movement;
        assert.equal(await stockOf(c, p), 72);
        assert.equal((await c.post(`/api/inventory/movements/${out.id}/reverse`).send({ notes: "x" })).status, 400, "a reason is required");
        const rev = await c.post(`/api/inventory/movements/${out.id}/reverse`).send({ notes: "Entered by mistake" });
        assert.equal(rev.status, 201);
        assert.equal(rev.body.data.movement.level.conversionToBaseUnit, 12);
        assert.equal(await stockOf(c, p), 96);
        assert.equal((await c.post(`/api/inventory/movements/${out.id}/reverse`).send({ notes: "Again please" })).status, 409);
        assert.equal((await c.post(`/api/inventory/movements/${rev.body.data.movement.id}/reverse`).send({ notes: "Undo undo" })).status, 400);
        const original = await InventoryMovement.findById(out.id).lean();
        assert.equal(original.newQuantity, 72, "the original movement is untouched");
    });

    test("a receipt whose batch was partly used can't be reversed", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        const inMove = (await receive(c, p, "Piece", 10)).body.data.movement;
        await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 1 });
        const res = await c.post(`/api/inventory/movements/${inMove.id}/reverse`).send({ notes: "Wrong delivery" });
        assert.equal(res.status, 409);
        assert.equal(res.body.error.code, "BATCH_USED");
    });

    test("idempotency key: a retried request posts once", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        const body = { idempotencyKey: "retry-key-0001" };
        const a = await receive(c, p, "Piece", 10, body);
        const b = await receive(c, p, "Piece", 10, body);
        assert.equal(a.status, 201);
        assert.equal(b.status, 200);
        assert.equal(b.body.data.replayed, true);
        assert.equal(await stockOf(c, p), 10);
    });
});

describe("data integrity", () => {
    test("simultaneous removals never oversell", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Big Carton", 5); // 480
        const results = await Promise.all(Array.from({ length: 10 }, () => c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Box"), quantity: 8 })));
        const succeeded = results.filter((r) => r.status === 201).length;
        assert.ok(results.every((r) => r.status === 201 || r.status === 409), `unexpected statuses: ${results.map((r) => r.status)}`);
        assert.equal(succeeded, 5);
        assert.equal(await stockOf(c, p), 0);
        const bal = await InventoryBalance.findOne({}).lean();
        const batchSum = (await InventoryBatch.find({}).lean()).reduce((s, b) => s + b.remainingQuantity, 0);
        assert.equal(bal.quantity, batchSum);
        assert.equal(await InventoryMovement.countDocuments({ type: "STOCK_REMOVAL" }), 5);
    });

    test("a failure inside the transaction rolls everything back", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Piece", 50);
        const real = Activity.create;
        Activity.create = async () => {
            throw new Error("simulated crash after stock was updated");
        };
        try {
            const res = await c.post("/api/inventory/remove").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 20 });
            assert.equal(res.status, 500);
        } finally {
            Activity.create = real;
        }
        assert.equal(await stockOf(c, p), 50);
        assert.equal((await InventoryBatch.findOne({}).lean()).remainingQuantity, 50);
        assert.equal(await InventoryMovement.countDocuments({ type: "STOCK_REMOVAL" }), 0);
    });

    test("historical movements and activity can't be edited or deleted", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        const m = (await receive(c, p, "Piece", 5)).body.data.movement;
        await assert.rejects(InventoryMovement.updateOne({ _id: m.id }, { $set: { quantity: 1 } }), /append-only/);
        await assert.rejects(InventoryMovement.deleteOne({ _id: m.id }), /append-only/);
        await assert.rejects(Activity.deleteMany({}), /append-only/);
        assert.equal((await c.delete(`/api/inventory/movements/${m.id}`)).status, 404, "no endpoint deletes history");
    });
});
