import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { client, resetDb, setup, teardown } from "../../tests/helpers.js";
import { Sale } from "./models.js";
import { createProduct, level, makeAdmin, receive } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

async function shop() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", tracksExpiry: false, levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
    await receive(admin.c, rice, "Bag", 50, { unitCost: 15 });
    const customer = async (name, phone) => (await admin.c.post("/api/customers").send({ name, phone })).body.data.customer;
    const sell = (customerId, bags, paid) => admin.c.post("/api/sales").send({ customerId, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: bags }], amountPaid: paid });
    return { admin, rice, customer, sell };
}

describe("customer list filters", () => {
    test("status=overdue lists only customers with an unpaid invoice past its due date (the dashboard's link)", async () => {
        const { admin, customer, sell } = await shop();
        const late = await customer("Late Layla", "0615 100 001");
        const owes = await customer("Owes Omar", "0615 100 002");
        const paid = await customer("Paid Pat", "0615 100 003");
        const lateSale = (await sell(late.id, 2, 0)).body.data.sale;
        await sell(owes.id, 2, 0); // debt, but not due yet
        await sell(paid.id, 2, 50);
        await Sale.updateOne({ _id: lateSale.id }, { $set: { dueDate: new Date(Date.now() - 3 * 86_400_000) } });

        const res = await admin.c.get("/api/customers?status=overdue");
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.deepEqual(res.body.data.items.map((c) => c.name), ["Late Layla"]);
        const debt = await admin.c.get("/api/customers?status=debt");
        assert.deepEqual(debt.body.data.items.map((c) => c.name).sort(), ["Late Layla", "Owes Omar"]);
    });
});

describe("store currency", () => {
    test("a signed-in customer can read the currency used to format amounts (/api/products/meta)", async () => {
        const { admin } = await shop();
        await admin.c.post("/api/customers").send({ name: "Ayaan Warsame", phone: "0615 777 888", canSignIn: true, email: "ayaan@example.com" });
        const me = await client();
        await me.post("/api/auth/login").send({ email: "ayaan@example.com", password: "Cu12345678" });
        await me.post("/api/me/password").send({ newPassword: "Ayaan4Password!" });
        const meta = await me.get("/api/products/meta");
        assert.equal(meta.status, 200, JSON.stringify(meta.body));
        assert.ok(meta.body.data.currency && Number.isInteger(meta.body.data.priceDecimals));
        assert.equal((await me.get("/api/products")).status, 403, "the product list itself stays staff-only");
        assert.equal((await (await client()).get("/api/products/meta")).status, 401, "signed-out visitors still can't read it");
    });
});
