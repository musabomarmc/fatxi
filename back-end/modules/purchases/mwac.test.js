// Moving weighted average cost, end to end: purchases in any unit → average → derived unit costs →
// sales COGS → returns (customer and supplier) → cancellation → adjustments → reports.
process.env.TEST_MODULES = "products,sales,purchases,expenses,reports";
process.env.PRODUCTS_CURRENCY = "USD";
process.env.PRODUCTS_CURRENCY_DECIMALS = "2";
const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { resetDb, setup, teardown } = await import("../../tests/helpers.js");
const { InventoryBalance, InventoryMovement } = await import("../products/models/inventory.model.js");
const { categoryFor, inDays, level, makeAdmin } = await import("../products/test-fixtures.js");

before(setup);
after(teardown);
beforeEach(resetDb);

/** Carton = 4 Box · Box = 10 Dozen · Dozen = 12 Piece (1 Carton = 480 Pieces). Selling prices are the user's. */
async function shop() {
    const admin = await makeAdmin();
    const res = await admin.c.post("/api/products").send({
        categoryId: await categoryFor(admin.c),
        productName: "Tea bags",
        tracksExpiry: false,
        levels: [
            { levelName: "Piece", wholesalePrice: 0.25 },
            { levelName: "Dozen", conversionQuantity: 12, wholesalePrice: 2.75 },
            { levelName: "Box", conversionQuantity: 10, wholesalePrice: 25.3 },
            { levelName: "Carton", conversionQuantity: 4, wholesalePrice: 101 },
        ],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const sup = (await admin.c.post("/api/suppliers").send({ name: "Bakaro Traders", phone: "0615 000 111" })).body.data.supplier;
    return { admin, tea: res.body.data.product, sup };
}
const buy = (c, tea, sup, unit, qty, unitCost, paid = 0) => c.post("/api/purchases").send({ supplierId: sup.id, items: [{ productId: tea.id, levelId: level(tea, unit), quantity: qty, unitCost }], amountPaid: paid });
const costs = async (c, tea) => Object.fromEntries((await c.get(`/api/products/${tea.id}`)).body.data.product.levels.map((l) => [l.levelName, l.costPrice]));
const bal = async () => InventoryBalance.findOne({}).lean();
const sell = (c, tea, unit, qty, paid) => c.post("/api/sales").send({ items: [{ productId: tea.id, levelId: level(tea, unit), quantity: qty }], amountPaid: paid });

describe("moving weighted average cost", () => {
    test("100 → 105 → 110 per Carton; smaller units follow (27.50 / 2.75 / 0.229167); selling prices untouched", async () => {
        const { admin, tea, sup } = await shop();
        assert.equal((await buy(admin.c, tea, sup, "Carton", 10, 100)).status, 201);
        assert.equal((await costs(admin.c, tea)).Carton, 100);
        await buy(admin.c, tea, sup, "Carton", 10, 110);
        assert.equal((await costs(admin.c, tea)).Carton, 105, "(1,000 + 1,100) / 20");
        const third = (await buy(admin.c, tea, sup, "Carton", 10, 120)).body.data.purchase;
        assert.deepEqual(await costs(admin.c, tea), { Piece: 0.229167, Dozen: 2.75, Box: 27.5, Carton: 110 }, "(2,100 + 1,200) / 30");
        const p = (await admin.c.get(`/api/products/${tea.id}`)).body.data.product;
        assert.deepEqual(p.levels.map((l) => l.wholesalePrice), [0.25, 2.75, 25.3, 101], "selling prices never follow costs");

        // The purchase records what it did to the stock.
        const detail = (await admin.c.get(`/api/purchases/${third.id}`)).body.data.purchase.items[0].stock;
        assert.deepEqual([detail.previousQuantity, detail.newQuantity, detail.previousValue, detail.newValue, detail.averagePerUnitAfter], [9600, 14400, 2100, 3300, 110]);
    });

    test("10 Cartons at 100 + 5 at 120 = 106.666667; purchases in any unit are converted to the base unit first", async () => {
        const { admin, tea, sup } = await shop();
        await buy(admin.c, tea, sup, "Carton", 10, 100);
        await buy(admin.c, tea, sup, "Carton", 5, 120);
        assert.equal((await costs(admin.c, tea)).Carton, 106.666667);
        // 480 Pieces at 0.25 each = 120 for one Carton's worth: (1,600 + 120) / 16 Cartons = 107.50
        await buy(admin.c, tea, sup, "Piece", 480, 0.25);
        assert.equal((await costs(admin.c, tea)).Carton, 107.5);
        // 4 Boxes at 30 = 120 for another Carton: (1,720 + 120) / 17 = 108.235294
        await buy(admin.c, tea, sup, "Box", 4, 30);
        assert.equal((await costs(admin.c, tea)).Carton, 108.235294);
        assert.equal((await bal()).quantity, 17 * 480);
    });

    test("a sale costs the exact share of stock value; the average doesn't change; profit = price − cost", async () => {
        const { admin, tea, sup } = await shop();
        await buy(admin.c, tea, sup, "Carton", 10, 100);
        await buy(admin.c, tea, sup, "Carton", 10, 110);
        await buy(admin.c, tea, sup, "Carton", 10, 120); // 0.2291666… per Piece
        const before = await bal();
        const s = (await sell(admin.c, tea, "Piece", 12, 3)).body.data.sale;
        const after = await bal();
        const cogs = (before.value - after.value) / 10_000;
        assert.equal(cogs, 2.75, "12 × 0.229167 = 2.75 exactly (a Dozen's cost)");
        assert.equal((await costs(admin.c, tea)).Carton, 110, "a sale never moves the average");
        const profit = (await admin.c.get("/api/reports/profit")).body.data;
        const piece = profit.byUnit.find((u) => u.unit === "Piece");
        assert.deepEqual([piece.quantity, piece.revenue, piece.costOfGoods ?? piece.cost], [12, 3, 2.75]);
        assert.equal(profit.summary.grossProfit, 0.25);

        // Customer return: back at the cost the sale recorded.
        const r = await admin.c.post(`/api/sales/${s.id}/returns`).send({ items: [{ itemIndex: 0, quantity: 12 }], refundMethod: "cash", reason: "Wrong tea" });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        assert.equal((await bal()).value, before.value, "stock value fully restored");
    });

    test("supplier return reverses at that purchase's cost; can't return what was already sold; cancel reverses the rest", async () => {
        const { admin, tea, sup } = await shop();
        await buy(admin.c, tea, sup, "Carton", 10, 100);
        const p2 = (await buy(admin.c, tea, sup, "Carton", 10, 120)).body.data.purchase; // average 110
        const ret = await admin.c.post(`/api/purchases/${p2.id}/returns`).send({ items: [{ itemIndex: 0, quantity: 5 }], reason: "Damaged in transport" });
        assert.equal(ret.status, 201, JSON.stringify(ret.body));
        assert.equal(ret.body.data.purchaseReturn.amount, 600, "5 × 120: the purchase's own cost");
        const b = await bal();
        assert.deepEqual([b.quantity / 480, b.value / 10_000], [15, 1600]);
        assert.equal((await costs(admin.c, tea)).Carton, 106.666667, "(2,200 − 600) / 15");
        let sup1 = (await admin.c.get(`/api/suppliers/${sup.id}`)).body.data.supplier;
        assert.equal(sup1.balance ?? sup1.owed ?? sup1.debt, 1600, "the store owes 600 less");

        const tooMany = await admin.c.post(`/api/purchases/${p2.id}/returns`).send({ items: [{ itemIndex: 0, quantity: 6 }], reason: "x x x" });
        assert.equal(tooMany.status, 400, "only 5 left on that purchase line");

        const cancel = await admin.c.post(`/api/purchases/${p2.id}/returns`).send({ cancel: true, reason: "Supplier took everything back" });
        assert.equal(cancel.status, 201, JSON.stringify(cancel.body));
        const p = (await admin.c.get(`/api/purchases/${p2.id}`)).body.data.purchase;
        assert.deepEqual([p.status, p.returnedAmount, p.balanceDue], ["returned", 1200, 0]);
        assert.equal((await costs(admin.c, tea)).Carton, 100, "only the first delivery is left");
        assert.equal((await bal()).value / 10_000, 1000);
        const types = (await InventoryMovement.find({}).lean()).map((m) => m.type);
        assert.equal(types.filter((t) => t === "PURCHASE_RETURN").length, 2);
    });

    test("stock that was already sold can't go back to the supplier", async () => {
        const { admin, tea, sup } = await shop();
        const p = (await buy(admin.c, tea, sup, "Box", 1, 30)).body.data.purchase; // one box = 120 pieces
        await sell(admin.c, tea, "Piece", 100, 25);
        const r = await admin.c.post(`/api/purchases/${p.id}/returns`).send({ items: [{ itemIndex: 0, quantity: 1 }], reason: "Late delivery" });
        assert.equal(r.status, 409);
        assert.equal(r.body.error.code, "ALREADY_SOLD");
    });

    test("damaged stock leaves at the average; the average stays; value and quantity stay consistent", async () => {
        const { admin, tea, sup } = await shop();
        await buy(admin.c, tea, sup, "Carton", 10, 100);
        await buy(admin.c, tea, sup, "Carton", 10, 110); // 105
        const r = await admin.c.post("/api/inventory/adjust").send({ productId: tea.id, levelId: level(tea, "Carton"), quantity: 2, direction: "out", reasonCode: "DAMAGED" });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const b = await bal();
        assert.deepEqual([b.quantity / 480, b.value / 10_000], [18, 1890]);
        assert.equal((await costs(admin.c, tea)).Carton, 105);
        const mv = await InventoryMovement.findOne({ type: "STOCK_ADJUSTMENT_OUT" }).lean();
        assert.deepEqual([mv.previousValue / 10_000, mv.newValue / 10_000], [2100, 1890], "valuation ledger");
    });

    test("once there is stock, cost prices are system-controlled: an entered cost is ignored", async () => {
        const { admin, tea, sup } = await shop();
        await buy(admin.c, tea, sup, "Carton", 2, 100);
        const p = (await admin.c.get(`/api/products/${tea.id}`)).body.data.product;
        const levels = p.levels.map((l) => ({ id: l.id, levelName: l.levelName, conversionQuantity: l.conversionQuantity, wholesalePrice: l.wholesalePrice, costPrice: l.levelName === "Carton" ? 999 : l.costPrice }));
        const r = await admin.c.patch(`/api/products/${tea.id}`).send({ levels, version: p.version });
        assert.ok([200].includes(r.status), JSON.stringify(r.body));
        assert.equal((await costs(admin.c, tea)).Carton, 100);
    });
});
