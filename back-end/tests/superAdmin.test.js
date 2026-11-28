// The `npm run create-super-admin` command's logic (services/superAdmin.service.js).
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { client, registerUser, resetDb, setup, teardown } from "./helpers.js";
import { User } from "../models/user.model.js";
import { AuditLog } from "../models/auditLog.model.js";
import { SuperAdminError, createSuperAdmin, parseArgs } from "../services/superAdmin.service.js";

before(setup);
after(teardown);
beforeEach(resetDb);

const GOOD = { email: "Owner@Fatxi.Test", fullName: "  musab   omar ", password: "Fatxi2026Strong!" };

describe("create-super-admin command", () => {
    test("creates a verified super admin with a hashed password who can sign in", async () => {
        const { user } = await createSuperAdmin(GOOD);
        const stored = await User.findById(user._id).select("+password").lean();
        assert.equal(stored.email, "owner@fatxi.test");
        assert.deepEqual([stored.firstName, stored.lastName], ["musab", "omar"]);
        assert.equal(stored.role, "super_admin");
        assert.equal(stored.emailVerified, true);
        assert.ok(stored.emailVerifiedAt instanceof Date);
        assert.notEqual(stored.password, GOOD.password);
        assert.match(stored.password, /^\$2[aby]\$/, "bcrypt hash");
        assert.ok(await AuditLog.exists({ action: "admin.superadmin.create", user: user._id }));

        const c = await client();
        const login = await c.post("/api/auth/login").send({ email: "owner@fatxi.test", password: GOOD.password });
        assert.equal(login.status, 200);
        assert.equal(login.body.data.user.role, "super_admin");
        assert.ok(login.body.data.user.permissions.includes("users:manage-admins"));
    });

    test("refuses an existing email without changing the account", async () => {
        const existing = await registerUser();
        await assert.rejects(createSuperAdmin({ ...GOOD, email: existing.email }), (err) => err instanceof SuperAdminError && err.code === "EMAIL_EXISTS" && /set-role/.test(err.message));
        const u = await User.findOne({ email: existing.email }).lean();
        assert.equal(u.role, "customer", "existing account untouched");
        assert.equal(await User.countDocuments({ email: existing.email }), 1);
    });

    test("won't silently add a second super admin", async () => {
        await createSuperAdmin(GOOD);
        await assert.rejects(createSuperAdmin({ ...GOOD, email: "second@fatxi.test" }), (err) => err.code === "SUPER_ADMIN_EXISTS");
        assert.equal(await User.countDocuments({ role: "super_admin" }), 1);
        await createSuperAdmin({ ...GOOD, email: "second@fatxi.test" }, { allowAdditional: true });
        assert.equal(await User.countDocuments({ role: "super_admin" }), 2);
    });

    test("validates email, name and password strength (and never echoes the password)", async () => {
        const bad = [
            { ...GOOD, email: "not-an-email" },
            { ...GOOD, fullName: " " },
            { ...GOOD, password: "short" },
            { ...GOOD, password: "alllowercase123" },
        ];
        for (const input of bad) {
            await assert.rejects(createSuperAdmin(input), (err) => {
                assert.equal(err.code, "INVALID_INPUT");
                assert.equal(err.message.includes(input.password), false, "password not in the message");
                return true;
            });
        }
        assert.equal(await User.countDocuments({}), 0);
    });

    test("argument parsing rejects wrong usage and unknown options", () => {
        assert.deepEqual(parseArgs(["a@b.co", "Full Name", "Pw123456A"]), { email: "a@b.co", fullName: "Full Name", password: "Pw123456A", allowAdditional: false });
        assert.equal(parseArgs(["a@b.co", "Full Name"]).password, undefined, "password may be prompted for");
        assert.equal(parseArgs(["a@b.co", "Full Name", "--allow-additional"]).allowAdditional, true);
        assert.throws(() => parseArgs([]), (e) => e.code === "BAD_ARGS");
        assert.throws(() => parseArgs(["a@b.co"]), (e) => e.code === "BAD_ARGS");
        assert.throws(() => parseArgs(["a@b.co", "N", "pw", "extra"]), (e) => e.code === "BAD_ARGS");
        assert.throws(() => parseArgs(["a@b.co", "N", "--role=admin"]), (e) => e.code === "BAD_ARGS");
    });

    test("there is no web endpoint that creates a super admin", async () => {
        const c = await client();
        for (const path of ["/api/auth/create-super-admin", "/api/admin/super-admin", "/api/setup"]) {
            const status = (await c.post(path).send({ email: "x@y.co", password: "Pw123456A!" })).status;
            assert.ok([401, 404].includes(status), `${path} → ${status}`); // not found, or sign-in required first
        }
        assert.equal(await User.countDocuments({ role: "super_admin" }), 0);
    });
});
