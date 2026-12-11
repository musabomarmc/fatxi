import "./test-env.js";
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { client, registerUser, resetDb, setup, teardown } from "../../tests/helpers.js";
import { User } from "../../models/user.model.js";
import { Notification } from "../../models/notification.model.js";
import { OrderRequest } from "./models.js";
import { rejectUnansweredOrders } from "./services/orders.service.js";
import { createProduct, level, makeAdmin, makeEmployee, receive } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

const DAY = 86_400_000;

async function shop() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", tracksExpiry: false, levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
    await receive(admin.c, rice, "Bag", 100, { unitCost: 15 });
    const customer = (await admin.c.post("/api/customers").send({ name: "Ayaan Warsame", phone: "0615 777 888", canSignIn: true, email: "ayaan@example.com" })).body.data.customer;
    return { admin, rice, customer };
}

test("an order request nobody answers within 7 days is rejected; the customer and every admin are told", async () => {
    const { admin, rice } = await shop();
    await admin.c.put("/api/customer-permissions").send({ orders: true });
    const me = await client();
    await me.post("/api/auth/login").send({ email: "ayaan@example.com", password: "Cu12345678" });
    await me.post("/api/me/password").send({ newPassword: "Ayaan4Password!" });
    const send = async () => (await me.post("/api/my/orders").send({ items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 2 }] })).body.data.order;
    const waiting = await send();
    const answered = await send();
    await admin.c.post(`/api/orders/${answered.id}/reject`).send({ reason: "Out of season" });
    const clerk = await makeEmployee(["sales:sell"], "Clerk");
    const before = await Notification.countDocuments();

    assert.deepEqual(await rejectUnansweredOrders(new Date(Date.now() + 6.9 * DAY)), { rejected: 0 });
    assert.deepEqual(await rejectUnansweredOrders(new Date(Date.now() + 7.1 * DAY)), { rejected: 1 });
    const o = await OrderRequest.findById(waiting.id).lean();
    assert.deepEqual([o.status, o.reason, o.decidedByName], ["rejected", "Not answered within 7 days", "Automatic"]);
    assert.equal((await OrderRequest.findById(answered.id).lean()).reason, "Out of season", "answered requests are left alone");

    const sent = await Notification.find().sort({ createdAt: 1 }).skip(before).lean();
    const to = (id) => sent.filter((n) => String(n.user) === String(id)).map((n) => n.title);
    const adminId = (await User.findOne({ email: admin.email }).lean())._id;
    const clerkId = (await User.findOne({ email: clerk.email }).lean())._id;
    assert.ok(to(adminId).some((t) => /rejected automatically/.test(t)), "the admin gets a report");
    assert.ok(!to(clerkId).some((t) => /rejected automatically/.test(t)), "employees don't");
    assert.ok(sent.some((n) => n.title === `Your order ${waiting.orderNumber} was not accepted`), "the customer is told");
    assert.deepEqual(await rejectUnansweredOrders(new Date(Date.now() + 8 * DAY)), { rejected: 0 });
});

test("an invoice older than one month can only be changed by the super admin", async () => {
    const { admin, rice, customer } = await shop();
    const line = (quantity) => ({ itemIndex: 0, productId: rice.id, levelId: level(rice, "Bag"), quantity });
    const s = (await admin.c.post("/api/sales").send({ customerId: customer.id, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 4 }], amountPaid: 0 })).body.data.sale;
    assert.equal((await admin.c.put(`/api/sales/${s.id}`).send({ items: [line(5)] })).status, 200, "a new invoice can be changed");

    const made = new Date();
    made.setMonth(made.getMonth() - 1);
    made.setMinutes(made.getMinutes() - 1);
    await mongoose.connection.collection("sales").updateOne({ _id: new mongoose.Types.ObjectId(s.id) }, { $set: { createdAt: made } });
    const r = await admin.c.put(`/api/sales/${s.id}`).send({ items: [line(6)] });
    assert.deepEqual([r.status, r.body.error?.code ?? r.body.code], [403, "INVOICE_LOCKED"], JSON.stringify(r.body));

    const owner = await registerUser({ firstName: "Musab", lastName: "Owner" });
    await User.updateOne({ email: owner.email }, { role: "super_admin" });
    const ok = await owner.c.put(`/api/sales/${s.id}`).send({ items: [line(6)] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.data.sale.total, 150);
});
