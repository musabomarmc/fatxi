import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { PASSWORD, app, client, cookiesOf, registerUser, resetDb, settle, setup, teardown } from "./helpers.js";
import supertest from "supertest";
import * as OTPAuth from "otpauth";
import { User } from "../models/user.model.js";
import { Session } from "../models/session.model.js";
import { hashCode } from "../utils/crypto.js";

before(setup);
after(teardown);
beforeEach(resetDb);

describe("registration", () => {
    test("ignores a client-supplied role (no privilege escalation)", async () => {
        const c = await client();
        const res = await c.post("/api/auth/register").send({ firstName: "Eve", lastName: "X", email: "eve@example.com", password: PASSWORD, acceptTerms: true, role: "admin", permissions: ["users:manage"] });
        assert.equal(res.status, 202);
        assert.equal(JSON.stringify(res.body).includes("password"), false);
        const stored = await User.findOne({ email: "eve@example.com" }).lean();
        assert.equal(stored.role, "customer");
        assert.deepEqual(stored.permissions, []);
    });

    test("rejects weak passwords with field errors", async () => {
        const c = await client();
        const res = await c.post("/api/auth/register").send({ firstName: "A", lastName: "B", email: "a@example.com", password: "short", acceptTerms: true });
        assert.equal(res.status, 400);
        assert.ok(res.body.error.fields.password);
    });

    test("rejects duplicate emails", async () => {
        const { email } = await registerUser();
        const c = await client();
        const res = await c.post("/api/auth/register").send({ firstName: "A", lastName: "B", email, password: PASSWORD, acceptTerms: true });
        assert.equal(res.status, 202, "same answer as a new sign-up (no email enumeration)");
        assert.equal(await User.countDocuments({ email }), 1, "no second account");
    });
});

describe("login", () => {
    test("sets httpOnly cookies and never returns tokens in the body", async () => {
        const { email } = await registerUser();
        const c = await client();
        const res = await c.post("/api/auth/login").send({ email, password: PASSWORD });
        assert.equal(res.status, 200);
        const cookies = cookiesOf(res);
        assert.match(cookies.access_token, /HttpOnly/);
        assert.match(cookies.refresh_token, /HttpOnly/);
        assert.match(cookies.refresh_token, /Path=\/api\/auth/);
        assert.equal(JSON.stringify(res.body).includes("token"), false);
    });

    test("uses the same generic error for unknown email and wrong password", async () => {
        const { email } = await registerUser();
        const c = await client();
        const a = await c.post("/api/auth/login").send({ email: "nobody@example.com", password: PASSWORD });
        const b = await c.post("/api/auth/login").send({ email, password: "WrongPass1" });
        assert.equal(a.status, 401);
        assert.equal(b.status, 401);
        assert.equal(a.body.error.message, b.body.error.message);
    });

    test("rejects NoSQL operator injection", async () => {
        await registerUser();
        const c = await client();
        const res = await c.post("/api/auth/login").send({ email: { $gt: "" }, password: { $gt: "" } });
        assert.equal(res.status, 400);
    });

    test("locks the account after 5 failed attempts", async () => {
        const { email } = await registerUser();
        const c = await client();
        for (let i = 0; i < 5; i++) await c.post("/api/auth/login").send({ email, password: "WrongPass1" });
        const res = await c.post("/api/auth/login").send({ email, password: PASSWORD });
        assert.equal(res.status, 423);
    });

    test("blocks suspended accounts", async () => {
        const { email } = await registerUser();
        await User.updateOne({ email }, { status: "suspended" });
        const c = await client();
        const res = await c.post("/api/auth/login").send({ email, password: PASSWORD });
        assert.equal(res.status, 403);
    });
});

describe("CSRF", () => {
    test("rejects state-changing requests without the CSRF header", async () => {
        const res = await supertest(app).post("/api/auth/login").send({ email: "a@b.co", password: "x" });
        assert.equal(res.status, 403);
    });

    test("rejects a mismatched CSRF header", async () => {
        const c = await client();
        const res = await c.agent.post("/api/auth/login").set("X-CSRF-Token", "x".repeat(43)).send({ email: "a@b.co", password: "x" });
        assert.equal(res.status, 403);
    });
});

describe("sessions", () => {
    test("/me requires authentication", async () => {
        const res = await supertest(app).get("/api/auth/me");
        assert.equal(res.status, 401);
    });

    test("refresh rotates the token and detects reuse", async () => {
        const { c } = await registerUser();
        const oldRefresh = cookiesOf(await c.post("/api/auth/refresh")).refresh_token;
        assert.ok(oldRefresh, "first refresh issues a new token");
        const rotated = await c.post("/api/auth/refresh");
        assert.equal(rotated.status, 200);
        // Simulate the grace window having passed (see REUSE_GRACE_MS).
        await Session.updateMany({}, { $set: { rotatedAt: new Date(Date.now() - 60_000) } });

        // Replay the superseded token from an attacker's client.
        const csrf = "a".repeat(43);
        const replay = await supertest(app)
            .post("/api/auth/refresh")
            .set("X-CSRF-Token", csrf)
            .set("Cookie", `csrf_token=${csrf}; ${oldRefresh.split(";")[0]}`);
        assert.equal(replay.status, 401);

        // The whole session is revoked, so the legitimate client is signed out too.
        await settle();
        const me = await c.get("/api/auth/me");
        assert.equal(me.status, 401);
    });

    test("the previous refresh token is tolerated briefly (concurrent tabs, lost responses)", async () => {
        const { c } = await registerUser();
        const before = cookiesOf(await c.post("/api/auth/refresh")).refresh_token.split(";")[0];
        await c.post("/api/auth/refresh"); // rotates again; "before" is now the previous token
        const csrf = "b".repeat(43);
        const late = await supertest(app).post("/api/auth/refresh").set("X-CSRF-Token", csrf).set("Cookie", `csrf_token=${csrf}; ${before}`);
        assert.equal(late.status, 200, "benign race within the grace window");
        assert.equal((await c.get("/api/auth/me")).status, 200, "the session survives");
    });

    test("logout revokes the session server-side", async () => {
        const { c } = await registerUser();
        const cookie = (await c.get("/api/auth/me")).request.cookies;
        assert.ok(cookie);
        await c.post("/api/auth/logout");
        assert.equal((await c.get("/api/auth/me")).status, 401);
    });

    test("revoking another device signs it out immediately", async () => {
        const { c, email } = await registerUser();
        const phone = await client("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1");
        await phone.post("/api/auth/login").send({ email, password: PASSWORD });

        const list = await c.get("/api/me/sessions");
        assert.equal(list.body.data.sessions.length, 2);
        const other = list.body.data.sessions.find((s) => !s.current);
        assert.equal(other.device.os, "iOS");

        assert.equal((await c.delete(`/api/me/sessions/${other.id}`)).status, 200);
        assert.equal((await phone.get("/api/auth/me")).status, 401);
        assert.equal((await c.get("/api/auth/me")).status, 200);
    });

    test("a user cannot revoke someone else's session", async () => {
        const a = await registerUser();
        const b = await registerUser();
        const bSession = (await b.c.get("/api/me/sessions")).body.data.sessions[0];
        const res = await a.c.delete(`/api/me/sessions/${bSession.id}`);
        assert.equal(res.status, 404);
        assert.equal((await b.c.get("/api/auth/me")).status, 200);
    });
});

describe("password reset", () => {
    test("does not reveal whether an email exists", async () => {
        const { email } = await registerUser();
        const c = await client();
        const a = await c.post("/api/auth/forgot-password").send({ email });
        const b = await c.post("/api/auth/forgot-password").send({ email: "ghost@example.com" });
        assert.equal(a.status, 200);
        assert.deepEqual(a.body, b.body);
    });

    test("resets with a valid code, signs out every device, and limits attempts", async () => {
        const { c, email } = await registerUser();
        const anon = await client();
        await anon.post("/api/auth/forgot-password").send({ email });
        await User.updateOne({ email }, { $set: { passwordReset: { hash: hashCode("123456"), expiresAt: new Date(Date.now() + 600000), attempts: 0 } } });

        assert.equal((await anon.post("/api/auth/verify-reset-code").send({ email, code: "000000" })).status, 400);
        assert.equal((await anon.post("/api/auth/verify-reset-code").send({ email, code: "123456" })).status, 200);
        const reset = await anon.post("/api/auth/reset-password").send({ email, code: "123456", password: "N3wPassword!" });
        assert.equal(reset.status, 200);

        assert.equal((await c.get("/api/auth/me")).status, 401, "existing sessions are revoked");
        assert.equal((await anon.post("/api/auth/login").send({ email, password: "N3wPassword!" })).status, 200);
        assert.equal((await anon.post("/api/auth/reset-password").send({ email, code: "123456", password: "Another1Pass" })).status, 400, "code is single-use");
    });

    test("locks the code after too many wrong guesses", async () => {
        const { email } = await registerUser();
        await User.updateOne({ email }, { $set: { passwordReset: { hash: hashCode("123456"), expiresAt: new Date(Date.now() + 600000), attempts: 0 } } });
        const anon = await client();
        for (let i = 0; i < 5; i++) await anon.post("/api/auth/verify-reset-code").send({ email, code: "999999" });
        assert.equal((await anon.post("/api/auth/verify-reset-code").send({ email, code: "123456" })).status, 400);
    });
});

describe("two-factor authentication", () => {
    test("full enable → login challenge → recovery code flow", async () => {
        const { c, email } = await registerUser();
        const setupRes = await c.post("/api/me/2fa/setup");
        assert.equal(setupRes.status, 200);
        assert.match(setupRes.body.data.qrDataUrl, /^data:image\/png;base64,/);
        const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setupRes.body.data.secret) });

        assert.equal((await c.post("/api/me/2fa/enable").send({ code: "000000" })).status, 400);
        const enable = await c.post("/api/me/2fa/enable").send({ code: totp.generate() });
        assert.equal(enable.status, 200);
        assert.equal(enable.body.data.recoveryCodes.length, 10);

        const other = await client();
        const login = await other.post("/api/auth/login").send({ email, password: PASSWORD });
        assert.equal(login.body.data.twoFactorRequired, true);
        assert.equal(cookiesOf(login).access_token, undefined, "no session before the second factor");

        const bad = await other.post("/api/auth/login/2fa").send({ challenge: login.body.data.challenge, code: "123456" });
        assert.equal(bad.status, 401);
        const good = await other.post("/api/auth/login/2fa").send({ challenge: login.body.data.challenge, code: enable.body.data.recoveryCodes[0] });
        assert.equal(good.status, 200);

        // Recovery codes are single-use.
        const third = await client();
        const login2 = await third.post("/api/auth/login").send({ email, password: PASSWORD });
        const reuse = await third.post("/api/auth/login/2fa").send({ challenge: login2.body.data.challenge, code: enable.body.data.recoveryCodes[0] });
        assert.equal(reuse.status, 401);
    });

    async function enable2fa() {
        const u = await registerUser();
        const setupRes = await u.c.post("/api/me/2fa/setup");
        const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setupRes.body.data.secret) });
        await u.c.post("/api/me/2fa/enable").send({ code: totp.generate() });
        return { ...u, totp };
    }
    const challengeFor = async (email) => {
        const c = await client();
        const login = await c.post("/api/auth/login").send({ email, password: PASSWORD });
        return { c, challenge: login.body.data.challenge };
    };

    test("an authenticator code can't be replayed", async () => {
        const { email, totp } = await enable2fa();
        // The code used to enable 2FA is already spent.
        const a = await challengeFor(email);
        assert.equal((await a.c.post("/api/auth/login/2fa").send({ challenge: a.challenge, code: totp.generate() })).status, 401);
        // A code from the next time step works once, then is rejected.
        const next = totp.generate({ timestamp: Date.now() + 30_000 });
        const b = await challengeFor(email);
        assert.equal((await b.c.post("/api/auth/login/2fa").send({ challenge: b.challenge, code: next })).status, 200);
        const d = await challengeFor(email);
        assert.equal((await d.c.post("/api/auth/login/2fa").send({ challenge: d.challenge, code: next })).status, 401);
    });

    test("wrong second-factor codes lock the account", async () => {
        const { email } = await enable2fa();
        const { c, challenge } = await challengeFor(email);
        for (let i = 0; i < 5; i++) await c.post("/api/auth/login/2fa").send({ challenge, code: "000000" });
        assert.equal((await c.post("/api/auth/login/2fa").send({ challenge, code: "000000" })).status, 423);
    });
});

describe("authorization", () => {
    test("regular users cannot reach admin endpoints", async () => {
        const { c } = await registerUser();
        assert.equal((await c.get("/api/admin/users")).status, 403);
        assert.equal((await c.get("/api/admin/audit")).status, 403);
    });

    test("admins can manage roles but not their own", async () => {
        const admin = await registerUser();
        await User.updateOne({ email: admin.email }, { role: "admin" });
        const target = await registerUser();

        const list = await admin.c.get("/api/admin/users?search=ada");
        assert.equal(list.status, 200);
        assert.ok(list.body.data.total >= 2);

        const promote = await admin.c.patch(`/api/admin/users/${target.user.id}`).send({ role: "employee" });
        assert.equal(promote.status, 200);
        assert.equal(promote.body.data.user.role, "employee");
        assert.equal((await admin.c.patch(`/api/admin/users/${target.user.id}`).send({ role: "admin" })).status, 403, "admins can't create admins");
        assert.equal((await admin.c.patch(`/api/admin/users/${admin.user.id}`).send({ role: "customer" })).status, 403, "nobody changes their own account");
        assert.equal((await admin.c.patch(`/api/admin/users/${target.user.id}`).send({ role: "owner" })).status, 400, "unknown roles are rejected");
        await target.c.post("/api/auth/login").send({ email: target.email, password: PASSWORD }); // a role change signs them out

        const suspend = await admin.c.patch(`/api/admin/users/${target.user.id}`).send({ status: "suspended" });
        assert.equal(suspend.status, 200);
        assert.equal((await target.c.get("/api/auth/me")).status, 401, "suspension signs the user out");
    });

    test("search input is treated literally, not as a regex", async () => {
        const admin = await registerUser();
        await User.updateOne({ email: admin.email }, { role: "admin" });
        const res = await admin.c.get("/api/admin/users?search=" + encodeURIComponent(".*"));
        assert.equal(res.status, 200);
        assert.equal(res.body.data.total, 0);
    });
});

describe("security headers", () => {
    test("sets CSP, frame protection and nosniff; hides x-powered-by", async () => {
        const res = await supertest(app).get("/api/health");
        assert.ok(res.headers["content-security-policy"].includes("frame-ancestors 'none'"));
        assert.equal(res.headers["x-content-type-options"], "nosniff");
        assert.equal(res.headers["x-powered-by"], undefined);
        assert.equal(res.body.data.services.database, "operational");
    });

    test("errors never leak internals", async () => {
        const res = await supertest(app).get("/api/does-not-exist");
        assert.equal(res.status, 404);
        assert.ok(res.body.requestId);
        assert.equal(res.body.error.stack, undefined);
    });
});
