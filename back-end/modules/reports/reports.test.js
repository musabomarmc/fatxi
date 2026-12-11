process.env.TEST_MODULES = "products,sales,purchases,expenses,reports";
process.env.PRODUCTS_CURRENCY = "USD";
process.env.PRODUCTS_CURRENCY_DECIMALS = "2";

const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { resetDb, setup, teardown } = await import("../../tests/helpers.js");
const { createProduct, inDays, level, makeAdmin, makeEmployee, receive } = await import("../products/test-fixtures.js");

before(setup);
after(teardown);
beforeEach(resetDb);

describe("profit & business reports", () => {
    test("profit = net sales − cost of goods; net profit subtracts expenses", async () => {
        const admin = await makeAdmin();
        const rice = await createProduct(admin.c, { productName: "Rice 5kg", levels: [{ levelName: "Bag", wholesalePrice: 25 }] });
        const oil = await createProduct(admin.c, { productName: "Oil 1L", levels: [{ levelName: "Bottle", wholesalePrice: 4 }] });
        await receive(admin.c, rice, "Bag", 100, { unitCost: 15, expiresAt: inDays(300) });
        await receive(admin.c, oil, "Bottle", 50, { unitCost: 2, expiresAt: inDays(300) });
        const sell = (product, lvl, qty, paid, extra = {}) => admin.c.post("/api/sales").send({ items: [{ productId: product.id, levelId: level(product, lvl), quantity: qty }], amountPaid: paid, ...extra }).then((r) => {
            assert.equal(r.status, 201, JSON.stringify(r.body));
            return r.body.data.sale;
        });
        await sell(rice, "Bag", 4, 100); // 100 revenue, 60 cost
        await sell(oil, "Bottle", 10, 36, { discount: 4 }); // 40 − 4 = 36 revenue, 20 cost
        const back = await sell(rice, "Bag", 2, 50); // 50 revenue, 30 cost …
        const r = await admin.c.post(`/api/sales/${back.id}/returns`).send({ items: [{ itemIndex: 0, quantity: 1 }], refundMethod: "cash", reason: "Torn bag" }); // … −25 / −15
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const rent = (await admin.c.get("/api/expenses/categories")).body.data.items.find((c) => c.name === "Rent").id;
        await admin.c.post("/api/expenses").send({ categoryId: rent, amount: 30, method: "evc_plus" });

        const p = (await admin.c.get("/api/reports/profit")).body.data;
        assert.deepEqual([p.summary.revenue, p.summary.costOfGoods, p.summary.grossProfit, p.summary.expenses, p.summary.netProfit], [161, 95, 66, 30, 36]);
        assert.equal(p.summary.returns, 25);
        assert.equal(p.summary.discounts, 4);
        const riceRow = p.byProduct.find((x) => x.productName === "Rice 5kg");
        assert.deepEqual([riceRow.revenue, riceRow.cost, riceRow.grossProfit, riceRow.quantity], [125, 75, 50, 5]);
        const oilRow = p.byProduct.find((x) => x.productName === "Oil 1L");
        assert.deepEqual([oilRow.revenue, oilRow.cost], [36, 20]);
        assert.equal(p.byEmployee.length, 1);
        assert.equal(p.byEmployee[0].revenue, 161);
        assert.equal(p.byDay.length, 1);
        assert.equal(p.byChannel.wholesale.count, 3);

        const months = (await admin.c.get("/api/reports/monthly?months=3")).body.data.items;
        assert.equal(months.length, 3);
        assert.deepEqual([months[2].revenue, months[2].netProfit], [161, 36]);

        const stock = (await admin.c.get("/api/reports/stock")).body.data;
        // rice: 100 − 6 + 1 = 95 bags × 15 = 1425; oil: 40 × 2 = 80
        assert.equal(stock.summary.costValue, 1505);
        assert.equal(stock.summary.saleValue, 95 * 25 + 40 * 4);
        assert.equal(stock.slowSellers[0].productName, "Rice 5kg", "fewer units sold");
    });

    test("only people with the report permissions see them", async () => {
        await makeAdmin();
        const emp = await makeEmployee(["sales:view", "reports:finance"]);
        assert.equal((await emp.c.get("/api/reports/profit")).status, 403);
        assert.equal((await emp.c.get("/api/reports/stock")).status, 403);
        const mgr = await makeEmployee(["reports:profit"], "Manager");
        assert.equal((await mgr.c.get("/api/reports/profit")).status, 200);
        assert.equal((await mgr.c.get("/api/reports/stock")).status, 403);
    });

    test("admins and employees with profit-report permission can see product losses", async () => {
        const admin = await makeAdmin();
        const product = await createProduct(admin.c, { productName: "Loss product", levels: [{ levelName: "Each", wholesalePrice: 10 }] });
        await receive(admin.c, product, "Each", 10, { unitCost: 15, expiresAt: inDays(300) });
        const sale = await admin.c.post("/api/sales").send({
            items: [{ productId: product.id, levelId: level(product, "Each"), quantity: 2 }],
            amountPaid: 20,
        });
        assert.equal(sale.status, 201, JSON.stringify(sale.body));

        const manager = await makeEmployee(["reports:profit"], "Manager");
        const report = await manager.c.get("/api/reports/profit");
        assert.equal(report.status, 200);
        assert.equal(report.body.data.byProduct[0].grossProfit, -10);
    });
});
