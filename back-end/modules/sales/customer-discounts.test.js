import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDb, setup, teardown } from "../../tests/helpers.js";
import { createProduct, inDays, level, makeAdmin, makeEmployee, receive } from "../products/test-fixtures.js";

before(setup);
after(teardown);
beforeEach(resetDb);

describe("customer discounts", () => {
    test("admin assigns a margin percentage and a cashier's sale receives the money discount automatically", async () => {
        const admin = await makeAdmin();
        const rice = await createProduct(admin.c, {
            productName: "Rice 5kg",
            levels: [{ levelName: "Bag", wholesalePrice: 25 }],
        });
        await receive(admin.c, rice, "Bag", 20, { unitCost: 15, expiresAt: inDays(300) });
        const customer = (await admin.c.post("/api/customers").send({ name: "Hodan Ali" })).body.data.customer;

        assert.equal((await admin.c.put(`/api/customers/${customer.id}/discount`).send({ percent: 25 })).status, 200);
        const updated = (await admin.c.get(`/api/customers/${customer.id}`)).body.data.customer;
        assert.equal(updated.discountPercent, 25);

        const preview = await admin.c.post("/api/sales/customer-discount").send({
            customerId: customer.id,
            items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 2 }],
        });
        assert.equal(preview.status, 200);
        assert.deepEqual(preview.body.data.items[0], {
            productId: rice.id,
            levelId: level(rice, "Bag"),
            perUnit: 2.5,
            amount: 5,
        });

        const cashier = await makeEmployee(["products:view", "customers:view", "sales:sell"], "Cashier");
        const sale = await cashier.c.post("/api/sales").send({
            customerId: customer.id,
            items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 2 }],
            amountPaid: 45,
        });
        assert.equal(sale.status, 201, JSON.stringify(sale.body));
        assert.deepEqual(
            [sale.body.data.sale.items[0].discount, sale.body.data.sale.items[0].lineTotal, sale.body.data.sale.total],
            [5, 45, 45],
        );

        const manualDiscount = await cashier.c.post("/api/sales").send({
            customerId: customer.id,
            items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 1, discount: 1 }],
            amountPaid: 24,
        });
        assert.equal(manualDiscount.status, 403, "assigned discounts don't grant manual-discount permission");

        const pending = await cashier.c.post("/api/sales").send({
            customerId: customer.id,
            items: [{ productId: rice.id, levelId: level(rice, "Bag"), quantity: 1 }],
            complete: false,
        });
        assert.equal(pending.status, 201, JSON.stringify(pending.body));
        const edited = await cashier.c.put(`/api/sales/${pending.body.data.sale.id}`).send({
            items: [
                { itemIndex: 0, productId: rice.id, levelId: level(rice, "Bag"), quantity: 1, discount: 2.5 },
                { productId: rice.id, levelId: level(rice, "Bag"), quantity: 1 },
            ],
        });
        assert.equal(edited.status, 200, JSON.stringify(edited.body));
        assert.deepEqual(edited.body.data.sale.items.map((item) => item.discount), [2.5, 2.5]);
        assert.equal((await cashier.c.put(`/api/customers/${customer.id}/discount`).send({ percent: 10 })).status, 403);
    });

    test("a product sold at or below cost receives no automatic discount", async () => {
        const admin = await makeAdmin();
        const product = await createProduct(admin.c, {
            productName: "Cost-price product",
            levels: [{ levelName: "Each", wholesalePrice: 15 }],
        });
        await receive(admin.c, product, "Each", 10, { unitCost: 15, expiresAt: inDays(300) });
        const customer = (await admin.c.post("/api/customers").send({ name: "Asha" })).body.data.customer;
        await admin.c.put(`/api/customers/${customer.id}/discount`).send({ percent: 50 });

        const sale = await admin.c.post("/api/sales").send({
            customerId: customer.id,
            items: [{ productId: product.id, levelId: level(product, "Each"), quantity: 1 }],
            amountPaid: 15,
        });
        assert.equal(sale.status, 201, JSON.stringify(sale.body));
        assert.equal(sale.body.data.sale.items[0].discount, 0);
    });

});
