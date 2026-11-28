import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { client, resetDb, setup, teardown } from "../../tests/helpers.js";
import { createProduct, level, makeAdmin, makeEmployee, receive, stockOf } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

/** A shop with rice in stock and a customer who can sign in (already signed in as `me`). */
async function shop() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", tracksExpiry: false, levels: [{ levelName: "Bag", wholesalePrice: 25 }, { levelName: "Sack", conversionQuantity: 10, wholesalePrice: 240 }] });
    await receive(admin.c, rice, "Bag", 100, { unitCost: 15 });
    const customer = (await admin.c.post("/api/customers").send({ name: "Ayaan Warsame", phone: "0615 777 888", canSignIn: true, email: "ayaan@example.com" })).body.data.customer;
    const me = await client();
    await me.post("/api/auth/login").send({ email: "ayaan@example.com", password: "Cu12345678" });
    await me.post("/api/me/password").send({ newPassword: "Ayaan4Password!" });
    return { admin, rice, customer, me };
}
const order = (me, rice, quantity = 4, extra = {}) => me.post("/api/my/orders").send({ items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity }], ...extra });

describe("customer permissions", () => {
    test("by default customers see their account but not the shop; admins switch the shop on for everyone", async () => {
        const { admin, rice, me } = await shop();
        const acc = (await me.get("/api/my/account")).body.data;
        assert.deepEqual(acc.portal, { balance: true, invoices: true, payments: true, statement: true, upcoming: true, products: false, orders: false });
        assert.equal((await me.get("/api/my/products")).status, 403);
        assert.equal((await order(me, rice)).status, 403);

        const r = await admin.c.put("/api/customer-permissions").send({ products: true, orders: true });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual([r.body.data.store.orders, r.body.data.customers.length], [true, 1]);
        const list = (await me.get("/api/my/products")).body.data;
        assert.equal(list.items[0].productName, "Rice 5kg");
        assert.deepEqual(list.items[0].levels.map((l) => [l.levelName, l.price, l.available]), [["Sack", 240, true], ["Bag", 25, true]]);
        assert.ok(!JSON.stringify(list).includes("costPrice") && list.items[0].stock === undefined, "no stock numbers or costs for customers");
        const user = (await me.get("/api/auth/me")).body.data?.user ?? (await me.get("/api/me")).body.data?.user;
        if (user) assert.ok(user.permissions.includes("portal:orders"));
    });

    test("one customer can be set differently from everyone else", async () => {
        const { admin, rice, customer, me } = await shop();
        const s = (await admin.c.post("/api/sales").send({ customerId: customer.id, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 2 }], amountPaid: 0 })).body.data.sale;
        assert.equal((await me.get(`/api/my/sales/${s.id}`)).status, 200);
        const r = await admin.c.put(`/api/customer-permissions/${customer.id}`).send({ invoices: false, balance: false });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await me.get(`/api/my/sales/${s.id}`)).status, 403);
        const acc = (await me.get("/api/my/account")).body.data;
        assert.deepEqual([acc.openInvoices.length, acc.customer.debt], [0, undefined], "invoices and debt hidden");
        await admin.c.put(`/api/customer-permissions/${customer.id}`).send({ invoices: null });
        assert.equal((await me.get(`/api/my/sales/${s.id}`)).status, 200, "back to the store-wide setting");
        const log = (await admin.c.get(`/api/customers/${customer.id}/activity`)).body.data.items;
        assert.ok(log.some((a) => a.action === "portal.change"));
    });

    test("only people with 'Manage customer permissions' open the page", async () => {
        await shop();
        const clerk = await makeEmployee(["customers:view", "customers:edit"], "Clerk");
        assert.equal((await clerk.c.get("/api/customer-permissions")).status, 403);
    });
});

describe("order requests", () => {
    test("customer sends a cart; nothing is held until staff approve it into a pending invoice", async () => {
        const { admin, rice, me } = await shop();
        await admin.c.put("/api/customer-permissions").send({ orders: true });
        const o = await order(me, rice, 4, { note: "Deliver Thursday" });
        assert.equal(o.status, 201, JSON.stringify(o.body));
        assert.deepEqual([o.body.data.order.status, o.body.data.order.total], ["pending", 100]);
        assert.equal(await stockOf(admin.c, rice), 100, "a request holds no stock");

        const queue = (await admin.c.get("/api/orders")).body.data;
        assert.deepEqual([queue.items.length, queue.pending], [1, 1]);
        const ok = await admin.c.post(`/api/orders/${o.body.data.order.id}/approve`).send({});
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.deepEqual([ok.body.data.sale.stage, ok.body.data.sale.total], ["pending", 100]);
        assert.equal(await stockOf(admin.c, rice), 96, "approved → pending invoice holds the stock");
        assert.equal((await admin.c.post(`/api/orders/${o.body.data.order.id}/approve`).send({})).status, 409, "never twice");

        const mine = (await me.get("/api/my/orders")).body.data.items[0];
        assert.deepEqual([mine.status, mine.invoiceNumber], ["approved", ok.body.data.sale.invoiceNumber]);
    });

    test("reject with a reason; the customer can cancel a request that is still waiting", async () => {
        const { admin, rice, me } = await shop();
        await admin.c.put("/api/customer-permissions").send({ orders: true });
        const a = (await order(me, rice, 2)).body.data.order;
        const b = (await order(me, rice, 1)).body.data.order;
        assert.equal((await admin.c.post(`/api/orders/${a.id}/reject`).send({ reason: "Out of season" })).status, 200);
        assert.equal((await me.post(`/api/my/orders/${b.id}/cancel`).send({})).status, 200);
        assert.equal((await me.post(`/api/my/orders/${a.id}/cancel`).send({})).status, 409);
        const mine = (await me.get("/api/my/orders")).body.data.items;
        assert.deepEqual(mine.map((x) => [x.status, x.reason]).sort(), [["cancelled", "Cancelled by the customer"], ["rejected", "Out of season"]]);
    });

    test("a suspended customer can't send requests", async () => {
        const { admin, rice, customer, me } = await shop();
        await admin.c.put("/api/customer-permissions").send({ orders: true });
        await admin.c.put(`/api/customers/${customer.id}/rules`).send({ accountStatus: "suspended", reason: "Unpaid" });
        assert.equal((await order(me, rice)).status, 403);
    });
});
