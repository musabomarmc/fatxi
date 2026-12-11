import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDb, setup, teardown } from "../../tests/helpers.js";
import { PaymentAgreement } from "./models.js";
import { runAgreementReminders } from "./services/agreements.service.js";
import { createProduct, inDays, level, makeAdmin, receive } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

/** Rice: 1 Bag = 25.00. A customer who owes 1,000.00 (40 bags on credit). */
async function owes1000() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", tracksExpiry: false, levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
    await receive(admin.c, rice, "Bag", 500, { unitCost: 15 });
    const customer = (await admin.c.post("/api/customers").send({ name: "Hodan Ali", phone: "+252 61 555 0101" })).body.data.customer;
    const sale = (await admin.c.post("/api/sales").send({ customerId: customer.id, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 40 }], amountPaid: 0 })).body.data.sale;
    return { admin, rice, customer, sale };
}
const pay = (c, customerId, amount, extra = {}) => c.post("/api/payments").send({ customerId, amount, method: "evc_plus", ...extra });
const debt = async (c, id) => (await c.get(`/api/customers/${id}`)).body.data.customer.debt;
const agreements = async (c, id) => (await c.get(`/api/customers/${id}/agreements`)).body.data;

describe("paying debt in any amounts", () => {
    test("1,000 → pays 200 (next payment agreed) → 800 → pays 300 (no date) → 500 → pays 500 → 0", async () => {
        const { admin, customer } = await owes1000();
        const p1 = await pay(admin.c, customer.id, 200, { agreement: { dueDate: inDays(7), expectedAmount: 300, notes: "After the market on Thursday" } });
        assert.equal(p1.status, 201, JSON.stringify(p1.body));
        assert.deepEqual([p1.body.data.payment.balanceAfter, p1.body.data.payment.nextPaymentDate?.slice(0, 10), p1.body.data.payment.nextPaymentAmount], [800, inDays(7), 300]);
        assert.equal(await debt(admin.c, customer.id), 800, "a promise is not money");
        let a = await agreements(admin.c, customer.id);
        assert.deepEqual([a.active.dueDate, a.active.expectedAmount, a.active.notes], [inDays(7), 300, "After the market on Thursday"]);

        const p2 = await pay(admin.c, customer.id, 300); // Option B: no new date
        assert.equal(p2.body.data.payment.balanceAfter, 500);
        assert.equal(p2.body.data.payment.nextPaymentDate, null);
        a = await agreements(admin.c, customer.id);
        assert.equal(a.active, null, "the promise was kept and closed");
        assert.equal(a.history[0].status, "kept");

        const p3 = await pay(admin.c, customer.id, 500);
        assert.equal(p3.body.data.payment.balanceAfter, 0);
        assert.equal(await debt(admin.c, customer.id), 0);
        const history = (await admin.c.get(`/api/customers/${customer.id}/payments`)).body.data.items;
        assert.deepEqual(history.map((p) => [p.amount, p.balanceAfter]), [[500, 0], [300, 500], [200, 800]], "every payment kept separately with its remaining debt");
    });

    test("paying less than promised closes it as partly kept", async () => {
        const { admin, customer } = await owes1000();
        await admin.c.put(`/api/customers/${customer.id}/agreement`).send({ dueDate: inDays(3), expectedAmount: 300 });
        await pay(admin.c, customer.id, 100);
        const a = await agreements(admin.c, customer.id);
        assert.deepEqual([a.active, a.history[0].status, a.history[0].paidTowards], [null, "partly_kept", 100]);
    });

    test("an agreement can be set without paying, changed (old one kept) and removed; never in the past", async () => {
        const { admin, customer } = await owes1000();
        assert.equal((await admin.c.put(`/api/customers/${customer.id}/agreement`).send({ dueDate: inDays(-1) })).status, 400);
        assert.equal((await admin.c.put(`/api/customers/${customer.id}/agreement`).send({ dueDate: inDays(5), notes: "Promised by phone" })).status, 200);
        assert.equal((await admin.c.put(`/api/customers/${customer.id}/agreement`).send({ dueDate: inDays(10), expectedAmount: 250 })).status, 200);
        let a = await agreements(admin.c, customer.id);
        assert.deepEqual([a.active.dueDate, a.history.map((h) => h.status)], [inDays(10), ["replaced"]]);
        assert.equal((await admin.c.post(`/api/customers/${customer.id}/agreement/cancel`).send({ reason: "Will pay when salary comes" })).status, 200);
        a = await agreements(admin.c, customer.id);
        assert.deepEqual([a.active, a.history.map((h) => h.status)], [null, ["cancelled", "replaced"]]);
        assert.equal(await debt(admin.c, customer.id), 1000, "agreements never change the debt");
        const log = (await admin.c.get(`/api/customers/${customer.id}/activity`)).body.data.items.map((x) => x.action);
        assert.ok(["agreement.created", "agreement.changed", "agreement.cancelled"].every((x) => log.includes(x)));
    });
});

describe("reminders", () => {
    test("before the date, on the day, then daily while overdue — until a payment is registered", async () => {
        const { admin, customer } = await owes1000();
        await admin.c.put(`/api/customers/${customer.id}/agreement`).send({ dueDate: inDays(1), expectedAmount: 200 });
        const day = (n) => new Date(Date.now() + n * 86_400_000);

        assert.equal((await runAgreementReminders(day(0))).sent, 1, "within 2 days before");
        assert.equal((await runAgreementReminders(day(0))).sent, 0, "only once");
        assert.equal((await runAgreementReminders(day(1))).sent, 1, "on the day");
        assert.equal((await runAgreementReminders(day(2))).sent, 1, "overdue");
        assert.equal((await runAgreementReminders(day(2))).sent, 0, "once a day");
        assert.equal((await runAgreementReminders(day(3))).sent, 1, "still overdue the next day");
        assert.equal((await agreements(admin.c, customer.id)).active.state, "soon");

        await pay(admin.c, customer.id, 200);
        assert.equal((await runAgreementReminders(day(4))).sent, 0, "paid → no more reminders");
    });

    test("no reminders for debt without an agreed date", async () => {
        const { admin, customer } = await owes1000();
        await admin.c.put(`/api/customers/${customer.id}/agreement`).send({ expectedAmount: 100, notes: "Some time next month" });
        assert.equal((await runAgreementReminders(new Date(Date.now() + 60 * 86_400_000))).sent, 0);
        assert.equal((await PaymentAgreement.countDocuments({ status: "active" })), 1);
    });
});
