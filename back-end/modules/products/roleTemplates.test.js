process.env.TEST_MODULES = "products,sales,purchases,expenses,reports,safekeeping";

const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { resetDb, setup, teardown } = await import("../../tests/helpers.js");
const { makeAdmin, makeEmployee } = await import("./test-fixtures.js");
const { AuditLog } = await import("../../models/auditLog.model.js");

before(setup);
after(teardown);
beforeEach(resetDb);

const ok = (r, status = 200) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    return r.body.data;
};

describe("role templates", () => {
    test("built-ins exist, custom ones can be added, edited and deleted; applying one is an audited permission change", async () => {
        const admin = await makeAdmin();
        const list = ok(await admin.c.get("/api/staff/role-templates")).items;
        assert.deepEqual(list.filter((t) => t.builtIn).map((t) => t.name).sort(), ["Accountant", "Inventory manager", "Manager", "Salesperson"]);
        const sales = list.find((t) => t.builtIn === "sales");
        assert.ok(sales.permissions.includes("sales:sell"));
        assert.ok(!sales.permissions.includes("reports:profit"), "a salesperson doesn't see profit");

        // Built-ins can't be deleted; bad permissions are refused.
        assert.equal((await admin.c.delete(`/api/staff/role-templates/${sales.id}`)).status, 409);
        assert.equal((await admin.c.post("/api/staff/role-templates").send({ name: "Hacker", permissions: ["users:manage-admins"] })).status, 400);

        const cashier = ok(await admin.c.post("/api/staff/role-templates").send({ name: "Cashier", description: "Till only", permissions: ["sales:sell", "payments:receive"] }), 201).template;
        assert.equal((await admin.c.post("/api/staff/role-templates").send({ name: "cashier", permissions: [] })).status, 409);
        const edited = ok(await admin.c.put(`/api/staff/role-templates/${cashier.id}`).send({ name: "Cashier", permissions: ["sales:sell", "payments:receive", "receipts:print"] })).template;
        assert.equal(edited.permissions.length, 3);

        // Apply: the employee gets exactly the template's permissions; the change is in the security log.
        const emp = await makeEmployee([]);
        const { items } = ok(await admin.c.get("/api/staff/employees"));
        const target = items.find((e) => e.email === emp.email);
        const res = ok(await admin.c.put(`/api/staff/employees/${target.id}/permissions`).send({ permissions: edited.permissions, template: "Cashier" }));
        assert.deepEqual(res.employee.permissions, [...edited.permissions].sort());
        const log = await AuditLog.findOne({ action: "security.permissions.change" }).lean();
        assert.equal(log.meta.template, "Cashier");

        ok(await admin.c.delete(`/api/staff/role-templates/${cashier.id}`));
        assert.ok(await AuditLog.exists({ action: "security.role-template.delete" }));
        assert.equal((await emp.c.get("/api/staff/role-templates")).status, 403, "employees can't manage templates");
    });

    test("a new employee starts with every employee permission; an explicit list (even empty) is respected", async () => {
        const admin = await makeAdmin();
        const catalog = ok(await admin.c.get("/api/staff/catalog")).groups.flatMap((g) => g.permissions.map((p) => p.id));
        const all = ok(await admin.c.post("/api/staff/employees").send({ firstName: "Full", lastName: "Access", email: "full@example.com" }), 201).employee;
        assert.deepEqual([...all.permissions].sort(), [...catalog].sort(), "every grantable permission by default");
        assert.ok(!all.permissions.includes("staff:manage") && !all.permissions.includes("products:purge"), "never admin-only or super-admin-only ones");
        assert.ok(all.permissions.includes("safekeeping:view") && all.permissions.includes("sales:sell"), "other modules' permissions are included");
        const none = ok(await admin.c.post("/api/staff/employees").send({ firstName: "No", lastName: "Access", email: "none@example.com", permissions: [] }), 201).employee;
        assert.deepEqual(none.permissions, []);
    });

    test("activity summary: today, 7 days, refused attempts, most active people, by kind", async () => {
        const admin = await makeAdmin();
        ok(await admin.c.post("/api/product-categories").send({ name: "Drinks" }), 201);
        ok(await admin.c.post("/api/product-categories").send({ name: "Food" }), 201);
        const emp = await makeEmployee(["products:view"], "Eli");
        assert.equal((await emp.c.post("/api/product-categories").send({ name: "Nope" })).status, 403, "refused — and recorded");
        const s = ok(await admin.c.get("/api/staff/activity/summary"));
        assert.ok(s.today >= 3 && s.week >= 3);
        assert.ok(s.denied >= 1);
        assert.equal(s.byActor[0].name, "Amina Admin");
        assert.ok(s.byKind.some((k) => k.kind === "category"));
        assert.equal(s.perDay.length, 14);
        assert.ok(s.lastDenied.length >= 1);
        assert.equal((await emp.c.get("/api/staff/activity/summary")).status, 403);
        const today = new Date().toISOString().slice(0, 10);
        assert.ok(ok(await admin.c.get(`/api/staff/activity?from=${today}&to=${today}`)).total >= 3);
    });
});
