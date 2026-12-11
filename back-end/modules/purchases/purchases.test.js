import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDb, setup, teardown } from "../../tests/helpers.js";
import { InventoryBalance, InventoryBatch, InventoryMovement } from "../products/models/inventory.model.js";
import { createProduct, inDays, level, makeAdmin, makeEmployee } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

async function shop() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
    const sup = (await admin.c.post("/api/suppliers").send({ name: "Bakaro Traders", phone: "0615 000 111" })).body.data.supplier;
    return { admin, rice, sup };
}
const buy = (c, rice, supplierId, bags, unitCost, paid, extra = {}) =>
    c.post("/api/purchases").send({ supplierId, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: bags, unitCost, expiresAt: inDays(300) }], amountPaid: paid, ...extra });
const supplier = async (c, id) => (await c.get(`/api/suppliers/${id}`)).body.data.supplier;
const balance = async () => InventoryBalance.findOne({}).lean();

describe("suppliers and purchases", () => {
    test("a purchase receives stock as a new batch with cost, expiry and supplier, and records what is owed", async () => {
        const { admin, rice, sup } = await shop();
        const r = await buy(admin.c, rice, sup.id, 10, 15, 50, { supplierInvoice: "BK-778" });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const p = r.body.data.purchase;
        assert.match(p.purchaseNumber, /^PUR-\d{6}$/);
        assert.deepEqual([p.total, p.amountPaid, p.balanceDue, p.status], [150, 50, 100, "partial"]);
        assert.match(r.body.data.payment.paymentNumber, /^SPY-\d{6}$/);
        assert.equal((await balance()).quantity, 10);
        const batch = await InventoryBatch.findOne({}).lean();
        assert.deepEqual([batch.remainingQuantity, batch.source, batch.supplierName, String(batch.supplier)], [10, "receipt", "Bakaro Traders", sup.id]);
        const mv = await InventoryMovement.findOne({ type: "PURCHASE" }).lean();
        assert.equal(mv.referenceNumber, p.purchaseNumber);
        const s = await supplier(admin.c, sup.id);
        assert.deepEqual([s.owed, s.totalPurchases, s.totalPaid, s.purchasesCount, s.status], [100, 150, 50, 1, "owed"]);
        const view = (await admin.c.get(`/api/purchases/${p.id}`)).body.data;
        assert.equal(view.payments.length, 1);
        assert.equal(view.purchase.supplierInvoice, "BK-778");
    });

    test("weighted average cost follows purchase prices, and discounts lower the cost of the goods", async () => {
        const { admin, rice, sup } = await shop();
        await buy(admin.c, rice, sup.id, 10, 10, 100);
        await buy(admin.c, rice, sup.id, 10, 22, 200, { discount: 20 }); // 220 − 20 = 200 → 20 a bag
        const b = await balance();
        assert.equal(b.quantity, 20);
        const product = (await admin.c.get(`/api/products/${rice.id}`)).body.data.product;
        assert.equal(product.averageCost, 15, "(100 + 200) / 20");
    });

    test("paying a supplier: oldest invoices first, overpayment becomes an advance used on the next purchase", async () => {
        const { admin, rice, sup } = await shop();
        const a = (await buy(admin.c, rice, sup.id, 4, 10, 0)).body.data.purchase; // 40
        const b = (await buy(admin.c, rice, sup.id, 6, 10, 0)).body.data.purchase; // 60
        const pay = await admin.c.post("/api/supplier-payments").send({ supplierId: sup.id, amount: 130, method: "evc_plus" });
        assert.equal(pay.status, 201, JSON.stringify(pay.body));
        assert.deepEqual(pay.body.data.payment.allocations.map((x) => [x.purchaseNumber, x.amount]), [[a.purchaseNumber, 40], [b.purchaseNumber, 60]]);
        assert.equal(pay.body.data.payment.advanceAdded, 30);
        let s = await supplier(admin.c, sup.id);
        assert.deepEqual([s.owed, s.advance, s.status], [0, 30, "advance"]);

        const c = (await buy(admin.c, rice, sup.id, 5, 10, 20)).body.data.purchase; // 50: 30 advance + 20 cash
        assert.deepEqual([c.advanceApplied, c.paidAtPurchase, c.balanceDue, c.status], [30, 20, 0, "paid"]);
        s = await supplier(admin.c, sup.id);
        assert.deepEqual([s.owed, s.advance], [0, 0]);
        assert.equal((await admin.c.post(`/api/supplier-payments/${pay.body.data.payment.id}/reverse`).send({ reason: "Wrong amount" })).body.error.code, "ADVANCE_USED");
        assert.equal((await buy(admin.c, rice, sup.id, 1, 10, 11)).status, 400, "can't pay more than the purchase");
    });

    test("reversing a supplier payment reopens the invoices, once, with a reason", async () => {
        const { admin, rice, sup } = await shop();
        const p = (await buy(admin.c, rice, sup.id, 5, 10, 0)).body.data.purchase;
        const pay = (await admin.c.post("/api/supplier-payments").send({ supplierId: sup.id, amount: 50, method: "bank_transfer", allocations: [{ purchaseId: p.id, amount: 50 }] })).body.data.payment;
        assert.equal((await admin.c.get(`/api/purchases/${p.id}`)).body.data.purchase.status, "paid");
        assert.equal((await admin.c.post(`/api/supplier-payments/${pay.id}/reverse`).send({ reason: "" })).status, 400);
        const r = await admin.c.post(`/api/supplier-payments/${pay.id}/reverse`).send({ reason: "Bank transfer bounced" });
        assert.equal(r.status, 200);
        assert.equal(r.body.data.payment.reversed, true);
        assert.equal((await admin.c.post(`/api/supplier-payments/${pay.id}/reverse`).send({ reason: "Again" })).status, 409);
        const view = (await admin.c.get(`/api/purchases/${p.id}`)).body.data.purchase;
        assert.deepEqual([view.balanceDue, view.status], [50, "unpaid"]);
        assert.equal((await supplier(admin.c, sup.id)).owed, 50);
        const st = (await admin.c.get(`/api/suppliers/${sup.id}/statement`)).body.data.statement;
        assert.deepEqual(st.entries.map((e) => e.type), ["PURCHASE", "PAYMENT", "PAYMENT_REVERSAL"]);
        assert.equal(st.closingBalance, 50);
        assert.deepEqual((await admin.c.get("/api/supplier-payments/reconcile")).body.data.mismatches, []);
    });

    test("permissions: buying on credit, seeing balances, paying", async () => {
        const { admin, rice, sup } = await shop();
        const clerk = await makeEmployee(["products:view", "suppliers:view", "purchases:create", "purchases:view"]);
        assert.equal((await buy(clerk.c, rice, sup.id, 2, 10, 10)).status, 403, "no credit permission");
        const ok = await buy(clerk.c, rice, sup.id, 2, 10, 20);
        assert.equal(ok.status, 201, JSON.stringify(ok.body));
        const s = await supplier(clerk.c, sup.id);
        assert.equal(s.owed, undefined, "balances hidden without suppliers:debts");
        assert.equal((await clerk.c.post("/api/supplier-payments").send({ supplierId: sup.id, amount: 5, method: "evc_plus" })).status, 403);
        assert.equal((await clerk.c.get("/api/suppliers/summary")).status, 403);
        const none = await makeEmployee(["products:view"], "Nobody");
        assert.equal((await buy(none.c, rice, sup.id, 1, 10, 10)).status, 403);
        const summary = (await admin.c.get("/api/suppliers/summary")).body.data;
        assert.deepEqual([summary.suppliers, summary.totalOwed, summary.purchasesThisMonth], [1, 0, 20]);
    });

    test("duplicate suppliers are flagged, idempotent purchases are recorded once, expiry is required", async () => {
        const { admin, rice, sup } = await shop();
        const dup = await admin.c.post("/api/suppliers").send({ name: "Bakaro Traders", phone: "" });
        assert.equal(dup.status, 409);
        assert.equal(dup.body.error.code, "SIMILAR_SUPPLIERS");
        assert.equal((await admin.c.post("/api/suppliers").send({ name: "Bakaro Traders", confirmDuplicate: true })).status, 201);
        const key = "purchase-key-0001";
        const [x, y] = await Promise.all([buy(admin.c, rice, sup.id, 3, 10, 30, { idempotencyKey: key }), buy(admin.c, rice, sup.id, 3, 10, 30, { idempotencyKey: key })]);
        assert.equal(x.body.data.purchase.purchaseNumber, y.body.data.purchase.purchaseNumber);
        assert.equal((await balance()).quantity, 3);
        const noExpiry = await admin.c.post("/api/purchases").send({ supplierId: sup.id, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 1, unitCost: 10 }], amountPaid: 10 });
        assert.equal(noExpiry.status, 400);
        assert.equal((await balance()).quantity, 3, "nothing received when the purchase fails");
    });
test("each line can be ticked as received (who and when), and un-ticked; only people who record purchases can tick", async () => {
        const { admin, rice, sup } = await shop();
        const p = (await buy(admin.c, rice, sup.id, 4, 15, 60)).body.data.purchase;
        assert.equal(p.items[0].received, false, "not confirmed until someone ticks it");
        const on = await admin.c.put(`/api/purchases/${p.id}/items/0/received`).send({ received: true });
        assert.equal(on.status, 200, JSON.stringify(on.body));
        const line = (await admin.c.get(`/api/purchases/${p.id}`)).body.data.purchase.items[0];
        assert.deepEqual([line.received, line.receivedBy], [true, "Amina Admin"]);
        assert.ok(line.receivedAt);
        assert.equal((await admin.c.put(`/api/purchases/${p.id}/items/0/received`).send({ received: false })).status, 200);
        assert.equal((await admin.c.get(`/api/purchases/${p.id}`)).body.data.purchase.items[0].received, false);
        assert.equal((await admin.c.put(`/api/purchases/${p.id}/items/5/received`).send({ received: true })).status, 400);
        const viewer = await makeEmployee(["purchases:view"]);
        assert.equal((await viewer.c.put(`/api/purchases/${p.id}/items/0/received`).send({ received: true })).status, 403);
    });
test("stock received outside a purchase (e.g. a new product's first stock) can be linked to a supplier from the list", async () => {
        const { admin, rice, sup } = await shop();
        const r = await admin.c.post("/api/inventory/receive").send({ productId: rice.id, levelId: level(rice, "Bag"), quantity: 3, unitCost: 12, expiresAt: inDays(200), supplierId: sup.id, supplierName: "typed name is ignored" });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const batch = await InventoryBatch.findOne({}).lean();
        assert.deepEqual([String(batch.supplier), batch.supplierName], [sup.id, "Bakaro Traders"]);
        const bad = await admin.c.post("/api/inventory/receive").send({ productId: rice.id, levelId: level(rice, "Bag"), quantity: 1, unitCost: 12, expiresAt: inDays(200), supplierId: "000000000000000000000000" });
        assert.equal(bad.status, 400);
    });
});
