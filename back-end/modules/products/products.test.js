import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { registerUser, resetDb, setup, teardown } from "../../tests/helpers.js";
import { User } from "../../models/user.model.js";
import { Activity, InventoryMovement } from "./models/inventory.model.js";
import { LEVELS, createProduct, level, makeAdmin, makeEmployee, receive, stockOf, categoryFor } from "./test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

const VIEW = ["products:view", "inventory:view-stock"];

describe("product management", () => {
    test("creates a valid product with derived conversions, prices and barcodes", async () => {
        const { c, user } = await makeAdmin();
        const p = await createProduct(c);
        assert.deepEqual(p.levels.map((l) => [l.levelName, l.conversionToBaseUnit]), [["Piece", 1], ["Box", 12], ["Carton", 24], ["Big Carton", 96]]);
        assert.deepEqual(p.levels.map((l) => l.wholesalePrice), [1.3, 14, 27, 100]);
        assert.ok(!("retailPrice" in p.levels[0]), "one selling price only");
        assert.equal(p.levels[3].barcode, "BC-0001");
        assert.equal(p.baseUnit, "Piece");
        assert.equal(p.stock.quantity, 0);
        const act = await Activity.findOne({ action: "product.create" }).lean();
        assert.equal(String(act.actor), user.id);
        assert.equal(act.actorName, "Amina Admin");
    });

    test("prevents duplicates: exact (normalized) names are blocked, similar names need confirmation", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        const levels = [{ levelName: "Piece" }];
        const dup = await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "  mango   JUICE 250ML ", levels });
        assert.equal(dup.status, 409);
        assert.equal(dup.body.error.code, "DUPLICATE_PRODUCT");
        assert.equal(dup.body.error.existing.id, p.id, "points to the existing product so stock can be added there");
        const similar = await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "Mango Juise 250ml", levels });
        assert.equal(similar.status, 409);
        assert.equal(similar.body.error.code, "SIMILAR_PRODUCTS");
        assert.equal(similar.body.error.similar[0].id, p.id);
        assert.equal((await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "Mango Juise 250ml", levels, confirmSimilar: true })).status, 201);
        const check = (await c.get("/api/products/duplicate-check?name=MANGO-juice 250ml")).body.data;
        assert.equal(check.exact.id, p.id);
    });

    test("barcodes are unique across products and within a product", async () => {
        const { c } = await makeAdmin();
        await createProduct(c);
        const clash = await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "Orange Juice", levels: [{ levelName: "Piece", barcode: "B-0001" }] });
        assert.equal(clash.status, 409);
        assert.equal(clash.body.error.code, "DUPLICATE_BARCODE");
        assert.match(clash.body.error.fields["levels.0.barcode"], /Mango Juice/);
        const twice = await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "Orange Juice", levels: [{ levelName: "Piece", barcode: "X1" }, { levelName: "Box", conversionQuantity: 6, barcode: "X1" }] });
        assert.equal(twice.status, 409);
        assert.ok(twice.body.error.fields["levels.1.barcode"]);
        // Products without barcodes never collide with each other.
        assert.equal((await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "Apple", levels: [{ levelName: "Piece" }] })).status, 201);
        assert.equal((await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "Banana", levels: [{ levelName: "Piece" }] })).status, 201);
    });

    test("validates packaging levels and prices", async () => {
        const { c } = await makeAdmin();
        const bad = await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "Soap", levels: [{ levelName: "Piece" }, { levelName: "Box", conversionQuantity: 0 }] });
        assert.equal(bad.status, 400);
        assert.ok(bad.body.error.fields["levels.1.conversionQuantity"]);
        const price = await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "Soap", levels: [{ levelName: "Piece", wholesalePrice: 1.234 }] });
        assert.equal(price.status, 400);
        assert.ok(price.body.error.fields["levels.0.wholesalePrice"]);
        assert.equal((await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "Soap", levels: [] })).status, 400);
    });

    test("barcode lookup returns the product, level, conversion, prices and stock", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Carton", 2);
        const res = await c.get("/api/products/barcode/C-0001");
        assert.equal(res.status, 200);
        assert.equal(res.body.data.product.id, p.id);
        assert.deepEqual([res.body.data.level.levelName, res.body.data.level.conversionToBaseUnit, res.body.data.level.wholesalePrice], ["Carton", 24, 27]);
        assert.equal(res.body.data.product.stock.quantity, 48);
        assert.equal((await c.get("/api/products/barcode/NOPE")).status, 404);
    });

    test("editing information, prices and thresholds is logged without touching history", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Box", 2);
        const levels = p.levels.map((l) => ({ id: l.id, levelName: l.levelName, conversionQuantity: l.conversionQuantity, barcode: l.barcode, wholesalePrice: l.levelName === "Piece" ? 1.75 : l.wholesalePrice }));
        const res = await c.patch(`/api/products/${p.id}`).send({ productName: "Mango Juice 250 ml Pack", description: "Sweet", minimumStockQuantity: 48, levels, version: p.version });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        const updated = res.body.data.product;
        assert.equal(updated.productName, "Mango Juice 250 ml Pack");
        assert.equal(updated.levels[0].wholesalePrice, 1.75);
        assert.equal(updated.stock.quantity, 24, "stock unaffected");
        const actions = (await Activity.find({ product: p.id }).lean()).map((a) => a.action);
        for (const a of ["product.update", "product.minstock.change", "product.price.change"]) assert.ok(actions.includes(a), `${a} logged`);
        const stale = await c.patch(`/api/products/${p.id}`).send({ description: "Stale", version: p.version });
        assert.equal(stale.status, 409, "edits based on an old version are rejected");
    });

    test("cost prices come from the biggest packaging, protected by permissions", async () => {
        const { c } = await makeAdmin();
        const res = await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "Cooking Oil", levels: [{ levelName: "Bottle", wholesalePrice: 3, costPrice: 2.5 }, { levelName: "Carton", conversionQuantity: 12, wholesalePrice: 34, costPrice: 29 }] });
        assert.equal(res.status, 201, JSON.stringify(res.body));
        const p = res.body.data.product;
        assert.deepEqual(p.levels.map((l) => l.costPrice), [2.416667, 29], "the Bottle cost is calculated from the Carton (29 ÷ 12); the entered 2.50 is ignored");

        // Someone who can edit selling prices but can't see costs never wipes them.
        const clerk = await makeEmployee(["products:view", "products:edit", "prices:wholesale"]);
        const view = (await clerk.c.get(`/api/products/${p.id}`)).body.data.product;
        assert.ok(!("costPrice" in view.levels[0]), "cost hidden without permission");
        const levels = view.levels.map((l) => ({ id: l.id, levelName: l.levelName, conversionQuantity: l.conversionQuantity, wholesalePrice: l.wholesalePrice + 1 }));
        assert.equal((await clerk.c.patch(`/api/products/${p.id}`).send({ levels, version: view.version })).status, 200);
        let after = (await c.get(`/api/products/${p.id}`)).body.data.product;
        assert.deepEqual(after.levels.map((l) => l.costPrice), [2.416667, 29], "costs kept");

        // Changing a cost needs prices:cost and is logged.
        const withCost = after.levels.map((l) => ({ id: l.id, levelName: l.levelName, conversionQuantity: l.conversionQuantity, wholesalePrice: l.wholesalePrice, costPrice: l.levelName === "Carton" ? 30 : l.costPrice }));
        assert.equal((await clerk.c.patch(`/api/products/${p.id}`).send({ levels: withCost, version: after.version })).status, 403);
        assert.equal((await c.patch(`/api/products/${p.id}`).send({ levels: withCost, version: after.version })).status, 200);
        after = (await c.get(`/api/products/${p.id}`)).body.data.product;
        assert.deepEqual(after.levels.map((l) => l.costPrice), [2.5, 30]);
        assert.ok((await Activity.find({ product: p.id }).lean()).some((a) => a.action === "product.cost.change"));
    });

    test("packaging changes that affect existing stock need confirmation; history keeps old factors", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Box", 2); // 24 pieces at 12/box
        const levels = p.levels.map((l) => ({ id: l.id, levelName: l.levelName, conversionQuantity: l.levelName === "Box" ? 10 : l.conversionQuantity, barcode: l.barcode, wholesalePrice: l.wholesalePrice }));
        const first = await c.patch(`/api/products/${p.id}`).send({ levels });
        assert.equal(first.status, 409);
        assert.equal(first.body.error.code, "CONFIRMATION_REQUIRED");
        assert.equal(first.body.error.impact.stockBaseQuantity, 24);
        const ok = await c.patch(`/api/products/${p.id}`).send({ levels, confirmPackagingChange: true });
        assert.equal(ok.status, 200);
        assert.equal(ok.body.data.product.levels[1].conversionToBaseUnit, 10);
        assert.equal(await stockOf(c, p), 24, "the base-unit total never changes");
        const m = await InventoryMovement.findOne({ type: "STOCK_RECEIPT" }).lean();
        assert.equal(m.level.conversionToBaseUnit, 12, "history keeps the factor it was recorded with");
        // The base unit is locked once history exists (here: a new smaller "Gram" level under Piece).
        const lock = await c.patch(`/api/products/${p.id}`).send({ levels: [{ levelName: "Gram" }, ...levels.map((l, i) => (i === 0 ? { ...l, conversionQuantity: 1000 } : l))], confirmPackagingChange: true });
        assert.equal(lock.status, 409);
        assert.equal(lock.body.error.code, "BASE_UNIT_LOCKED");
    });

    test("delete → Recycle Bin: warns about stock, keeps stock and history, blocks stock changes; restore brings it back unchanged", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Piece", 5);
        const warn = await c.post(`/api/products/${p.id}/delete`).send({ confirmText: "DELETE" });
        assert.equal(warn.status, 409);
        assert.equal(warn.body.error.code, "STOCK_REMAINS");
        const del = await c.post(`/api/products/${p.id}/delete`).send({ confirm: true, confirmText: "DELETE" });
        assert.equal(del.status, 200);
        const binned = del.body.data.product;
        assert.deepEqual([binned.inRecycleBin, binned.deletedBy.name, binned.deletedStock.quantity], [true, "Amina Admin", 5]);
        assert.ok(binned.deletedAt);
        assert.equal((await c.get("/api/products")).body.data.total, 0, "gone from normal lists");
        assert.equal((await c.get(`/api/products?search=mango`)).body.data.total, 0, "and from searches");
        const bin = (await c.get("/api/products/recycle-bin")).body.data;
        assert.equal(bin.total, 1);
        assert.equal(bin.items[0].stock.quantity, 5, "stock untouched");
        const blocked = await receive(c, p, "Piece", 1);
        assert.equal(blocked.status, 409);
        assert.equal(blocked.body.error.code, "PRODUCT_ARCHIVED");
        assert.equal((await c.get(`/api/inventory/movements?productId=${p.id}`)).body.data.total, 1, "history preserved");
        assert.equal((await c.post(`/api/products/${p.id}/purge`).send({ confirmText: "PERMANENTLY DELETE" })).status, 403, "admins can never delete permanently");

        const restored = await c.post(`/api/products/${p.id}/restore`).send({});
        assert.equal(restored.status, 200);
        const back = restored.body.data.product;
        assert.deepEqual([back.inRecycleBin, back.stock.quantity, back.id], [false, 5, p.id], "same product, same stock — nothing duplicated");
        assert.deepEqual(back.levels.map((l) => [l.levelName, l.conversionToBaseUnit]), p.levels.map((l) => [l.levelName, l.conversionToBaseUnit]));
        assert.equal((await receive(c, p, "Piece", 1)).status, 201);
        const actions = (await Activity.find({ product: p.id }).lean()).map((a) => a.action);
        assert.ok(actions.includes("product.delete") && actions.includes("product.restore"));
    });

    test("only the super admin deletes permanently: from the bin, PERMANENTLY DELETE typed, no stock left; history keeps its names", async () => {
        const { c } = await makeAdmin();
        const owner = await registerUser({ email: "owner@example.com", firstName: "Omar", lastName: "Owner" });
        await User.updateOne({ email: "owner@example.com" }, { role: "super_admin" });
        const p = await createProduct(c);
        await receive(c, p, "Piece", 5);
        assert.equal((await owner.c.post(`/api/products/${p.id}/purge`).send({ confirmText: "PERMANENTLY DELETE" })).status, 409, "must be in the Recycle Bin first");
        await c.post(`/api/products/${p.id}/delete`).send({ confirm: true, confirmText: "DELETE" });
        const wrong = await owner.c.post(`/api/products/${p.id}/purge`).send({ confirmText: "DELETE" });
        assert.equal(wrong.status, 400);
        const stocked = await owner.c.post(`/api/products/${p.id}/purge`).send({ confirmText: "PERMANENTLY DELETE" });
        assert.equal(stocked.status, 409);
        assert.equal(stocked.body.error.code, "STOCK_REMAINS", "stock is never silently written off");

        // Restore, adjust the stock to zero, delete again → now it can go.
        await c.post(`/api/products/${p.id}/restore`).send({});
        const adj = await c.post("/api/inventory/adjust").send({ productId: p.id, levelId: level(p, "Piece"), quantity: 5, direction: "out", reasonCode: "DAMAGED" });
        assert.equal(adj.status, 201, JSON.stringify(adj.body));
        const emp = await makeEmployee(["products:view", "products:delete", "products:restore"]);
        assert.equal((await emp.c.post(`/api/products/${p.id}/delete`).send({ confirm: true, confirmText: "DELETE" })).status, 200, "an employee granted Delete can bin it");
        assert.equal((await emp.c.post(`/api/products/${p.id}/purge`).send({ confirmText: "PERMANENTLY DELETE" })).status, 403);

        const gone = await owner.c.post(`/api/products/${p.id}/purge`).send({ confirmText: "PERMANENTLY DELETE" });
        assert.equal(gone.status, 200, JSON.stringify(gone.body));
        assert.equal((await c.get(`/api/products/${p.id}`)).status, 404);
        assert.equal((await c.post(`/api/products/${p.id}/restore`).send({})).status, 404, "can't be restored");
        assert.equal((await c.get("/api/products/recycle-bin")).body.data.total, 0);
        const moves = await InventoryMovement.find({ product: p.id }).lean();
        assert.equal(moves.length, 2, "movements stay");
        assert.ok(moves.every((m) => m.productName === p.productName), "with the product's name");
        const purge = await Activity.findOne({ action: "product.purge" }).lean();
        assert.deepEqual([purge.actorName, purge.productName], ["Omar Owner", p.productName], "who and what, recorded");
        // The name is free again.
        assert.equal((await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: p.productName, levels: [{ levelName: "Piece" }] })).status, 201);
    });

    test("the Recycle Bin is only for people who can delete or restore", async () => {
        await makeAdmin();
        const viewer = await makeEmployee(["products:view"]);
        assert.equal((await viewer.c.get("/api/products/recycle-bin")).status, 403);
        assert.equal((await viewer.c.get("/api/products?archived=archived")).status, 403);
        const restorer = await makeEmployee(["products:view", "products:restore"], "Rita");
        assert.equal((await restorer.c.get("/api/products/recycle-bin")).status, 200);
        assert.equal((await restorer.c.post(`/api/products/000000000000000000000000/delete`).send({ confirmText: "DELETE" })).status, 403);
    });
});

describe("employee permissions", () => {
    test("new employees can do nothing until the Admin grants permissions", async () => {
        const category = await categoryFor((await makeAdmin()).c);
        const e = await makeEmployee([]);
        assert.equal((await e.c.get("/api/products")).status, 403);
        assert.equal((await e.c.post("/api/products").send({ categoryId: category, productName: "X product", levels: [{ levelName: "Piece" }] })).status, 403);
    });

    test("whole and partial packaging permissions are checked independently", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Big Carton", 1);
        const whole = await makeEmployee([...VIEW, "inventory:remove", "whole:remove"], "Wanda");
        const partial = await makeEmployee([...VIEW, "inventory:remove", "partial:remove"], "Paul");
        const box = { productId: p.id, levelId: level(p, "Box"), quantity: 1 };
        const pieces = { productId: p.id, levelId: level(p, "Piece"), quantity: 5 };
        assert.equal((await whole.c.post("/api/inventory/remove").send(box)).status, 201);
        const denied = await whole.c.post("/api/inventory/remove").send(pieces);
        assert.equal(denied.status, 403);
        assert.deepEqual(denied.body.error.missing, ["partial:remove"]);
        assert.equal((await partial.c.post("/api/inventory/remove").send(pieces)).status, 201);
        assert.equal((await partial.c.post("/api/inventory/remove").send(box)).status, 403);
        const open = await makeEmployee([...VIEW, "partial:open"], "Olga");
        assert.equal((await open.c.post("/api/inventory/open").send(box)).status, 201);
        assert.equal((await partial.c.post("/api/inventory/open").send(box)).status, 403, "removing pieces doesn't imply opening packages");
        assert.equal(await stockOf(c, p), 96 - 12 - 5);
    });

    test("unauthorized adjustments are rejected and the attempt is recorded", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Box", 1);
        const e = await makeEmployee([...VIEW, "inventory:remove", "whole:remove"]);
        const res = await e.c.post("/api/inventory/adjust").send({ productId: p.id, levelId: level(p, "Box"), quantity: 1, direction: "out", reasonCode: "DAMAGED" });
        assert.equal(res.status, 403);
        assert.equal(await stockOf(c, p), 12);
        const denied = await Activity.findOne({ status: "denied" }).lean();
        assert.equal(String(denied.actor), e.user.id);
        assert.equal(denied.action, "stock.stock_adjustment_out");
    });

    test("costs are hidden from employees without cost permissions", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        await receive(c, p, "Box", 1, { unitCost: 12 });
        const e = await makeEmployee([...VIEW, "inventory:view-batches", "inventory:view-movements"]);
        const detail = (await e.c.get(`/api/products/${p.id}`)).body.data.product;
        assert.equal(detail.averageCost, undefined);
        assert.equal(detail.inventoryValue, undefined);
        const batch = (await e.c.get("/api/inventory/batches")).body.data.items[0];
        assert.equal(batch.unitCost, undefined);
        const move = (await e.c.get("/api/inventory/movements")).body.data.items[0];
        assert.equal(move.unitCost, undefined);
        assert.equal((await e.c.get("/api/products/summary")).body.data.inventoryValue, undefined);
        const noStock = await makeEmployee(["products:view"], "Nina");
        assert.equal((await noStock.c.get(`/api/products/${p.id}`)).body.data.product.stock, undefined);
    });

    test("only employees who can sell get price quotes", async () => {
        const { c } = await makeAdmin();
        await createProduct(c);
        const seller = await makeEmployee(["products:view", "sales:sell"], "Rita");
        const none = await makeEmployee(["products:view"], "Ned");
        const r = await seller.c.get("/api/products/quote?barcode=B-0001&quantity=3");
        assert.equal(r.status, 200);
        assert.deepEqual([r.body.data.unitPrice, r.body.data.total, r.body.data.quantityBase], [14, 42, 36]);
        assert.equal((await none.c.get("/api/products/quote?barcode=B-0001")).status, 403);
    });


    test("Carton 100 → Box 25 → Dozen 2.50 → Piece 0.208333; recalculated when the cost or a quantity changes", async () => {
        const { c } = await makeAdmin();
        const body = (cartonCost, boxesPerCarton = 4) => ({
            productName: "Tea bags",
            levels: [
                { levelName: "Piece", wholesalePrice: 0.25, costPrice: 9 },
                { levelName: "Dozen", conversionQuantity: 12, wholesalePrice: 2.75, costPrice: 9 },
                { levelName: "Box", conversionQuantity: 10, wholesalePrice: 25.3, costPrice: 9 },
                { levelName: "Carton", conversionQuantity: boxesPerCarton, wholesalePrice: 101, costPrice: cartonCost },
            ],
        });
        const created = await c.post("/api/products").send({ ...body(100), categoryId: await categoryFor(c) });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        let p = created.body.data.product;
        const costs = (x) => x.levels.map((l) => [l.levelName, l.costPrice]);
        assert.deepEqual(costs(p), [["Piece", 0.208333], ["Dozen", 2.5], ["Box", 25], ["Carton", 100]], "smaller costs ignore what was sent");
        assert.deepEqual(p.levels.map((l) => l.wholesalePrice), [0.25, 2.75, 25.3, 101], "selling prices are the user's own");

        const edit = (cartonCost, boxes) => body(cartonCost, boxes).levels.map((l, i) => ({ ...l, id: p.levels[i].id }));
        let r = await c.patch(`/api/products/${p.id}`).send({ levels: edit(120), version: p.version });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        p = (await c.get(`/api/products/${p.id}`)).body.data.product;
        assert.deepEqual(costs(p), [["Piece", 0.25], ["Dozen", 3], ["Box", 30], ["Carton", 120]]);

        r = await c.patch(`/api/products/${p.id}`).send({ levels: edit(120, 6), version: p.version, confirmPackagingChange: true });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        p = (await c.get(`/api/products/${p.id}`)).body.data.product;
        assert.deepEqual(costs(p), [["Piece", 0.166667], ["Dozen", 2], ["Box", 20], ["Carton", 120]], "6 boxes per carton: 120 ÷ 6 = 20");
        assert.deepEqual(p.levels.map((l) => l.wholesalePrice), [0.25, 2.75, 25.3, 101], "selling prices never follow costs");
    });

    test("field-level edit permissions: price editors can't touch cost prices or names", async () => {
        const { c } = await makeAdmin();
        const p = await createProduct(c);
        const e = await makeEmployee(["products:view", "prices:wholesale"]);
        const levels = (price, cost) => p.levels.map((l) => ({ id: l.id, levelName: l.levelName, conversionQuantity: l.conversionQuantity, barcode: l.barcode, wholesalePrice: price ?? l.wholesalePrice, ...(cost !== undefined ? { costPrice: cost } : {}) }));
        assert.equal((await e.c.patch(`/api/products/${p.id}`).send({ levels: levels(99) })).status, 200);
        const w = await e.c.patch(`/api/products/${p.id}`).send({ levels: levels(undefined, 1) });
        assert.equal(w.status, 403);
        assert.deepEqual(w.body.error.missing, ["prices:cost"]);
        assert.equal((await e.c.patch(`/api/products/${p.id}`).send({ productName: "Renamed product" })).status, 403);
    });


    test("the Admin manages permissions; changes apply immediately and are recorded", async () => {
        const admin = await makeAdmin();
        const e = await makeEmployee([]);
        assert.equal((await e.c.get("/api/products")).status, 403);
        const res = await admin.c.put(`/api/staff/employees/${e.user.id}/permissions`).send({ permissions: ["products:view", "sales:sell"] });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.data.granted, ["products:view", "sales:sell"]);
        assert.equal((await e.c.get("/api/products")).status, 200, "effective on the next request");
        await admin.c.put(`/api/staff/employees/${e.user.id}/permissions`).send({ permissions: ["sales:sell"] });
        assert.equal((await e.c.get("/api/products")).status, 403, "revocation is immediate too");
        const history = (await admin.c.get(`/api/staff/employees/${e.user.id}/permission-history`)).body.data.items;
        assert.equal(history.length, 2);
        assert.equal(history[0].actor.id, admin.user.id);
        assert.deepEqual(history[0].previousValue, ["products:view", "sales:sell"]);
        assert.deepEqual(history[0].newValue, ["sales:sell"]);
        const bad = await admin.c.put(`/api/staff/employees/${e.user.id}/permissions`).send({ permissions: ["staff:manage"] });
        assert.equal(bad.status, 400, "admin-only permissions can't be granted");
    });

    test("nobody can change their own permissions", async () => {
        const admin = await makeAdmin();
        const e = await makeEmployee(["products:view"]);
        assert.equal((await e.c.put(`/api/staff/employees/${e.user.id}/permissions`).send({ permissions: [...VIEW] })).status, 403);
        const self = await admin.c.put(`/api/staff/employees/${admin.user.id}/permissions`).send({ permissions: [] });
        assert.equal(self.status, 403);
        assert.equal(self.body.error.code, "SELF_PERMISSIONS");
    });

    test("the Admin creates employee accounts that start with chosen permissions and the employee password", async () => {
        const admin = await makeAdmin();
        const res = await admin.c.post("/api/staff/employees").send({ firstName: "New", lastName: "Hire", email: "new.hire@example.com", permissions: ["products:view"] });
        assert.equal(res.status, 201, JSON.stringify(res.body));
        const u = await User.findOne({ email: "new.hire@example.com" }).lean();
        assert.deepEqual([u.role, u.emailVerified, u.mustChangePassword], ["employee", true, true]);
        assert.deepEqual(u.permissions, ["products:view"]);
        assert.equal((await admin.c.post("/api/staff/employees").send({ firstName: "Dup", lastName: "Hire", email: "new.hire@example.com" })).status, 409);
        // Forgot it: the admin puts it back to the starting password.
        assert.equal((await admin.c.post(`/api/staff/employees/${u._id}/reset-password`)).status, 200);
    });
    test("suspended employees can't perform operations", async () => {
        const admin = await makeAdmin();
        const p = await createProduct(admin.c);
        const e = await makeEmployee([...VIEW, "inventory:receive", "whole:add"]);
        assert.equal((await receive(e.c, p, "Box", 1)).status, 201);
        await admin.c.patch(`/api/admin/users/${e.user.id}`).send({ status: "suspended" });
        assert.equal((await receive(e.c, p, "Box", 1)).status, 401);
    });
});

describe("audit history", () => {
    test("operations record the authenticated employee; client-supplied identity is ignored", async () => {
        const admin = await makeAdmin();
        const p = await createProduct(admin.c);
        const e = await makeEmployee([...VIEW, "inventory:receive", "whole:add"], "Erin");
        const res = await receive(e.c, p, "Box", 1, { actor: admin.user.id, actorName: "Someone Else", employeeId: admin.user.id });
        assert.equal(res.status, 201);
        assert.equal(res.body.data.movement.actor.id, e.user.id);
        assert.equal(res.body.data.movement.actor.name, "Erin Employee");
        const act = await Activity.findOne({ action: "stock.receive" }).lean();
        assert.equal(String(act.actor), e.user.id);
        assert.deepEqual([act.previousValue.quantity, act.newValue.quantity], [0, 12]);
    });

    test("the activity history is Admin-only and filterable", async () => {
        const admin = await makeAdmin();
        const p = await createProduct(admin.c);
        await receive(admin.c, p, "Piece", 3);
        const e = await makeEmployee([...VIEW, "inventory:view-movements"]);
        assert.equal((await e.c.get("/api/staff/activity")).status, 403);
        const all = (await admin.c.get("/api/staff/activity")).body.data;
        assert.ok(all.total >= 2);
        const stock = (await admin.c.get("/api/staff/activity?action=stock.")).body.data.items;
        assert.ok(stock.every((a) => a.action.startsWith("stock.")));
        assert.equal((await e.c.get(`/api/products/${p.id}/activity`)).status, 200, "product activity follows movement-history permission");
    });

    test("a product needs a category", async () => {
        const { c } = await makeAdmin();
        const res = await c.post("/api/products").send({ productName: "No category", levels: [{ levelName: "Piece" }] });
        assert.equal(res.status, 400);
        assert.ok(JSON.stringify(res.body).includes("Choose a category"));
    });

    test("creating a product with prices needs the price permissions too", async () => {
        const category = await categoryFor((await makeAdmin()).c);
        const e = await makeEmployee(["products:view", "products:create"]);
        const priced = await e.c.post("/api/products").send({ categoryId: category, productName: "Priced thing", levels: LEVELS().slice(0, 1) });
        assert.equal(priced.status, 403);
        const plain = await e.c.post("/api/products").send({ categoryId: category, productName: "Unpriced thing", levels: [{ levelName: "Piece" }] });
        assert.equal(plain.status, 201);
    });
});
