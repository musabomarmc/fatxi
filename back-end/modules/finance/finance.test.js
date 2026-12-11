process.env.TEST_MODULES = "products,sales,expenses,reports,partnerships,finance";
process.env.PRODUCTS_CURRENCY = "USD";
process.env.PRODUCTS_CURRENCY_DECIMALS = "2";

const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { resetDb, setup, teardown } = await import("../../tests/helpers.js");
const { createProduct, inDays, level, makeAdmin, makeEmployee, receive } = await import("../products/test-fixtures.js");

before(setup);
after(teardown);
beforeEach(resetDb);

const ok = (r, status) => {
    assert.ok(status ? r.status === status : r.status < 300, `${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data;
};
const record = (c, body) => c.post("/api/finance/transactions").send({ description: "Test entry", ...body });
const balanceOf = (d, account) => d.accounts.find((a) => a.account === account)?.closing ?? 0;

/** A sale of 4 bags at 25 (cost 15), paid 100 by EVC Plus, and a 12 rent expense paid from the bank. */
async function trade(c) {
    const rice = await createProduct(c, { productName: "Rice 5kg", levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
    await receive(c, rice, "Bag", 50, { unitCost: 15, expiresAt: inDays(300) });
    ok(await c.post("/api/sales").send({ items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 4 }], amountPaid: 100, method: "evc_plus" }), 201);
    const cat = ok(await c.get("/api/expenses/categories")).items.find((x) => x.name === "Rent").id;
    return ok(await c.post("/api/expenses").send({ categoryId: cat, amount: 12, method: "bank_transfer" }), 201).expense;
}

describe("finance: every dollar traced", () => {
    test("balances come from the records; transfers, capital and loans never touch profit", async () => {
        const { c } = await makeAdmin();
        const expense = await trade(c);

        // Opening balance, once per account.
        ok(await record(c, { category: "opening_balance", amount: 500, account: "bank_transfer", reason: "Bank statement on the first day" }), 201);
        const again = await record(c, { category: "opening_balance", amount: 50, account: "bank_transfer" });
        assert.equal(again.status, 409);

        // Transfer EVC Plus → Bank: both accounts change, nothing is received or paid.
        const tr = ok(await record(c, { category: "transfer", amount: 40, account: "evc_plus", toAccount: "bank_transfer", reference: "TRF-1" }), 201).transaction;
        assert.equal((await record(c, { category: "transfer", amount: 40, account: "evc_plus", toAccount: "evc_plus" })).status, 400);

        // A loan (liability), interest received (other income), bank charges (other expense), owner capital (equity).
        ok(await record(c, { category: "loan_received", amount: 1000, account: "bank_transfer", party: { name: "Salaam Bank" }, reference: "LN-7" }), 201);
        assert.equal((await record(c, { category: "loan_received", amount: 1000, account: "bank_transfer", party: { name: "Salaam Bank" }, reference: "LN-7" })).status, 409, "same reference, account and amount: a duplicate");
        ok(await record(c, { category: "loan_repayment", amount: 300, account: "bank_transfer", party: { name: "salaam bank" } }), 201);
        ok(await record(c, { category: "interest_received", amount: 5, account: "bank_transfer" }), 201);
        ok(await record(c, { category: "bank_charges", amount: 2, account: "bank_transfer" }), 201);
        const capital = ok(await record(c, { category: "owner_capital", amount: 200, account: "evc_plus" }), 201).transaction;
        assert.equal(capital.capitalLinked, true, "the owner's money in Partners changed too");
        const owner = ok(await c.get("/api/partnerships/partners")).items.find((p) => p.isOwner);
        assert.equal(owner.investment, 200);

        const d = ok(await c.get("/api/finance/dashboard"));
        // EVC Plus: +100 sale − 40 transfer + 200 capital = 260. Bank: 500 opening + 40 − 12 rent + 1000 − 300 + 5 − 2 = 1231.
        assert.equal(balanceOf(d, "evc_plus"), 260);
        assert.equal(balanceOf(d, "bank_transfer"), 1231);
        assert.equal(d.money.closingBalance, 1491);
        // Received: 100 + 1000 + 5 + 200 (the opening balance and the transfer are not money received).
        assert.equal(d.money.received, 1305);
        assert.equal(d.money.paid, 12 + 300 + 2);
        // Profit: revenue 100 − cost 60 − expenses 12 + interest 5 − bank charges 2 = 31. The loan and capital are not income.
        assert.equal(d.profit.revenue, 100);
        assert.equal(d.profit.costOfGoods, 60);
        assert.equal(d.profit.netProfit, 31);

        // The ledger of one account: running balance line by line, opening → closing.
        const bank = ok(await c.get("/api/finance/ledger?account=bank_transfer&limit=100"));
        assert.equal(bank.closingBalance, 1231);
        assert.equal(bank.items.at(-1).balance, 1231);
        let running = bank.openingBalance;
        for (const l of bank.items) {
            running = Math.round((running + l.moneyIn - l.moneyOut) * 100) / 100;
            assert.equal(l.balance, running, `line ${l.number}`);
        }
        // Filters hide lines but never change the balance a line shows; search by number.
        const found = ok(await c.get(`/api/finance/ledger?search=${tr.number}`));
        assert.equal(found.items.length, 2, "a transfer is two linked lines with one number");

        // Drill down: one transaction with the balance before and after.
        const detail = ok(await c.get(`/api/finance/movements/expenses/${expense.id}`));
        assert.equal(detail.lines[0].moneyOut, 12);
        assert.equal(detail.lines[0].balanceAfter, detail.lines[0].balanceBefore - 12);

        // Loan statement: what is still owed to the lender (names match regardless of case).
        const loans = ok(await c.get("/api/finance/statements/other/loans"));
        assert.equal(loans.parties.length, 1);
        assert.equal(loans.parties[0].balance, 700);

        // Void: the transaction stays, an opposite line is added; the owner's money goes back.
        ok(await c.post(`/api/finance/transactions/${capital.id}/void`).send({ reason: "Entered twice" }));
        assert.equal((await c.post(`/api/finance/transactions/${capital.id}/void`).send({ reason: "Again" })).status, 409);
        const d2 = ok(await c.get("/api/finance/dashboard"));
        assert.equal(balanceOf(d2, "evc_plus"), 60);
        assert.equal(d2.money.received, 1105, "the void is a negative line in Money In");
        assert.equal(ok(await c.get("/api/partnerships/partners")).items.find((p) => p.isOwner).investment, 0);
        const history = ok(await c.get(`/api/finance/movements/finance/${capital.id}`));
        assert.equal(history.lines.length, 2);
        assert.deepEqual(history.history.map((h) => h.kind), ["recorded", "voided"]);

        // Money In by type adds up to the total.
        const mi = ok(await c.get("/api/finance/money/in?limit=100"));
        assert.equal(Math.round(mi.byType.reduce((s, x) => s + x.amount, 0) * 100) / 100, mi.amountTotal);

        // Period report agrees with the dashboard.
        const rep = ok(await c.get("/api/finance/report"));
        assert.equal(rep.closingBalance, d2.money.closingBalance);
        assert.equal(rep.netMovement, Math.round((rep.received - rep.paid) * 100) / 100);
    });

    test("voiding capital: two voids at once undo the partner's money once; a refused undo keeps it posted", async () => {
        const { c } = await makeAdmin();
        const owner = async () => ok(await c.get("/api/partnerships/partners")).items.find((p) => p.isOwner);
        const a = ok(await record(c, { category: "owner_capital", amount: 300, account: "evc_plus" }), 201).transaction;
        const both = await Promise.all([1, 2].map(() => c.post(`/api/finance/transactions/${a.id}/void`).send({ reason: "Entered twice" })));
        assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
        assert.equal((await owner()).investment, 0, "undone once, not twice");

        // Capital in, then withdrawn: voiding the capital would leave the owner below zero, so it's refused and stays posted.
        const b = ok(await record(c, { category: "owner_capital", amount: 100, account: "evc_plus" }), 201).transaction;
        ok(await record(c, { category: "owner_withdrawal", amount: 100, account: "evc_plus" }), 201);
        assert.equal((await c.post(`/api/finance/transactions/${b.id}/void`).send({ reason: "Mistake" })).status, 400);
        assert.equal(ok(await c.get(`/api/finance/transactions/${b.id}`)).transaction.status, "posted");
        assert.equal((await owner()).investment, 0);
    });

    test("permissions: viewing, recording and voiding are separate", async () => {
        const { c } = await makeAdmin();
        const viewer = await makeEmployee(["reports:finance"]);
        ok(await viewer.c.get("/api/finance/dashboard"));
        assert.equal((await record(viewer.c, { category: "other_receipt", amount: 5, account: "evc_plus" })).status, 403);
        const clerk = await makeEmployee(["reports:finance", "finance:record"], "Clerk");
        const t = ok(await record(clerk.c, { category: "other_receipt", amount: 5, account: "evc_plus" }), 201).transaction;
        assert.equal((await clerk.c.post(`/api/finance/transactions/${t.id}/void`).send({ reason: "Wrong" })).status, 403);
        ok(await c.post(`/api/finance/transactions/${t.id}/void`).send({ reason: "Wrong" }));
        const nobody = await makeEmployee([], "Nobody");
        assert.equal((await nobody.c.get("/api/finance/ledger")).status, 403);
    });
});
