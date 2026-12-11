import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDb, setup, teardown } from "../../tests/helpers.js";
import { createProduct, inDays, level, makeAdmin, makeEmployee, receive } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

/** Rice: 1 Bag = 25.00, 200 in stock. */
async function shop() {
    const admin = await makeAdmin();
    const rice = await createProduct(admin.c, { productName: "Rice 5kg", tracksExpiry: false, levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
    await receive(admin.c, rice, "Bag", 200, { unitCost: 15 });
    const customer = (await admin.c.post("/api/customers").send({ name: "Hodan Ali", phone: "+252 61 555 0101" })).body.data.customer;
    return { admin, rice, customer };
}
const sell = (c, rice, customerId, bags, paid, extra = {}) => c.post("/api/sales").send({ customerId, items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: bags }], amountPaid: paid, ...extra });
const rules = (c, id, body) => c.put(`/api/customers/${id}/rules`).send(body);
const account = async (c, id) => (await c.get(`/api/customers/${id}`)).body.data.customer;
const activity = async (c, id) => (await c.get(`/api/customers/${id}/activity?limit=50`)).body.data.items;

describe("account status", () => {
    test("new customers are active; suspended can't buy but can still pay their debt; reactivating restores buying", async () => {
        const { admin, rice, customer } = await shop();
        assert.equal(customer.accountStatus, "active");
        assert.equal((await sell(admin.c, rice, customer.id, 4, 0)).status, 201); // owes 100

        assert.equal((await rules(admin.c, customer.id, { accountStatus: "suspended" })).status, 400, "a reason is required");
        const s = await rules(admin.c, customer.id, { accountStatus: "suspended", reason: "Bounced payment" });
        assert.equal(s.status, 200, JSON.stringify(s.body));
        assert.equal(s.body.data.customer.accountStatus, "suspended");

        const blocked = await sell(admin.c, rice, customer.id, 1, 25);
        assert.equal(blocked.status, 403);
        assert.equal(blocked.body.error?.code ?? blocked.body.code, "CUSTOMER_RESTRICTED");
        const pending = await sell(admin.c, rice, customer.id, 1, 0, { complete: false });
        assert.equal(pending.status, 403, "no pending invoices either");

        assert.equal((await admin.c.post("/api/payments").send({ customerId: customer.id, amount: 40, method: "evc_plus" })).status, 201, "existing debt stays payable");
        assert.equal((await account(admin.c, customer.id)).debt, 60, "history and debt unchanged");

        await rules(admin.c, customer.id, { accountStatus: "active", reason: "Sorted out" });
        assert.equal((await sell(admin.c, rice, customer.id, 1, 25)).status, 201);
        const log = await activity(admin.c, customer.id);
        const statusChanges = log.filter((a) => a.action === "status.change");
        assert.deepEqual(statusChanges.map((a) => [a.previousValue, a.newValue]), [["suspended", "active"], ["active", "suspended"]]);
        assert.equal(statusChanges[1].reason, "Bounced payment");
        assert.ok(log.some((a) => a.action === "payment.received"));
    });

    test("pending customers can't buy unless purchases are explicitly allowed", async () => {
        const { admin, rice, customer } = await shop();
        await rules(admin.c, customer.id, { accountStatus: "pending" });
        assert.equal((await sell(admin.c, rice, customer.id, 1, 25)).status, 403);
        await rules(admin.c, customer.id, { allowPendingPurchases: true });
        assert.equal((await sell(admin.c, rice, customer.id, 1, 25)).status, 201);
    });

    test("only people with 'Manage customer status & credit' change rules", async () => {
        const { rice, customer } = await shop();
        const clerk = await makeEmployee(["customers:view", "customers:edit"], "Clerk");
        assert.equal((await rules(clerk.c, customer.id, { creditAllowed: false })).status, 403);
        void rice;
    });
});

describe("credit rules", () => {
    test("credit denied: paying in full still works; no new debt at the till, on completion, or after an edit", async () => {
        const { admin, rice, customer } = await shop();
        const p = (await sell(admin.c, rice, customer.id, 2, 0, { complete: false })).body.data.sale; // pending 50
        const done = (await sell(admin.c, rice, customer.id, 4, 60)).body.data.sale; // owes 40 — before the rule
        await rules(admin.c, customer.id, { creditAllowed: false });

        assert.equal((await sell(admin.c, rice, customer.id, 1, 25)).status, 201, "full payment is fine");
        assert.equal((await sell(admin.c, rice, customer.id, 1, 0)).status, 403);
        assert.equal((await admin.c.post(`/api/sales/${p.id}/complete`).send({ amountPaid: 0 })).status, 403);
        assert.equal((await admin.c.post(`/api/sales/${p.id}/complete`).send({ amountPaid: 50 })).status, 200);

        await admin.c.put(`/api/sales/${done.id}`).send({ items: [{ itemIndex: 0, productId: rice.id, levelId: level(rice, "Bag"), quantity: 5 }] }); // +25 waiting
        assert.equal((await admin.c.post(`/api/sales/${done.id}/complete`).send({ amountPaid: 0 })).status, 403, "applies to edit differences too");
        assert.equal((await account(admin.c, customer.id)).debt, 40, "existing debt unchanged");
    });

    test("debt limit: within the room is fine, past it is blocked unless overridden with a reason", async () => {
        const { admin, rice, customer } = await shop();
        await rules(admin.c, customer.id, { debtLimit: 150 });
        assert.equal((await sell(admin.c, rice, customer.id, 4, 0)).status, 201); // debt 100
        const over = await sell(admin.c, rice, customer.id, 3, 0); // +75 → 175
        assert.equal(over.status, 403);
        assert.match(over.body.error?.message ?? over.body.message, /50/);
        assert.equal((await sell(admin.c, rice, customer.id, 2, 0)).status, 201, "exactly the remaining 50");

        const seller = await makeEmployee(["products:view", "customers:view", "sales:sell", "sales:credit"], "Seller");
        const denied = await sell(seller.c, rice, customer.id, 1, 0, { override: { reason: "Trusted" } });
        assert.equal(denied.status, 403, "no override permission");
        const ok = await sell(admin.c, rice, customer.id, 1, 0, { override: { reason: "Owner approved for Eid" } });
        assert.equal(ok.status, 201, JSON.stringify(ok.body));
        const o = (await activity(admin.c, customer.id)).find((a) => a.action === "override");
        assert.equal(o.field, "credit.limit");
        assert.equal(o.reason, "Owner approved for Eid");

        const ov = (await admin.c.get(`/api/customers/${customer.id}/overview`)).body.data.overview;
        assert.deepEqual([ov.outstanding, ov.debtLimit, ov.availableCredit, ov.unpaidInvoices], [175, 150, 0, 3]);
    });

    test("block while overdue: no new debt, but paying in full is allowed", async () => {
        const { admin, rice, customer } = await shop();
        const s = (await sell(admin.c, rice, customer.id, 2, 10)).body.data.sale;
        const due = await admin.c.patch(`/api/sales/${s.id}/due-date`).send({ dueDate: inDays(-3), reason: "Agreed last week" });
        assert.equal(due.status, 200, JSON.stringify(due.body));
        await rules(admin.c, customer.id, { blockWhenOverdue: true });
        assert.equal((await sell(admin.c, rice, customer.id, 1, 0)).status, 403);
        assert.equal((await sell(admin.c, rice, customer.id, 1, 25)).status, 201);
        const ov = (await admin.c.get(`/api/customers/${customer.id}/overview`)).body.data.overview;
        assert.deepEqual([ov.overdue, ov.overdueInvoices, ov.partialInvoices], [40, 1, 1]);
        assert.ok((await activity(admin.c, customer.id)).some((a) => a.action === "debt.dueDate" && a.reason === "Agreed last week"));
    });
});

describe("notes", () => {
    test("internal notes are kept with who wrote them, optionally tied to an invoice", async () => {
        const { admin, rice, customer } = await shop();
        const s = (await sell(admin.c, rice, customer.id, 2, 0)).body.data.sale;
        assert.equal((await admin.c.post(`/api/customers/${customer.id}/notes`).send({ kind: "agreement", text: "Pays every Thursday" })).status, 201);
        assert.equal((await admin.c.post(`/api/customers/${customer.id}/notes`).send({ kind: "debt", text: "Will pay half on Friday", saleId: s.id })).status, 201);
        const notes = (await admin.c.get(`/api/customers/${customer.id}/notes`)).body.data.items;
        assert.deepEqual(notes.map((n) => [n.kind, n.invoiceNumber]), [["debt", s.invoiceNumber], ["agreement", null]]);
        assert.ok(notes[0].by);
        const inv = (await admin.c.get(`/api/sales/${s.id}`)).body.data;
        assert.ok(!JSON.stringify(inv).includes("Thursday"), "notes never appear on the invoice");
    });
});
