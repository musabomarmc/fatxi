// Permanent system records: Walking Customer and Unknown Supplier.
process.env.TEST_MODULES = "products,sales,purchases";
process.env.PRODUCTS_CURRENCY = "USD";
process.env.PRODUCTS_CURRENCY_DECIMALS = "2";
const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const mongoose = (await import("mongoose")).default;
const { resetDb, setup, teardown } = await import("../../tests/helpers.js");
const { Customer, Sale } = await import("../sales/models.js");
const { Supplier } = await import("./models.js");
const { InventoryBatch } = await import("../products/models/inventory.model.js");
const { createProduct, inDays, level, makeAdmin, makeEmployee, receive } = await import("../products/test-fixtures.js");
const { up } = await import("../../migrations/013-system-records.js");

before(setup);
after(teardown);
beforeEach(resetDb);

async function shop() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
    await receive(admin.c, rice, "Bag", 50, { unitCost: 15, expiresAt: inDays(300) });
    return { admin, rice };
}
const sell = (c, rice, body) => c.post("/api/sales").send({ items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 2 }], ...body });

describe("Walking Customer", () => {
    test("a sale without a customer belongs to Walking Customer, which is created once and never duplicated", async () => {
        const { admin, rice } = await shop();
        const s1 = (await sell(admin.c, rice, { amountPaid: 50 })).body.data.sale;
        const s2 = (await sell(admin.c, rice, { amountPaid: 50 })).body.data.sale;
        assert.equal(s1.customerName, "Walking Customer");
        assert.equal(s1.walkIn, true);
        assert.equal(s1.customer.id, s2.customer.id, "the same record every time");
        assert.equal(await Customer.countDocuments({ systemKey: "walking-customer" }), 1);
        const w = (await admin.c.get("/api/customers/walking")).body.data.customer;
        assert.deepEqual([w.id, w.isSystem, w.creditAllowed], [s1.customer.id, true, false]);
        // Picking it explicitly works the same way.
        const s3 = (await sell(admin.c, rice, { customerId: w.id, amountPaid: 50 })).body.data.sale;
        assert.equal(s3.walkIn, true);
    });

    test("it must pay in full — no debt, not even with an override", async () => {
        const { admin, rice } = await shop();
        const r = await sell(admin.c, rice, { amountPaid: 20, override: { reason: "Regular customer, trust them" } });
        assert.equal(r.status, 400);
        assert.match(r.body.error.message, /pay in full/);
        assert.equal(await Sale.countDocuments({}), 0, "nothing saved");
    });

    test("it can't be renamed, archived, given credit, a sign-in or a debt payment", async () => {
        const { admin } = await shop();
        const w = (await admin.c.get("/api/customers/walking")).body.data.customer;
        assert.equal((await admin.c.patch(`/api/customers/${w.id}`).send({ name: "Someone else" })).status, 400);
        assert.equal((await admin.c.post(`/api/customers/${w.id}/archive`).send({ archived: true })).status, 400);
        assert.equal((await admin.c.put(`/api/customers/${w.id}/rules`).send({ creditAllowed: true })).status, 400);
        assert.equal((await admin.c.put(`/api/customers/${w.id}/rules`).send({ debtLimit: 100 })).status, 400);
        assert.equal((await admin.c.post(`/api/customers/${w.id}/login`).send({ enabled: true, email: "walk@example.com" })).status, 400);
        assert.equal((await admin.c.post("/api/payments").send({ customerId: w.id, amount: 10, method: "evc_plus" })).status, 400);
        assert.equal((await admin.c.patch(`/api/customers/${w.id}`).send({ address: "Bakaaraha" })).status, 200, "other details can still be edited");
    });

    test("it is not counted as a customer on the dashboard", async () => {
        const { admin, rice } = await shop();
        await sell(admin.c, rice, { amountPaid: 50 });
        const s = (await admin.c.get("/api/customers/summary")).body.data;
        assert.deepEqual([s.customers, s.customersFullyPaid], [0, 0]);
    });
});

describe("Unknown Supplier", () => {
    test("is available on demand, never duplicated, locked, and usable for purchases", async () => {
        const { admin, rice } = await shop();
        const a = (await admin.c.get("/api/suppliers/unknown")).body.data.supplier;
        const b = (await admin.c.get("/api/suppliers/unknown")).body.data.supplier;
        assert.deepEqual([a.id === b.id, a.name, a.isSystem], [true, "Unknown Supplier", true]);
        assert.equal(await Supplier.countDocuments({ systemKey: "unknown-supplier" }), 1);
        assert.equal((await admin.c.patch(`/api/suppliers/${a.id}`).send({ name: "Bakaro" })).status, 400);
        assert.equal((await admin.c.post(`/api/suppliers/${a.id}/archive`).send({ archived: true })).status, 400);
        const p = await admin.c.post("/api/purchases").send({ supplierId: a.id, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 5, unitCost: 15, expiresAt: inDays(200) }], amountPaid: 75 });
        assert.equal(p.status, 201, JSON.stringify(p.body));
        assert.equal(p.body.data.purchase.supplier.name, "Unknown Supplier");
    });

    test("stock received with no supplier is linked to it", async () => {
        const { admin, rice } = await shop();
        const sup = (await admin.c.get("/api/suppliers/unknown")).body.data.supplier;
        const r = await admin.c.post("/api/inventory/receive").send({ productId: rice.id, levelId: level(rice, "Bag"), quantity: 2, unitCost: 15, expiresAt: inDays(100) });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const batch = await InventoryBatch.findOne({}).sort({ createdAt: -1 }).lean();
        assert.deepEqual([String(batch.supplier), batch.supplierName], [sup.id, "Unknown Supplier"]);
    });

    test("an employee without supplier rights can't fetch it", async () => {
        await makeAdmin();
        const e = await makeEmployee(["products:view"]);
        assert.equal((await e.c.get("/api/suppliers/unknown")).status, 403);
    });
});

describe("name and phone typed for one sale or purchase", () => {
    test("a Walking Customer sale shows the typed name/phone, but no customer is created", async () => {
        const { admin, rice } = await shop();
        const before = await Customer.countDocuments({});
        const s = (await sell(admin.c, rice, { amountPaid: 50, contact: { name: "Cali Nuur", phone: "0617 000 111" } })).body.data.sale;
        assert.deepEqual([s.customerName, s.contact.name, s.contact.phone, s.walkIn], ["Cali Nuur", "Cali Nuur", "0617 000 111", true]);
        assert.equal(s.customer.name, "Walking Customer", "the account is still Walking Customer");
        assert.equal(await Customer.countDocuments({}), before + 1, "only Walking Customer itself was created");
        const receipt = (await admin.c.get("/api/payments")).body.data.items[0];
        assert.equal(receipt.customerName, "Cali Nuur");
        // Ignored for a real customer.
        const real = (await admin.c.post("/api/customers").send({ name: "Hodan", phone: "0615 111 222" })).body.data.customer;
        const s2 = (await sell(admin.c, rice, { customerId: real.id, amountPaid: 50, contact: { name: "Someone", phone: "1" } })).body.data.sale;
        assert.deepEqual([s2.customerName, s2.contact], ["Hodan", null]);
    });

    test("an Unknown Supplier purchase keeps the typed name/phone, but no supplier is created", async () => {
        const { admin, rice } = await shop();
        const u = (await admin.c.get("/api/suppliers/unknown")).body.data.supplier;
        const p = (await admin.c.post("/api/purchases").send({ supplierId: u.id, contact: { name: "Xamar Traders", phone: "0615 999 000" }, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 2, unitCost: 15, expiresAt: inDays(200) }], amountPaid: 30 })).body.data.purchase;
        assert.deepEqual([p.supplier.name, p.contact.name, p.contact.phone], ["Unknown Supplier", "Xamar Traders", "0615 999 000"]);
        assert.equal(await Supplier.countDocuments({}), 1);
        assert.equal((await admin.c.get("/api/purchases?search=xamar")).body.data.total, 1, "searchable by the typed name");
    });
});

describe("finance balances: who owes whom, with the documents", () => {
    test("customers who owe you and suppliers you owe, each with their open invoices/purchases", async () => {
        const { admin, rice } = await shop();
        const cust = (await admin.c.post("/api/customers").send({ name: "Cali Xasan", phone: "0617 000 333" })).body.data.customer;
        const inv = (await sell(admin.c, rice, { customerId: cust.id, amountPaid: 20 })).body.data.sale; // owes 30
        const sup = (await admin.c.post("/api/suppliers").send({ name: "Haaji Traders", phone: "0615 444 555" })).body.data.supplier;
        const pur = (await admin.c.post("/api/purchases").send({ supplierId: sup.id, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 10, unitCost: 15, expiresAt: inDays(200) }], amountPaid: 100 })).body.data.purchase; // owe 50
        const b = (await admin.c.get("/api/finance/balances")).body.data;
        const owed = b.owedToYou.find((r) => r.name === "Cali Xasan");
        assert.deepEqual([owed.amount, owed.documents.map((d) => [d.number, d.amount, d.id])], [30, [[inv.invoiceNumber, 30, inv.id]]]);
        const owe = b.youOwe.find((r) => r.name === "Haaji Traders");
        assert.deepEqual([owe.kind, owe.amount, owe.documents.map((d) => [d.number, d.amount, d.id])], ["supplier", 50, [[pur.purchaseNumber, 50, pur.id]]]);
        assert.deepEqual([b.totals.owedToYou, b.totals.youOwe], [30, 50]);
    });

    test("supplier figures only for people who may see supplier debts", async () => {
        await makeAdmin();
        const e = await makeEmployee(["customers:debts"]);
        const b = (await e.c.get("/api/finance/balances")).body.data;
        assert.equal(b.includesSuppliers, false);
        assert.equal((await (await makeEmployee(["products:view"], "Nobody")).c.get("/api/finance/balances")).status, 403);
    });
});

describe("the 013 migration", () => {
    test("creates both records once; running it again adds nothing", async () => {
        await makeAdmin();
        const db = mongoose.connection.db;
        assert.equal((await up(db)).created, 2);
        assert.equal((await up(db)).created, 0);
        assert.equal(await Customer.countDocuments({ systemKey: "walking-customer" }), 1);
        assert.equal(await Supplier.countDocuments({ systemKey: "unknown-supplier" }), 1);
    });
});
