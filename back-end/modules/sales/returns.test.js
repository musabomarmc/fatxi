import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDb, setup, teardown } from "../../tests/helpers.js";
import { InventoryBalance, InventoryBatch, InventoryMovement } from "../products/models/inventory.model.js";
import { createProduct, inDays, level, makeAdmin, makeEmployee, receive } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

async function shop() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
    await receive(admin.c, rice, "Bag", 100, { unitCost: 15, expiresAt: inDays(300) });
    const cust = (await admin.c.post("/api/customers").send({ name: "Hodan Ali", phone: "0611" })).body.data.customer;
    return { admin, rice, cust };
}
const sell = (c, rice, customerId, bags, paid, extra = {}) => c.post("/api/sales").send({ customerId, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: bags }], amountPaid: paid, ...extra });
const ret = (c, saleId, body) => c.post(`/api/sales/${saleId}/returns`).send({ reason: "Customer changed mind", ...body });
const account = async (c, id) => (await c.get(`/api/customers/${id}`)).body.data.customer;
const stock = async () => (await InventoryBalance.findOne({}).lean()).quantity;

describe("returns and cancelled sales", () => {
    test("returning part of an unpaid sale lowers the debt and puts stock back", async () => {
        const { admin, rice, cust } = await shop();
        const sale = (await sell(admin.c, rice, cust.id, 4, 0)).body.data.sale;
        assert.equal(await stock(), 96);
        const r = await ret(admin.c, sale.id, { items: [{ itemIndex: 0, quantity: 1 }] });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        assert.deepEqual([r.body.data.saleReturn.amount, r.body.data.saleReturn.reducedDebt, r.body.data.saleReturn.refundAmount], [25, 25, 0]);
        assert.match(r.body.data.saleReturn.returnNumber, /^RTN-\d{6}$/);
        assert.equal(await stock(), 97);
        const inv = (await admin.c.get(`/api/sales/${sale.id}`)).body.data;
        assert.deepEqual([inv.sale.netTotal, inv.sale.balanceDue, inv.sale.items[0].returnedQuantity, inv.returns.length], [75, 75, 1, 1]);
        const acc = await account(admin.c, cust.id);
        assert.deepEqual([acc.debt, acc.totalPurchases, acc.totalPaid], [75, 75, 0]);
        const batch = await InventoryBatch.findOne({}).lean();
        assert.equal(batch.remainingQuantity, 97, "back into the batch it was sold from");
        assert.equal((await InventoryMovement.findOne({ type: "SALE_RETURN" }).lean()).referenceNumber, r.body.data.saleReturn.returnNumber);
    });

    test("cancelling a fully paid sale gives store credit by default, or cash when chosen", async () => {
        const { admin, rice, cust } = await shop();
        const a = (await sell(admin.c, rice, cust.id, 4, 100)).body.data.sale;
        const r = await ret(admin.c, a.id, { cancel: true });
        assert.deepEqual([r.body.data.saleReturn.kind, r.body.data.saleReturn.refundMethod, r.body.data.saleReturn.refundAmount], ["cancel", "store_credit", 100]);
        let acc = await account(admin.c, cust.id);
        assert.deepEqual([acc.storeCredit, acc.debt, acc.totalPaid, acc.totalPurchases], [100, 0, 100, 0], "money stays with the store as credit");
        assert.equal((await admin.c.get(`/api/sales/${a.id}`)).body.data.sale.status, "returned");
        assert.equal(await stock(), 100);
        assert.equal((await ret(admin.c, a.id, { cancel: true })).status, 400, "nothing left to cancel");

        const b = (await sell(admin.c, rice, cust.id, 8, 100)).body.data.sale; // 200: 100 credit used, 100 cash
        assert.equal(b.creditApplied, 100);
        const cash = await ret(admin.c, b.id, { items: [{ itemIndex: 0, quantity: 2 }], refundMethod: "cash" });
        assert.deepEqual([cash.body.data.saleReturn.refundAmount, cash.body.data.saleReturn.refundMethod], [50, "cash"]);
        acc = await account(admin.c, cust.id);
        assert.deepEqual([acc.debt, acc.storeCredit, acc.totalPaid], [0, 0, 150], "cash refund reduces money received");
    });

    test("a partly paid sale: the return clears the debt first, the rest is refunded", async () => {
        const { admin, rice, cust } = await shop();
        const sale = (await sell(admin.c, rice, cust.id, 4, 40)).body.data.sale; // owes 60
        const r = await ret(admin.c, sale.id, { items: [{ itemIndex: 0, quantity: 3 }], refundMethod: "cash" }); // 75
        assert.deepEqual([r.body.data.saleReturn.reducedDebt, r.body.data.saleReturn.refundAmount], [60, 15]);
        const acc = await account(admin.c, cust.id);
        assert.deepEqual([acc.debt, acc.totalPaid, acc.totalPurchases], [0, 25, 25]);
        const inv = (await admin.c.get(`/api/sales/${sale.id}`)).body.data.sale;
        assert.deepEqual([inv.netTotal, inv.amountPaid, inv.balanceDue, inv.status], [25, 25, 0, "paid"]);
    });

    test("walk-ins are refunded in cash; collected totals subtract refunds", async () => {
        const { admin, rice } = await shop();
        const sale = (await sell(admin.c, rice, null, 2, 50)).body.data.sale;
        assert.equal((await ret(admin.c, sale.id, { cancel: true, refundMethod: "store_credit" })).status, 400);
        const r = await ret(admin.c, sale.id, { cancel: true, refundMethod: "cash" });
        assert.equal(r.body.data.saleReturn.refundAmount, 50);
        const s = (await admin.c.get("/api/customers/summary")).body.data;
        assert.equal(s.totalCollected, 0);
    });

    test("damaged goods can be taken back without restocking; invoice discounts are shared fairly", async () => {
        const { admin, rice, cust } = await shop();
        const sale = (await sell(admin.c, rice, cust.id, 4, 0, { discount: 10 })).body.data.sale; // 100 − 10 = 90
        const r = await ret(admin.c, sale.id, { items: [{ itemIndex: 0, quantity: 2, restock: false }] });
        assert.equal(r.body.data.saleReturn.amount, 45, "half the goods = half the discounted total");
        assert.equal(await stock(), 96, "damaged goods don't go back into stock");
        const last = await ret(admin.c, sale.id, { items: [{ itemIndex: 0, quantity: 2 }] });
        assert.equal(last.body.data.saleReturn.amount, 45);
        assert.equal((await account(admin.c, cust.id)).debt, 0);
    });

    test("limits, permissions and the books", async () => {
        const { admin, rice, cust } = await shop();
        const sale = (await sell(admin.c, rice, cust.id, 2, 0)).body.data.sale;
        assert.equal((await ret(admin.c, sale.id, { items: [{ itemIndex: 0, quantity: 3 }] })).status, 400, "can't return more than sold");
        assert.equal((await ret(admin.c, sale.id, { items: [{ itemIndex: 0, quantity: 1 }], reason: "" })).status, 400, "a reason is required");
        const emp = await makeEmployee(["products:view", "customers:view", "sales:view", "sales:sell"]);
        assert.equal((await ret(emp.c, sale.id, { items: [{ itemIndex: 0, quantity: 1 }] })).status, 403);
        const key = "return-key-0001";
        const [x, y] = await Promise.all([ret(admin.c, sale.id, { items: [{ itemIndex: 0, quantity: 1 }], idempotencyKey: key }), ret(admin.c, sale.id, { items: [{ itemIndex: 0, quantity: 1 }], idempotencyKey: key })]);
        assert.equal(x.body.data.saleReturn.returnNumber, y.body.data.saleReturn.returnNumber, "a retried return is recorded once");
        const paid = (await sell(admin.c, rice, cust.id, 2, 0)).body.data.sale;
        const p = (await admin.c.post("/api/payments").send({ customerId: cust.id, amount: 50, method: "evc_plus", allocations: [{ saleId: paid.id, amount: 50 }] })).body.data.payment;
        await ret(admin.c, paid.id, { items: [{ itemIndex: 0, quantity: 1 }] });
        const rev = await admin.c.post(`/api/payments/${p.id}/reverse`).send({ reason: "Mistake" });
        assert.equal(rev.status, 409);
        assert.equal(rev.body.error.code, "SALE_HAS_RETURNS");
        assert.deepEqual((await admin.c.get("/api/finance/reconcile")).body.data.mismatches, []);
    });
});
