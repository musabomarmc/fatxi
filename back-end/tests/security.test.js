// Security hardening: lockout, enumeration, new-device confirmation, super-admin 2FA, step-up
// re-authentication, idle sessions, append-only audit log, admin security dashboard and session control.
process.env.TEST_SECURITY = "1"; // turn on the protections that are opt-in under test

const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { client, lastEmail, PASSWORD, registerUser, resetDb, setup, teardown } = await import("./helpers.js");
const { User } = await import("../models/user.model.js");
const { Session } = await import("../models/session.model.js");
const { AuditLog } = await import("../models/auditLog.model.js");

before(setup);
after(teardown);
beforeEach(resetDb);

const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0";
const login = (c, email, password = PASSWORD) => c.post("/api/auth/login").send({ email, password });
const codeFrom = (mail) => mail.text.match(/\b(\d{6})\b/)[1];
const makeRole = (email, role, extra = {}) => User.updateOne({ email }, { role, ...extra });

describe("sign-in protection", () => {
    test("5 wrong passwords lock the account; the right password is refused while locked", async () => {
        const { email } = await registerUser();
        const c = await client();
        for (let i = 0; i < 5; i++) assert.equal((await login(c, email, "Wrong-Pass1!")).status, 401);
        const locked = await login(c, email);
        assert.equal(locked.status, 423);
        assert.equal(locked.body.error.code, "ACCOUNT_LOCKED");
        assert.ok(await AuditLog.exists({ action: "auth.lockout" }), "lockout is in the security log");
    });

    test("unknown email and wrong password look the same (no account enumeration)", async () => {
        const { email } = await registerUser();
        const c = await client();
        const a = await login(c, "nobody@example.com");
        const b = await login(c, email, "Wrong-Pass1!");
        assert.deepEqual([a.status, a.body.error.code, a.body.error.message], [b.status, b.body.error.code, b.body.error.message]);
    });

    test("a new device must enter the emailed code; after that the device is trusted", async () => {
        const { email, c: chromeDevice } = await registerUser(); // first device — trusted at sign-in
        const firefox = await client(FIREFOX);
        const r = await login(firefox, email);
        assert.equal(r.status, 200);
        assert.equal(r.body.data.deviceVerificationRequired, true, "no session yet");
        assert.match(r.body.data.email, /•/, "email shown masked");
        assert.equal((await firefox.get("/api/auth/me")).status, 401);
        const { challenge } = r.body.data;

        const wrong = await firefox.post("/api/auth/login/device").send({ challenge, code: "000000" });
        assert.equal(wrong.status, 401);
        const mail = await lastEmail(email, /Confirm it's you/);
        assert.ok(mail, "a code was emailed");
        const okRes = await firefox.post("/api/auth/login/device").send({ challenge, code: codeFrom(mail) });
        assert.equal(okRes.status, 200, JSON.stringify(okRes.body));
        assert.equal((await firefox.get("/api/auth/me")).status, 200);
        assert.ok(await AuditLog.exists({ action: "auth.login.new_device" }));

        // Same device again: no code.
        await firefox.post("/api/auth/logout").send({});
        const again = await login(firefox, email);
        assert.equal(again.body.data.deviceVerificationRequired, undefined);
        assert.ok(again.body.data.user);
        // The original device is still trusted; a brand-new browser profile with the same browser is not.
        await chromeDevice.post("/api/auth/logout").send({});
        assert.ok((await login(chromeDevice, email)).body.data.user);
        assert.equal((await login(await client(), email)).body.data.deviceVerificationRequired, true);
    });
});

describe("super admin accounts", () => {
    test("must set up 2FA before using the app, and can't switch it off", async () => {
        const { email, c } = await registerUser();
        await makeRole(email, "super_admin");
        await c.post("/api/auth/logout").send({});
        const r = await login(c, email);
        assert.equal(r.body.data.user.twoFactorSetupRequired, true);
        const blocked = await c.get("/api/admin/users");
        assert.equal(blocked.status, 403);
        assert.equal(blocked.body.error.code, "TWO_FACTOR_SETUP_REQUIRED");
        assert.equal((await c.get("/api/auth/me")).status, 200, "can still see who they are");
        assert.equal((await c.post("/api/me/2fa/setup").send({})).status, 200, "and can set it up");

        await makeRole(email, "super_admin", { "twoFactor.enabled": true });
        assert.equal((await c.get("/api/admin/users")).status, 200, "works once 2FA is on");
        const off = await c.post("/api/me/2fa/disable").send({ password: PASSWORD, code: "123456" });
        assert.equal(off.status, 403);
        assert.equal(off.body.error.code, "TWO_FACTOR_REQUIRED");
    });
});

describe("step-up re-authentication", () => {
    test("sensitive actions need the password again; a wrong password counts as a failure; it expires", async () => {
        const admin = await registerUser({ firstName: "Amina" });
        await makeRole(admin.email, "admin");
        const emp = await registerUser({ firstName: "Eli" });
        await makeRole(emp.email, "employee");
        const target = await User.findOne({ email: emp.email }).lean();

        const change = () => admin.c.patch(`/api/admin/users/${target._id}`).send({ status: "suspended" });
        const first = await change();
        assert.equal(first.status, 403);
        assert.equal(first.body.error.code, "REAUTH_REQUIRED");

        const bad = await admin.c.post("/api/auth/reauth").send({ password: "Wrong-Pass1!" });
        assert.equal(bad.status, 401);
        assert.ok(await AuditLog.exists({ action: "auth.reauth", success: false }));
        const good = await admin.c.post("/api/auth/reauth").send({ password: PASSWORD });
        assert.equal(good.status, 200);
        assert.ok(good.body.data.until);
        assert.equal((await change()).status, 200);

        // Old confirmation → asked again.
        await Session.updateMany({}, { $set: { reauthAt: new Date(Date.now() - 60 * 60 * 1000) } });
        assert.equal((await admin.c.patch(`/api/admin/users/${target._id}`).send({ status: "active" })).body.error.code, "REAUTH_REQUIRED");
    });

    test("backups (which hold password hashes) need a fresh password to download", async () => {
        const boss = await registerUser();
        await makeRole(boss.email, "super_admin", { "twoFactor.enabled": true });
        const r = await boss.c.get("/api/admin/backups/backup-2026-01-01T00-00-00-000Z-manual.json.gz/download");
        assert.equal(r.status, 403);
        assert.equal(r.body.error.code, "REAUTH_REQUIRED");
    });
});

describe("sessions", () => {
    test("an idle session ends at the next refresh", async () => {
        const { c } = await registerUser();
        await Session.updateMany({}, { $set: { lastUsedAt: new Date(Date.now() - 3 * 60 * 60 * 1000) } });
        const r = await c.post("/api/auth/refresh").send({});
        assert.equal(r.status, 401);
        assert.equal(r.body.error.code, "SESSION_IDLE");
        assert.ok(await Session.exists({ revokedReason: "idle" }));
    });

    test("you can't end another person's session from your own settings", async () => {
        const a = await registerUser();
        const b = await registerUser();
        const bSession = await Session.findOne({ user: b.user.id }).lean();
        assert.equal((await a.c.delete(`/api/me/sessions/${bSession._id}`)).status, 404);
        assert.ok(!(await Session.findById(bSession._id).lean()).revokedAt);
    });

    test("admins see the security dashboard and can end sessions below their rank only", async () => {
        const admin = await registerUser({ firstName: "Amina" });
        await makeRole(admin.email, "admin");
        const boss = await registerUser({ firstName: "Sam" });
        await makeRole(boss.email, "super_admin", { "twoFactor.enabled": true });
        const emp = await registerUser({ firstName: "Eli" });
        await makeRole(emp.email, "employee");
        // A failed sign-in so the dashboard has something to show.
        await login(await client(), emp.email, "Wrong-Pass1!");

        assert.equal((await emp.c.get("/api/admin/security")).status, 403, "employees can't see it");
        const dash = await admin.c.get("/api/admin/security");
        assert.equal(dash.status, 200, JSON.stringify(dash.body));
        const d = dash.body.data;
        assert.ok(d.users.total >= 3);
        assert.ok(d.sessions.active >= 3);
        assert.equal(d.logins.failed24h, 1);
        assert.ok(d.checks.some((x) => x.id === "superAdmin2fa" && x.ok));
        assert.ok(d.alerts.some((a) => a.kind === "no2fa" && a.params.user === admin.email), "admins without 2FA are flagged");

        await admin.c.post("/api/auth/reauth").send({ password: PASSWORD });
        const bossSession = await Session.findOne({ user: boss.user.id }).lean();
        assert.equal((await admin.c.post(`/api/admin/sessions/${bossSession._id}/revoke`).send({})).status, 403, "never above your rank");
        const empSession = await Session.findOne({ user: emp.user.id }).lean();
        assert.equal((await admin.c.post(`/api/admin/sessions/${empSession._id}/revoke`).send({})).status, 200);
        assert.equal((await emp.c.get("/api/auth/me")).status, 401, "signed out immediately");
    });
});

describe("security audit log", () => {
    test("entries can't be edited or deleted through the application", async () => {
        await registerUser();
        const entry = await AuditLog.findOne({}).lean();
        assert.ok(entry);
        await assert.rejects(() => AuditLog.updateOne({ _id: entry._id }, { $set: { action: "nothing" } }), /append-only/);
        await assert.rejects(() => AuditLog.deleteMany({}), /append-only/);
        await assert.rejects(() => AuditLog.findByIdAndDelete(entry._id), /append-only/);
    });
});
