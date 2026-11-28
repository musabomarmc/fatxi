process.env.TEST_MODULES = "products,expenses,safekeeping";
process.env.PRODUCTS_CURRENCY = "USD";
process.env.PRODUCTS_CURRENCY_DECIMALS = "2";

const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { registerUser, resetDb, setup, teardown } = await import("../../tests/helpers.js");
const { User } = await import("../../models/user.model.js");
const { makeAdmin, makeEmployee } = await import("../products/test-fixtures.js");
const { SafekeepingLedger } = await import("./models.js");

before(setup);
after(teardown);
beforeEach(resetDb);

const ok = (r, status) => {
    assert.ok(status ? r.status === status : r.status < 300, `${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data;
};
const newOwner = async (c, name = "Ahmed Cali", phone = "0615000001") => ok(await c.post("/api/safekeeping/owners").send({ name, phone }), 201).owner;
const tx = (c, owner, body) => c.post(`/api/safekeeping/owners/${owner.id}/transactions`).send({ method: "cash", ...body });
const profile = async (c, owner) => ok(await c.get(`/api/safekeeping/owners/${owner.id}`)).owner;
const balances = async (c, owner) => {
    const o = await profile(c, owner);
    return [o.owed, o.used, o.held];
};
const reconciled = async (c) => assert.deepEqual(ok(await c.get("/api/safekeeping/reconcile")), { mismatches: [], unbalancedTransactions: [] }, "ledger and balances agree");
const superAdmin = async () => {
    const u = await registerUser({ firstName: "Sam", lastName: "Owner" });
    await User.updateOne({ email: u.email }, { role: "super_admin" });
    return u;
};

describe("safekeeping funds", () => {
    test("the full example: deposits, a payment to someone else, business use and repayment, a withdrawal", async () => {
        const { c } = await makeAdmin();
        const ahmed = await newOwner(c);

        ok(await tx(c, ahmed, { type: "DEPOSIT", amount: 1000 }), 201);
        ok(await tx(c, ahmed, { type: "DEPOSIT", amount: 500, depositorName: "Ahmed's brother" }), 201);
        assert.deepEqual(await balances(c, ahmed), [1500, 0, 1500]);

        const give = ok(await tx(c, ahmed, { type: "TRANSFER", amount: 300, recipient: { name: "Mohamed Nuur", phone: "0617000002" }, authorization: { method: "phone_call", note: "Ahmed called at 10:00" }, recipientReceived: true }), 201).transaction;
        assert.equal(give.status, "completed");
        assert.deepEqual([give.recipient.name, give.authorization.method, Boolean(give.recipientConfirmed)], ["Mohamed Nuur", "phone_call", true]);
        assert.deepEqual(await balances(c, ahmed), [1200, 0, 1200]);

        const use = ok(await tx(c, ahmed, { type: "BUSINESS_USE", amount: 200, reason: "Paid a supplier while the bank was closed", expectedRepaymentDate: "2026-12-31" }), 201).transaction;
        assert.equal(use.status, "completed", "an approver registering it approves it");
        assert.deepEqual(await balances(c, ahmed), [1200, 200, 1000], "Ahmed is still owed 1200; 1000 is held, 200 used by the business");

        const repay = ok(await tx(c, ahmed, { type: "BUSINESS_REPAY", amount: 200 }), 201).transaction;
        assert.deepEqual(repay.allocations.map((a) => [a.reference, a.amount]), [[use.reference, 200]]);
        assert.deepEqual(await balances(c, ahmed), [1200, 0, 1200]);

        const back = ok(await tx(c, ahmed, { type: "WITHDRAWAL", amount: 400 }), 201).transaction;
        assert.deepEqual([back.balanceBefore.owed, back.balanceAfter.owed], [1200, 800], "each entry keeps the balance before and after");
        const o = await profile(c, ahmed);
        assert.deepEqual([o.owed, o.totals.deposits, o.totals.withdrawals, o.totals.transfers, o.totals.used, o.totals.repaid], [800, 1500, 400, 300, 200, 200]);

        const s = ok(await c.get("/api/safekeeping/summary"));
        assert.deepEqual([s.liability, s.held, s.usedOutstanding, s.activeOwners, s.transfersCount], [800, 800, 0, 1, 1]);
        assert.deepEqual(s.totals, { received: 1500, returned: 400, transferred: 300, used: 200, repaid: 200, adjustments: 0 });
        assert.deepEqual(s.heldByMethod, [{ method: "cash", amount: 800 }], "where the money is");

        const list = ok(await c.get(`/api/safekeeping/transactions?ownerId=${ahmed.id}`));
        assert.equal(list.items.length, 6);
        assert.ok(list.items.every((t) => /^SK-\d{6}$/.test(t.reference)));
        await reconciled(c);

        // Safekeeping cash is in the drawer, but it's not business money.
        const day = ok(await c.get("/api/cash/daily"));
        assert.deepEqual([day.cash.safekeepingIn, day.cash.safekeepingOut], [1500, 700]);
    });

    test("can't pay out more than is held; business use must be repaid first", async () => {
        const { c } = await makeAdmin();
        const a = await newOwner(c);
        ok(await tx(c, a, { type: "DEPOSIT", amount: 1000 }), 201);
        ok(await tx(c, a, { type: "BUSINESS_USE", amount: 300, reason: "Rent" }), 201);
        const r = await tx(c, a, { type: "WITHDRAWAL", amount: 800 });
        assert.equal(r.status, 409);
        assert.match(r.body.error.message, /repayment first/);
        assert.equal((await tx(c, a, { type: "BUSINESS_REPAY", amount: 400 })).status, 409, "can't repay more than was used");
        assert.equal((await tx(c, a, { type: "WITHDRAWAL", amount: 0 })).status, 400);
        assert.deepEqual(await balances(c, a), [1000, 300, 700]);
    });

    test("transfers need the owner's instruction and the recipient's confirmation; pending money doesn't move", async () => {
        const { c } = await makeAdmin();
        const a = await newOwner(c);
        ok(await tx(c, a, { type: "DEPOSIT", amount: 500 }), 201);
        assert.equal((await tx(c, a, { type: "TRANSFER", amount: 100, recipient: { name: "Mohamed" }, recipientReceived: true })).status, 400, "no authorization recorded");
        assert.equal((await tx(c, a, { type: "TRANSFER", amount: 100, recipient: { name: "Mohamed" }, authorization: { method: "written" } })).status, 400, "not confirmed as received");
        const later = ok(await tx(c, a, { type: "TRANSFER", amount: 100, recipient: { name: "Mohamed" }, authorization: { method: "written", reference: "Letter 12" }, handedOver: false }), 201).transaction;
        assert.equal(later.status, "pending_payment");
        assert.deepEqual(await balances(c, a), [500, 0, 500], "nothing moves until handed over");
        assert.equal((await c.post(`/api/safekeeping/transactions/${later.id}/complete`).send({})).status, 400);
        const done = ok(await c.post(`/api/safekeeping/transactions/${later.id}/complete`).send({ recipientReceived: true, note: "Signed receipt" })).transaction;
        assert.equal(done.status, "completed");
        assert.deepEqual(await balances(c, a), [400, 0, 400]);
    });

    test("approvals: business use by an employee waits for someone else; large amounts need the super admin", async () => {
        const admin = await makeAdmin();
        const a = await newOwner(admin.c);
        ok(await tx(admin.c, a, { type: "DEPOSIT", amount: 5000 }), 201);

        const clerk = await makeEmployee(["safekeeping:view", "safekeeping:use", "safekeeping:deposit"], "Clerk");
        const use = ok(await tx(clerk.c, a, { type: "BUSINESS_USE", amount: 100, reason: "Fuel" }), 201).transaction;
        assert.equal(use.status, "pending_authorization");
        assert.deepEqual(await balances(admin.c, a), [5000, 0, 5000], "not used until approved");
        assert.equal((await clerk.c.post(`/api/safekeeping/transactions/${use.id}/approve`).send({})).status, 403);
        const approved = ok(await admin.c.post(`/api/safekeeping/transactions/${use.id}/approve`).send({ note: "OK" })).transaction;
        assert.equal(approved.status, "completed");
        assert.equal(approved.approvals.length, 1);
        assert.deepEqual(await balances(admin.c, a), [5000, 100, 4900]);

        // 1,000.00 and above → only the super admin may approve.
        const big = ok(await tx(admin.c, a, { type: "WITHDRAWAL", amount: 2000 }), 201).transaction;
        assert.deepEqual([big.status, big.requiredApproval], ["pending_authorization", "super_admin"]);
        assert.equal((await admin.c.post(`/api/safekeeping/transactions/${big.id}/approve`).send({})).status, 403);
        const boss = await superAdmin();
        assert.equal(ok(await boss.c.post(`/api/safekeeping/transactions/${big.id}/approve`).send({})).transaction.status, "pending_payment");
        assert.equal(ok(await admin.c.post(`/api/safekeeping/transactions/${big.id}/complete`).send({})).transaction.status, "completed");
        assert.deepEqual(await balances(admin.c, a), [3000, 100, 2900]);

        // Reject and cancel close pending ones without moving money.
        const no = ok(await tx(clerk.c, a, { type: "BUSINESS_USE", amount: 50, reason: "Snacks" }), 201).transaction;
        assert.equal(ok(await admin.c.post(`/api/safekeeping/transactions/${no.id}/reject`).send({ reason: "Not a business need" })).transaction.status, "rejected");
        assert.equal((await admin.c.post(`/api/safekeeping/transactions/${no.id}/approve`).send({})).status, 409);
        await reconciled(admin.c);
    });

    test("reversals keep the original and correct the balance; impossible reversals are refused", async () => {
        const { c } = await makeAdmin();
        const a = await newOwner(c);
        const dep = ok(await tx(c, a, { type: "DEPOSIT", amount: 300 }), 201).transaction;
        const wrong = ok(await tx(c, a, { type: "DEPOSIT", amount: 50 }), 201).transaction;
        const r = ok(await c.post(`/api/safekeeping/transactions/${wrong.id}/reverse`).send({ reason: "Typed twice" }));
        assert.deepEqual([r.original.status, r.reversal.type, r.reversal.reversalOf], ["reversed", "REVERSAL", wrong.id]);
        assert.deepEqual(await balances(c, a), [300, 0, 300]);
        assert.equal((await c.post(`/api/safekeeping/transactions/${wrong.id}/reverse`).send({ reason: "Again" })).status, 409);
        assert.equal((await c.post(`/api/safekeeping/transactions/${r.reversal.id}/reverse`).send({ reason: "Undo undo" })).status, 409);

        // A business use partly repaid can't be reversed; reversing the repayment reopens the use.
        const use = ok(await tx(c, a, { type: "BUSINESS_USE", amount: 100, reason: "Stock" }), 201).transaction;
        const rep = ok(await tx(c, a, { type: "BUSINESS_REPAY", amount: 40 }), 201).transaction;
        assert.equal((await c.post(`/api/safekeeping/transactions/${use.id}/reverse`).send({ reason: "Mistake" })).status, 409);
        ok(await c.post(`/api/safekeeping/transactions/${rep.id}/reverse`).send({ reason: "Wrong owner" }));
        assert.equal(ok(await c.get(`/api/safekeeping/transactions/${use.id}`)).transaction.outstanding, 100);
        ok(await c.post(`/api/safekeeping/transactions/${use.id}/reverse`).send({ reason: "Not used after all" }));
        assert.deepEqual(await balances(c, a), [300, 0, 300]);

        // A deposit whose money already went out can't be reversed into a negative balance.
        ok(await tx(c, a, { type: "WITHDRAWAL", amount: 250 }), 201);
        assert.equal((await c.post(`/api/safekeeping/transactions/${dep.id}/reverse`).send({ reason: "Late correction" })).status, 409);
        await reconciled(c);
        const totals = ok(await c.get(`/api/safekeeping/transactions?ownerId=${a.id}`)).totals;
        assert.equal(totals.DEPOSIT.amount, 300, "reversed entries don't count in totals");
    });

    test("no double spending, no duplicate submissions, ledger is append-only, history keeps old names", async () => {
        const { c } = await makeAdmin();
        const a = await newOwner(c);
        ok(await tx(c, a, { type: "DEPOSIT", amount: 1000 }), 201);
        const both = await Promise.all([tx(c, a, { type: "WITHDRAWAL", amount: 600 }), tx(c, a, { type: "WITHDRAWAL", amount: 600 })]);
        assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], "only one of two simultaneous withdrawals fits");
        assert.deepEqual(await balances(c, a), [400, 0, 400]);

        const key = "same-click-123456";
        const first = await tx(c, a, { type: "DEPOSIT", amount: 10, idempotencyKey: key });
        const again = await tx(c, a, { type: "DEPOSIT", amount: 10, idempotencyKey: key });
        assert.equal(again.body.data.replayed, true);
        assert.equal(again.body.data.transaction.id, first.body.data.transaction.id);
        assert.deepEqual(await balances(c, a), [410, 0, 410]);

        await assert.rejects(() => SafekeepingLedger.updateOne({}, { $set: { debit: 1 } }), /append-only/);
        await assert.rejects(() => SafekeepingLedger.deleteMany({}), /append-only/);

        ok(await c.patch(`/api/safekeeping/owners/${a.id}`).send({ name: "Ahmed Cali Yusuf", phone: "0615000009" }));
        const list = ok(await c.get(`/api/safekeeping/transactions?ownerId=${a.id}`)).items;
        assert.ok(list.every((t) => t.owner.name === "Ahmed Cali"), "past entries keep the name they had");
        const events = ok(await c.get(`/api/safekeeping/owners/${a.id}/events`)).items;
        const change = events.find((e) => e.kind === "owner.updated");
        assert.deepEqual(change.details.name, { from: "Ahmed Cali", to: "Ahmed Cali Yusuf" });
        await reconciled(c);
    });

    test("permissions are checked on the server", async () => {
        const admin = await makeAdmin();
        const a = await newOwner(admin.c);
        ok(await tx(admin.c, a, { type: "DEPOSIT", amount: 100 }), 201);
        const viewer = await makeEmployee(["safekeeping:view"]);
        assert.equal((await tx(viewer.c, a, { type: "DEPOSIT", amount: 10 })).status, 403);
        assert.equal((await tx(viewer.c, a, { type: "WITHDRAWAL", amount: 10 })).status, 403);
        assert.equal((await viewer.c.post("/api/safekeeping/owners").send({ name: "Someone" })).status, 403);
        assert.equal((await viewer.c.get("/api/safekeeping/transactions?export=true")).status, 403);
        const outsider = await makeEmployee(["products:view"], "Out");
        assert.equal((await outsider.c.get("/api/safekeeping/summary")).status, 403);
        const dep = ok(await admin.c.get(`/api/safekeeping/transactions?ownerId=${a.id}`)).items[0];
        assert.equal((await viewer.c.post(`/api/safekeeping/transactions/${dep.id}/reverse`).send({ reason: "Nope" })).status, 403);
    });
});
