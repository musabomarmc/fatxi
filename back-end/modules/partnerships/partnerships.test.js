process.env.TEST_MODULES = "products,sales,expenses,partnerships";
process.env.PRODUCTS_CURRENCY = "USD";
process.env.PRODUCTS_CURRENCY_DECIMALS = "2";

const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const mongoose = (await import("mongoose")).default;
const { client, resetDb, setup, teardown } = await import("../../tests/helpers.js");
const { createProduct, inDays, level, makeAdmin, makeEmployee, receive } = await import("../products/test-fixtures.js");
const { allocate, autoFinalizeLastMonth, previousPeriod, reserveFor } = await import("./services.js");

before(setup);
after(teardown);
beforeEach(resetDb);

const ok = (r, status) => {
    assert.ok(status ? r.status === status : r.status < 300, `${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data;
};
const LAST = previousPeriod();
const lastMonthDay = `${LAST}-15`;
const partners = async (c) => ok(await c.get("/api/partnerships/partners"));
const owner = async (c) => (await partners(c)).items.find((p) => p.isOwner);
const shares = async (c) => Object.fromEntries((await partners(c)).items.map((p) => [p.name, p.share]));
const addPartner = async (c, name, investment, extra = {}) => ok(await c.post("/api/partnerships/partners").send({ name, investment, phone: "0615000000", ...extra }), 201).partner;
const money = (c, p, direction, amount, reason = "Brought more money") => c.post(`/api/partnerships/partners/${p.id}/capital`).send({ direction, amount, reason });

/** Owner 5000, Bashir 3000, Cali 2000 → 50% / 30% / 20%. */
async function threePartners(c) {
    const o = await owner(c);
    ok(await money(c, o, "increase", 5000, "Owner's money"), 201);
    const b = await addPartner(c, "Bashir", 3000);
    const cali = await addPartner(c, "Cali", 2000);
    return { o, b, cali };
}

/** Last month: 4 bags sold at 25 (cost 15) and a 12 expense → net profit 100 − 60 − 12 = 28. */
async function lastMonthTrade(c) {
    const rice = await createProduct(c, { productName: "Rice 5kg", levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
    await receive(c, rice, "Bag", 50, { unitCost: 15, expiresAt: inDays(300) });
    const sale = ok(await c.post("/api/sales").send({ items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 4 }], amountPaid: 100 }), 201).sale;
    await mongoose.connection.collection("sales").updateOne({ _id: new mongoose.Types.ObjectId(sale.id) }, { $set: { createdAt: new Date(`${lastMonthDay}T10:00:00`) } });
    const cat = ok(await c.get("/api/expenses/categories")).items.find((x) => x.name === "Rent").id;
    ok(await c.post("/api/expenses").send({ categoryId: cat, amount: 12, method: "evc_plus", spentAt: lastMonthDay }), 201);
}

describe("profit maths", () => {
    test("parts always add up exactly", () => {
        assert.deepEqual(allocate(790_000, [{ shareBp: 5000 }, { shareBp: 3000 }, { shareBp: 2000 }]).map((a) => a.amount), [395_000, 237_000, 158_000], "the $7,900 example");
        assert.deepEqual(allocate(100, [{ shareBp: 3333 }, { shareBp: 3333 }, { shareBp: 3334 }]).map((a) => a.amount), [33, 33, 34]);
        assert.deepEqual(allocate(10_000, [{ shareBp: 1 }, { shareBp: 1 }, { shareBp: 1 }]).map((a) => a.amount), [3334, 3333, 3333], "three equal investments still make 100%");
        assert.equal(reserveFor(800_000, { type: "percent", value: 125 }), 10_000, "$8,000 profit, 1.25% → $100");
        assert.equal(reserveFor(-5_000, { type: "percent", value: 1000 }), 0, "nothing on a loss");
    });
});

describe("partners", () => {
    test("the owner has 100% from the start; shares follow the money each partner put in", async () => {
        const { c } = await makeAdmin();
        let list = await partners(c);
        assert.equal(list.items.length, 1);
        assert.deepEqual([list.items[0].name, list.items[0].isOwner, list.items[0].share, list.items[0].investment], ["Owner", true, 100, 0]);

        assert.equal((await c.post("/api/partnerships/partners").send({ name: "Bashir", investment: 3000 })).status, 400, "phone is required");
        assert.equal((await c.post("/api/partnerships/partners").send({ name: "Bashir", investment: 3000, phone: "061", share: 50 })).body.data.partner.share, 100, "a typed share is ignored: Bashir has all the money");
        assert.deepEqual(await shares(c), { Owner: 0, Bashir: 100 });

        const o = await owner(c);
        ok(await money(c, o, "increase", 7000), 201);
        assert.deepEqual(await shares(c), { Owner: 70, Bashir: 30 });
        assert.equal((await money(c, o, "decrease", 8000, "Took money out")).status, 400, "can't go below 0");
        const down = ok(await money(c, o, "decrease", 4000, "Took money out"), 201);
        assert.deepEqual([down.partner.investment, down.entry.before, down.entry.after, down.entry.shareBefore, down.entry.shareAfter], [3000, 7000, 3000, 70, 50]);
        assert.equal((await money(c, o, "increase", 10, "")).status, 400, "a reason is required");

        const cali = await addPartner(c, "Cali", 0);
        assert.equal(cali.share, 0);
        list = await partners(c);
        assert.deepEqual([list.totalShare, list.sharesComplete, list.totalInvestment], [100, true, 6000]);

        assert.equal((await c.post(`/api/partnerships/partners/${o.id}/deactivate`).send({ reason: "Testing" })).status, 400, "the owner stays");
        const bashir = list.items.find((p) => p.name === "Bashir");
        ok(await c.post(`/api/partnerships/partners/${bashir.id}/deactivate`).send({ reason: "Left the business" }));
        assert.deepEqual(await shares(c), { Owner: 100, Cali: 0, Bashir: 0 }, "the others' shares are worked out again");

        const history = ok(await c.get(`/api/partnerships/partners/${o.id}/capital`)).items;
        assert.deepEqual(history.map((h) => [h.kind, h.amount]), [["decrease", 4000], ["increase", 7000]]);
        const edited = ok(await c.patch(`/api/partnerships/partners/${cali.id}`).send({ address: "Hodan" })).partner;
        assert.deepEqual([edited.address, edited.phone], ["Hodan", "0615000000"], "a partial edit keeps the other fields");
        assert.equal((await c.patch(`/api/partnerships/partners/${cali.id}`).send({ phone: "" })).status, 400);
    });

    test("a partner signs in and sees only their own page", async () => {
        const { c } = await makeAdmin();
        const { b } = await threePartners(c);
        await lastMonthTrade(c);
        ok(await c.post(`/api/partnerships/months/${LAST}/finalize`).send({}), 201);
        ok(await c.put(`/api/partnerships/partners/${b.id}/login`).send({ enabled: true, email: "bashir@example.com" }));

        const me = await client();
        ok(await me.post("/api/auth/login").send({ email: "bashir@example.com", password: "Cu12345678" }));
        await me.post("/api/me/password").send({ newPassword: "Bashir4Password!" });
        const page = ok(await me.get("/api/partnerships/me"));
        assert.deepEqual([page.partner.name, page.partner.share, page.totals.allocated, page.totals.outstanding, page.capital.length], ["Bashir", 30, 8.4, 8.4, 1]);
        assert.equal((await me.get("/api/partnerships/partners")).status, 403, "not the other partners");
        assert.equal((await me.get("/api/partnerships/summary")).status, 403);
        assert.equal((await me.get("/api/customers")).status, 403, "nothing of the shop");

        ok(await c.put(`/api/partnerships/partners/${b.id}/login`).send({ enabled: false }));
        assert.equal((await me.get("/api/partnerships/me")).status, 401, "signed out when turned off");
    });
});

describe("monthly profit", () => {
    test("calculation, the shop percentage for the month, finalizing once, pending → taken, reports", async () => {
        const { c } = await makeAdmin();
        const { o, b } = await threePartners(c);
        await lastMonthTrade(c);
        ok(await c.put("/api/partnerships/settings").send({ reservePercent: 10 }));

        let view = ok(await c.get(`/api/partnerships/months/${LAST}`));
        const f = view.preview.figures;
        assert.deepEqual([f.revenue, f.costOfGoods, f.expenses, f.netProfit], [100, 60, 12, 28]);
        assert.deepEqual([view.preview.reserve.value, view.preview.reserve.amount, view.preview.distributable], [10, 2.8, 25.2], "the default 10%");
        view = ok(await c.get(`/api/partnerships/months/${LAST}?reservePercent=25`));
        assert.deepEqual([view.preview.reserve.value, view.preview.reserve.amount, view.preview.distributable], [25, 7, 21], "this month 25%");
        assert.deepEqual(view.preview.allocations.map((x) => [x.partner.name, x.share, x.amount]), [["Owner", 50, 10.5], ["Bashir", 30, 6.3], ["Cali", 20, 4.2]]);

        const now = new Date();
        const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
        assert.equal((await c.post(`/api/partnerships/months/${thisMonth}/finalize`).send({})).status, 400, "the month hasn't ended");
        const d = ok(await c.post(`/api/partnerships/months/${LAST}/finalize`).send({ reservePercent: 25, note: "Checked" }), 201).distribution;
        assert.deepEqual([d.number, d.reserve.value, d.distributable], [`PD-${LAST}`, 25, 21]);
        assert.equal((await c.post(`/api/partnerships/months/${LAST}/finalize`).send({})).status, 409, "only once per month");
        assert.deepEqual(d.allocations.map((a) => a.status), ["unpaid", "unpaid", "unpaid"], "pending until an admin approves it was taken");

        // Money changes later: the finalized month keeps its shares.
        ok(await money(c, b, "increase", 5000), 201);
        const again = ok(await c.get(`/api/partnerships/months/${LAST}`));
        assert.deepEqual(again.distribution.allocations.map((x) => [x.share, x.amount]), [[50, 10.5], [30, 6.3], [20, 4.2]]);

        // The owner takes his in two parts, never more than he is owed.
        const take = (body) => c.post(`/api/partnerships/distributions/${d.id}/payments`).send({ method: "evc_plus", ...body });
        const p1 = ok(await take({ partnerId: o.id, amount: 10, reference: "EVC-1" }), 201).payment;
        assert.deepEqual([p1.number, p1.remainingAfter], ["PP-000001", 0.5]);
        assert.equal((await take({ partnerId: o.id, amount: 1 })).status, 400, "only 0.5 left");
        ok(await take({ partnerId: o.id, amount: 0.5 }), 201);
        ok(await take({ partnerId: b.id, amount: 5 }), 201);
        let one = ok(await c.get(`/api/partnerships/distributions/${d.id}`));
        assert.deepEqual(one.distribution.allocations.map((x) => [x.status, x.outstanding]), [["paid", 0], ["partial", 1.3], ["unpaid", 4.2]]);
        const ownerNow = await owner(c);
        assert.deepEqual([ownerNow.investment, ownerNow.paid, ownerNow.outstanding], [5000, 10.5, 0], "taking profit never touches the investment");

        assert.equal((await c.post(`/api/partnerships/distributions/${d.id}/void`).send({ reason: "Wrong" })).status, 409, "partners were paid from it");
        ok(await c.post(`/api/partnerships/payments/${p1.id}/void`).send({ reason: "Sent to the wrong number" }));
        one = ok(await c.get(`/api/partnerships/distributions/${d.id}`));
        assert.deepEqual([one.distribution.allocations[0].status, one.distribution.allocations[0].outstanding], ["partial", 10]);

        const s = ok(await c.get("/api/partnerships/summary"));
        assert.deepEqual([s.partners.active, s.totals.reserve, s.totals.distributable, s.totals.paid, s.totals.outstanding], [3, 7, 21, 5.5, 15.5]);
        const st = ok(await c.get(`/api/partnerships/partners/${o.id}/statement`));
        assert.deepEqual([st.rows.length, st.totals.allocated, st.totals.paid, st.payments.length], [1, 10.5, 0.5, 2]);
        const y = ok(await c.get(`/api/partnerships/reports/yearly?year=${Number(LAST.slice(0, 4))}&partnerId=${b.id}`));
        assert.deepEqual([y.totals.allocated, y.totals.paid], [6.3, 5]);
        const events = ok(await c.get("/api/partnerships/events")).items.map((e) => e.kind);
        for (const k of ["partner.created", "capital.increased", "shares.changed", "settings.changed", "distribution.finalized", "payment.recorded", "payment.voided"]) assert.ok(events.includes(k), k);
    });

    test("void a finalization nobody was paid from, then finalize again with another percentage", async () => {
        const { c } = await makeAdmin();
        await lastMonthTrade(c);
        const d = ok(await c.post(`/api/partnerships/months/${LAST}/finalize`).send({ reservePercent: 50 }), 201).distribution;
        assert.deepEqual([d.reserve.amount, d.distributable, d.allocations[0].partner.name, d.allocations[0].amount], [14, 14, "Owner", 14], "the owner alone gets it all");
        ok(await c.post(`/api/partnerships/distributions/${d.id}/void`).send({ reason: "Percentage was wrong" }));
        const d2 = ok(await c.post(`/api/partnerships/months/${LAST}/finalize`).send({ reservePercent: "12.5" }), 201).distribution;
        assert.deepEqual([d2.number, d2.reserve.amount, d2.distributable], [`PD-${LAST}-2`, 3.5, 24.5]);
        assert.equal(ok(await c.get(`/api/partnerships/months/${LAST}`)).voided.length, 1);
    });

    test("automatic finalization", async () => {
        const { c } = await makeAdmin();
        await threePartners(c);
        await lastMonthTrade(c);
        assert.deepEqual(await autoFinalizeLastMonth(), { finalized: false, reason: "off" });
        ok(await c.put("/api/partnerships/settings").send({ reservePercent: 0, autoFinalize: true }));
        assert.deepEqual(await autoFinalizeLastMonth(), { finalized: true, period: LAST });
        const d = ok(await c.get(`/api/partnerships/months/${LAST}`)).distribution;
        assert.deepEqual([d.auto, d.finalizedBy.name, d.distributable], [true, "Automatic", 28]);
        assert.deepEqual(await autoFinalizeLastMonth(), { finalized: false, reason: "done" });
    });

    test("permissions", async () => {
        const { c } = await makeAdmin();
        const o = await owner(c);
        await lastMonthTrade(c);
        const d = ok(await c.post(`/api/partnerships/months/${LAST}/finalize`).send({}), 201).distribution;
        const viewer = await makeEmployee(["partners:view"]);
        assert.equal((await viewer.c.get("/api/partnerships/summary")).status, 200);
        assert.equal((await viewer.c.post("/api/partnerships/partners").send({ name: "Xasan", phone: "0612" })).status, 403);
        assert.equal((await money(viewer.c, o, "increase", 5)).status, 403);
        assert.equal((await viewer.c.post(`/api/partnerships/distributions/${d.id}/payments`).send({ partnerId: o.id, amount: 1 })).status, 403);
        assert.equal((await viewer.c.get("/api/partnerships/me")).status, 403);
        const none = await makeEmployee([], "Nobody");
        assert.equal((await none.c.get("/api/partnerships/partners")).status, 403);
    });
});
