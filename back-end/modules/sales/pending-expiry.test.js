import "./test-env.js";
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { resetDb, setup, teardown } from "../../tests/helpers.js";
import { CustomerActivity, OrderRequest, Sale } from "./models.js";
import { deleteExpiredPendingSales } from "./services/pendingExpiry.service.js";
import { Activity } from "../products/models/inventory.model.js";
import { createProduct, inDays, level, makeAdmin, receive, stockOf } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

const DAY = 86_400_000;
const later = (days) => new Date(Date.now() + days * DAY);

async function shop() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", tracksExpiry: true, levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
    await receive(admin.c, rice, "Bag", 200, { unitCost: 15, expiresAt: inDays(300) });
    const customer = (await admin.c.post("/api/customers").send({ name: "Hodan Ali", phone: "+252 61 555 0101" })).body.data.customer;
    const line = (quantity, extra = {}) => ({ productId: rice.id, levelId: level(rice, "Bag"), quantity, ...extra });
    const sell = async (body) => (await admin.c.post("/api/sales").send({ customerId: customer.id, ...body })).body.data.sale;
    return { admin, rice, customer, line, sell };
}

test("a pending invoice older than 7 days is deleted, its stock returns and no history is written", async () => {
    const { admin, rice, customer, line, sell } = await shop();
    const s = await sell({ items: [line(4)], complete: false });
    // Edited while pending: only the quantity held now may come back.
    assert.equal((await admin.c.put(`/api/sales/${s.id}`).send({ items: [line(6, { itemIndex: 0 })] })).status, 200);
    const order = await OrderRequest.create({ orderNumber: "ORD-1", customer: customer.id, customerName: "Hodan Ali", user: new mongoose.Types.ObjectId(), items: [{ product: rice.id, productName: "Rice 5kg", levelId: level(rice, "Bag"), levelName: "Bag", quantity: 4, unitPrice: 2500, lineTotal: 10000 }], total: 10000, status: "approved", sale: s.id, invoiceNumber: s.invoiceNumber });

    assert.deepEqual(await deleteExpiredPendingSales(later(6.9)), { deleted: 0 });
    assert.equal(await stockOf(admin.c, rice), 194);

    const logs = async () => [await Activity.countDocuments(), await CustomerActivity.countDocuments(), await mongoose.connection.db.collection("audit_logs").countDocuments()];
    const before = await logs();
    assert.deepEqual(await deleteExpiredPendingSales(later(7.1)), { deleted: 1 });
    assert.deepEqual(await logs(), before, "nothing added to any history");
    assert.equal(await Sale.countDocuments(), 0);
    assert.equal(await stockOf(admin.c, rice), 200);
    assert.equal((await admin.c.get(`/api/sales/${s.id}`)).status, 404);
    const o = await OrderRequest.findById(order._id).lean();
    assert.deepEqual([o.status, o.sale, o.invoiceNumber], ["cancelled", null, null]);
    assert.deepEqual(await deleteExpiredPendingSales(later(8)), { deleted: 0 });
    assert.equal(await stockOf(admin.c, rice), 200, "stock comes back once");
});

test("completed invoices are never deleted: paid, owed, or waiting for an edit's difference", async () => {
    const { admin, rice, line, sell } = await shop();
    await sell({ items: [line(1)], amountPaid: 25 });
    await sell({ items: [line(1)], amountPaid: 0 });
    const edited = await sell({ items: [line(2)], amountPaid: 0 });
    const e = await admin.c.put(`/api/sales/${edited.id}`).send({ items: [line(3, { itemIndex: 0 })] });
    assert.equal(e.body.data.sale.stage, "pending");
    assert.deepEqual(await deleteExpiredPendingSales(later(60)), { deleted: 0 });
    assert.equal(await Sale.countDocuments(), 3);
    assert.equal(await stockOf(admin.c, rice), 195);
});
