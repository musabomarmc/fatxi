// Email verification, account roles (super_admin > admin > employee > customer), invitations and status.
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { PASSWORD, client, cookiesOf, lastEmail, linkParams, registerUser, resetDb, setup, teardown } from "./helpers.js";
import { User } from "../models/user.model.js";
import { testOutbox } from "../config/mailer.js";

before(setup);
after(teardown);
beforeEach(async () => {
    await resetDb();
    testOutbox.length = 0;
});

const asRole = async (role, overrides = {}) => {
    const a = await registerUser(overrides);
    await User.updateOne({ email: a.email }, { role });
    return a;
};

const signUp = async (email, extra = {}) => {
    const c = await client();
    const res = await c.post("/api/auth/register").send({ firstName: "Cara", lastName: "Customer", email, password: PASSWORD, acceptTerms: true, ...extra });
    return { c, res };
};

describe("public registration", () => {
    test("always creates an unverified customer and never signs in", async () => {
        const { res } = await signUp("cara@example.com", { role: "super_admin", permissions: ["users:manage"], emailVerified: true });
        assert.equal(res.status, 202);
        assert.equal(res.body.data.verificationRequired, true);
        assert.equal(cookiesOf(res).access_token, undefined, "no session before verification");
        const u = await User.findOne({ email: "cara@example.com" }).select("+emailVerification").lean();
        assert.deepEqual([u.role, u.emailVerified, u.permissions.length], ["customer", false, 0]);
        assert.ok(u.emailVerification.hash, "only a hash is stored");
        const mail = await lastEmail("cara@example.com", /verify/i);
        assert.ok(mail, "verification email sent");
        assert.notEqual(u.emailVerification.hash, linkParams(mail).token);
        assert.equal(mail.text.includes(PASSWORD), false, "passwords never appear in emails");
    });

    test("an existing email gets the same response and a notice instead of a second account", async () => {
        const { email } = await registerUser();
        const { res } = await signUp(email);
        assert.equal(res.status, 202);
        assert.equal(await User.countDocuments({ email }), 1);
        assert.match((await lastEmail(email)).subject, /tried to sign up/);
    });

    test("customers have no back-office access and can't be granted permissions", async () => {
        const cust = await registerUser();
        await User.updateOne({ email: cust.email }, { permissions: ["users:manage", "users:view"] });
        assert.equal((await cust.c.get("/api/admin/users")).status, 403);
        assert.deepEqual((await cust.c.get("/api/auth/me")).body.data.user.permissions, []);
        assert.equal((await cust.c.post("/api/admin/users").send({ firstName: "X", lastName: "Y", email: "x@example.com", role: "employee" })).status, 403);
        await cust.c.patch("/api/me").send({ role: "admin" });
        assert.equal((await User.findOne({ email: cust.email })).role, "customer", "role can't be changed through profile updates");
    });
});

describe("email verification", () => {
    test("unverified accounts can't sign in, and no email is sent automatically", async () => {
        await signUp("v1@example.com");
        const before = testOutbox.length;
        const c = await client();
        const res = await c.post("/api/auth/login").send({ email: "v1@example.com", password: PASSWORD });
        assert.equal(res.status, 403);
        assert.equal(res.body.error.code, "EMAIL_NOT_VERIFIED");
        assert.equal(cookiesOf(res).access_token, undefined);
        assert.equal(testOutbox.length, before, "sign-in attempts never send email");
        const wrong = await c.post("/api/auth/login").send({ email: "v1@example.com", password: "Wrong1234!" });
        assert.equal(wrong.status, 401, "wrong password still gives the generic error");
    });

    test("the link verifies once; then sign-in works and the time is recorded", async () => {
        const { c } = await signUp("v2@example.com");
        const params = linkParams(await lastEmail("v2@example.com", /verify/i));
        assert.equal(params.path, "/verify-email");
        const ok = await c.post("/api/auth/verify-email").send(params);
        assert.equal(ok.status, 200);
        const u = await User.findOne({ email: "v2@example.com" }).select("+emailVerification").lean();
        assert.equal(u.emailVerified, true);
        assert.ok(u.emailVerifiedAt instanceof Date);
        assert.equal(u.emailVerification, undefined, "token deleted after use");
        assert.equal((await c.post("/api/auth/verify-email").send(params)).status, 400, "reused tokens are rejected");
        assert.equal((await c.post("/api/auth/login").send({ email: "v2@example.com", password: PASSWORD })).status, 200);
    });

    test("invalid, expired and other-account tokens are rejected", async () => {
        const { c } = await signUp("v3@example.com");
        await signUp("v4@example.com");
        const p3 = linkParams(await lastEmail("v3@example.com", /verify/i));
        const p4 = linkParams(await lastEmail("v4@example.com", /verify/i));
        assert.equal((await c.post("/api/auth/verify-email").send({ ...p3, token: "x".repeat(43) })).status, 400);
        assert.equal((await c.post("/api/auth/verify-email").send({ userId: p3.userId, token: p4.token })).status, 400, "a token only works for its own account");
        await User.updateOne({ email: "v3@example.com" }, { "emailVerification.expiresAt": new Date(Date.now() - 1000) });
        const expired = await c.post("/api/auth/verify-email").send(p3);
        assert.equal(expired.status, 400);
        assert.equal(expired.body.error.code, "INVALID_LINK");
        assert.equal((await User.findOne({ email: "v3@example.com" })).emailVerified, false);
    });

    test("too many wrong tokens kill the link", async () => {
        const { c } = await signUp("v5@example.com");
        const p = linkParams(await lastEmail("v5@example.com", /verify/i));
        for (let i = 0; i < 5; i++) await c.post("/api/auth/verify-email").send({ ...p, token: `wrong-token-${i}-xxxxxxxxxxxxxxxxxxx` });
        assert.equal((await c.post("/api/auth/verify-email").send(p)).status, 400, "the real token no longer works");
    });

    test("resend gives one answer for everyone, replaces the old link and is throttled", async () => {
        const { c } = await signUp("v6@example.com");
        const first = linkParams(await lastEmail("v6@example.com", /verify/i));
        const unknown = await c.post("/api/auth/verify-email/resend").send({ email: "nobody@example.com" });
        await User.updateOne({ email: "v6@example.com" }, { "emailVerification.expiresAt": new Date(Date.now() + 24 * 3600_000 - 120_000) }); // issued 2 min ago
        const known = await c.post("/api/auth/verify-email/resend").send({ email: "v6@example.com" });
        assert.equal(unknown.status, 200);
        assert.equal(known.body.data.message, unknown.body.data.message, "no email enumeration");
        const second = linkParams(await lastEmail("v6@example.com", /new verification link/i));
        assert.notEqual(second.token, first.token);
        assert.equal((await c.post("/api/auth/verify-email").send(first)).status, 400, "the earlier link stopped working");
        const count = testOutbox.length;
        await c.post("/api/auth/verify-email/resend").send({ email: "v6@example.com" });
        assert.equal(testOutbox.length, count, "a second resend within a minute sends nothing");
        assert.equal((await c.post("/api/auth/verify-email").send(second)).status, 200);
    });

    test("resend and verification endpoints are rate-limited", async () => {
        process.env.TEST_RATE_LIMIT = "1";
        try {
            const c = await client();
            const statuses = [];
            for (let i = 0; i < 7; i++) statuses.push((await c.post("/api/auth/verify-email/resend").send({ email: "flood@example.com" })).status);
            assert.ok(statuses.includes(429), `got ${statuses}`);
        } finally {
            process.env.TEST_RATE_LIMIT = "";
        }
    });

    test("verification can't be bypassed: a session stops working if the account is unverified", async () => {
        const u = await registerUser();
        assert.equal((await u.c.get("/api/auth/me")).status, 200);
        await User.updateOne({ email: u.email }, { emailVerified: false });
        assert.equal((await u.c.get("/api/auth/me")).status, 401);
        assert.equal((await u.c.post("/api/auth/refresh")).status, 401, "refresh doesn't revive it either");
    });
});

describe("staff invitations", () => {
    test("a new employee starts with the employee password and must choose their own first", async () => {
        const admin = await asRole("admin");
        const res = await admin.c.post("/api/admin/users").send({ firstName: "Emma", lastName: "Staff", email: "emma@example.com", role: "employee" });
        assert.equal(res.status, 201, JSON.stringify(res.body));
        assert.equal(res.body.data.user.role, "employee");
        assert.equal(res.body.data.user.invitationPending, false);
        const c = await client();
        const login = await c.post("/api/auth/login").send({ email: "emma@example.com", password: "Em12345678" });
        assert.equal(login.status, 200, JSON.stringify(login.body));
        assert.equal(login.body.data.user.mustChangePassword, true);
        const blocked = await c.get("/api/me/sessions");
        assert.equal(blocked.status, 403);
        assert.equal(blocked.body.error.code, "PASSWORD_CHANGE_REQUIRED");
        assert.equal((await c.get("/api/auth/me")).status, 200, "their own profile still loads");
        assert.equal((await c.post("/api/me/password").send({ newPassword: "Em12345678" })).status, 400, "the starting password can't be kept");
        const changed = await c.post("/api/me/password").send({ newPassword: "Emm4Password!" });
        assert.equal(changed.status, 200, JSON.stringify(changed.body));
        assert.equal(changed.body.data.user.mustChangePassword, false);
        assert.equal((await c.get("/api/me/sessions")).status, 200, "unblocked");
        const c2 = await client();
        assert.equal((await c2.post("/api/auth/login").send({ email: "emma@example.com", password: "Em12345678" })).status, 401, "starting password no longer works");
        assert.equal((await c2.post("/api/auth/login").send({ email: "emma@example.com", password: "Emm4Password!" })).status, 200);
    });
    test("the super admin can invite admins and employees; nobody can invite a super admin", async () => {
        const sup = await asRole("super_admin");
        assert.equal((await sup.c.post("/api/admin/users").send({ firstName: "Ali", lastName: "Admin", email: "ali@example.com", role: "admin" })).status, 201);
        assert.equal((await sup.c.post("/api/admin/users").send({ firstName: "Eli", lastName: "Emp", email: "eli@example.com", role: "employee" })).status, 201);
        assert.equal((await sup.c.post("/api/admin/users").send({ firstName: "Sam", lastName: "Sup", email: "sam@example.com", role: "super_admin" })).status, 403);
        assert.match((await lastEmail("ali@example.com")).subject, /administrator/);
        const pending = await User.findOne({ email: "ali@example.com" }).lean();
        assert.deepEqual([pending.role, pending.emailVerified], ["admin", false]);
    });

    test("admins can't create admins; employees and customers can't create anyone", async () => {
        const admin = await asRole("admin");
        const emp = await asRole("employee");
        const cust = await registerUser();
        const body = (role, n) => ({ firstName: "N", lastName: "N", email: `n${n}@example.com`, role });
        assert.equal((await admin.c.post("/api/admin/users").send(body("admin", 1))).status, 403);
        assert.equal((await emp.c.post("/api/admin/users").send(body("employee", 2))).status, 403);
        assert.equal((await cust.c.post("/api/admin/users").send(body("employee", 3))).status, 403);
        assert.equal(await User.countDocuments({ email: /^n\d@/ }), 0);
    });

    test("a pending administrator invitation can be resent; the old link stops working", async () => {
        const sup = await asRole("super_admin");
        const { body } = await sup.c.post("/api/admin/users").send({ firstName: "Rae", lastName: "R", email: "rae@example.com", role: "admin" });
        const first = linkParams(await lastEmail("rae@example.com", /invited/i));
        assert.equal((await sup.c.post(`/api/admin/users/${body.data.user.id}/resend-verification`)).status, 200);
        const second = linkParams(await lastEmail("rae@example.com", /invited/i));
        const c = await client();
        assert.equal((await c.post("/api/auth/invitation/check").send(first)).status, 400);
        assert.equal((await c.post("/api/auth/invitation/check").send(second)).status, 200);
    });
});

describe("role hierarchy", () => {
    test("nobody can be promoted to super admin, and admins can't create admins", async () => {
        const sup = await asRole("super_admin");
        const admin = await asRole("admin");
        const emp = await asRole("employee");
        assert.equal((await sup.c.patch(`/api/admin/users/${admin.user.id}`).send({ role: "super_admin" })).status, 403);
        assert.equal((await admin.c.patch(`/api/admin/users/${emp.user.id}`).send({ role: "admin" })).status, 403);
        assert.equal((await admin.c.patch(`/api/admin/users/${admin.user.id}`).send({ role: "super_admin" })).status, 403);
        assert.equal((await emp.c.patch(`/api/admin/users/${emp.user.id}`).send({ role: "admin" })).status, 403);
        assert.deepEqual((await User.find({}).sort({ createdAt: 1 }).lean()).map((u) => u.role), ["super_admin", "admin", "employee"]);
    });

    test("super admin accounts can't be changed or suspended through the API", async () => {
        const sup = await asRole("super_admin");
        const other = await asRole("super_admin");
        const admin = await asRole("admin");
        assert.equal((await admin.c.patch(`/api/admin/users/${sup.user.id}`).send({ status: "suspended" })).status, 403);
        assert.equal((await other.c.patch(`/api/admin/users/${sup.user.id}`).send({ role: "admin" })).status, 403);
        assert.equal((await User.findOne({ email: sup.email })).role, "super_admin");
    });

    test("the super admin manages admins, employees and customers", async () => {
        const sup = await asRole("super_admin");
        const admin = await asRole("admin");
        const cust = await registerUser();
        const me = (await sup.c.get("/api/auth/me")).body.data.user;
        for (const p of ["users:manage-admins", "users:manage", "users:invite", "audit:view"]) assert.ok(me.permissions.includes(p), p);
        assert.equal((await sup.c.patch(`/api/admin/users/${admin.user.id}`).send({ role: "employee" })).status, 200);
        assert.equal((await sup.c.patch(`/api/admin/users/${cust.user.id}`).send({ role: "admin" })).status, 200);
        const list = (await sup.c.get("/api/admin/users?limit=50")).body.data.items;
        assert.ok(list.find((u) => u.email === cust.email).manageable);
        assert.equal(list.find((u) => u.email === sup.email).manageable, false, "never yourself");
    });

    test("an admin can manage employees but not other admins", async () => {
        const admin = await asRole("admin");
        const other = await asRole("admin");
        const emp = await asRole("employee");
        assert.equal((await admin.c.patch(`/api/admin/users/${emp.user.id}`).send({ status: "suspended" })).status, 200);
        assert.equal((await admin.c.patch(`/api/admin/users/${other.user.id}`).send({ status: "suspended" })).status, 403);
        const roles = (await admin.c.get("/api/admin/roles")).body.data;
        assert.deepEqual(roles.assignable, ["employee", "customer"]);
        assert.deepEqual(roles.invitable, ["employee"]);
    });
});

describe("account status", () => {
    test("suspended and disabled accounts can't sign in, and their sessions end immediately", async () => {
        const admin = await asRole("admin");
        const a = await asRole("employee");
        const b = await asRole("employee");
        assert.equal((await admin.c.patch(`/api/admin/users/${a.user.id}`).send({ status: "suspended" })).status, 200);
        assert.equal((await admin.c.patch(`/api/admin/users/${b.user.id}`).send({ status: "disabled" })).status, 200);
        assert.equal((await a.c.get("/api/auth/me")).status, 401);
        assert.equal((await b.c.get("/api/auth/me")).status, 401);
        const c = await client();
        const sa = await c.post("/api/auth/login").send({ email: a.email, password: PASSWORD });
        const sb = await c.post("/api/auth/login").send({ email: b.email, password: PASSWORD });
        assert.deepEqual([sa.status, sa.body.error.code], [403, "ACCOUNT_SUSPENDED"]);
        assert.deepEqual([sb.status, sb.body.error.code], [403, "ACCOUNT_DISABLED"]);
        assert.equal((await admin.c.patch(`/api/admin/users/${a.user.id}`).send({ status: "active" })).status, 200);
        assert.equal((await c.post("/api/auth/login").send({ email: a.email, password: PASSWORD })).status, 200);
    });

    test("security events are audited", async () => {
        const admin = await asRole("admin");
        await admin.c.post("/api/admin/users").send({ firstName: "Au", lastName: "Dit", email: "audit@example.com", role: "employee" });
        await signUp("unverified@example.com");
        await (await client()).post("/api/auth/login").send({ email: "unverified@example.com", password: PASSWORD });
        const { AuditLog } = await import("../models/auditLog.model.js");
        const actions = (await AuditLog.find({}).lean()).map((a) => a.action);
        for (const a of ["admin.user.create", "auth.register", "auth.login.unverified", "account.email.verify"]) assert.ok(actions.includes(a), a);
    });
});
