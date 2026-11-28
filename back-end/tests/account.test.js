import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import supertest from "supertest";
import { PASSWORD, app, client, registerUser, resetDb, settle, setup, teardown } from "./helpers.js";
import { User } from "../models/user.model.js";
import { hashCode } from "../utils/crypto.js";
import { storage } from "../services/storage/index.js";
import { inQuietHours } from "../services/notification.service.js";

before(setup);
after(async () => {
    await teardown();
    // Retries cover Windows, where freshly written files can stay locked for a moment.
    fs.rmSync(storage.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
beforeEach(resetDb);

describe("profile & preferences", () => {
    test("updates profile fields and validates input", async () => {
        const { c } = await registerUser();
        const ok = await c.patch("/api/me/profile").send({ bio: "Hello", username: "Ada_L", website: "https://ada.dev", role: "admin" });
        assert.equal(ok.status, 200);
        assert.equal(ok.body.data.user.username, "ada_l");
        assert.equal(ok.body.data.user.role, "customer", "unknown fields are stripped");

        const bad = await c.patch("/api/me/profile").send({ website: "javascript:alert(1)" });
        assert.equal(bad.status, 400);
        assert.ok(bad.body.error.fields.website);
    });

    test("usernames are unique", async () => {
        const a = await registerUser();
        const b = await registerUser();
        await a.c.patch("/api/me/profile").send({ username: "taken" });
        assert.equal((await b.c.patch("/api/me/profile").send({ username: "taken" })).status, 409);
    });

    test("partial preference updates keep sibling values", async () => {
        const { c } = await registerUser();
        await c.patch("/api/me/preferences").send({ notifications: { categories: { system: { email: true } } } });
        const res = await c.patch("/api/me/preferences").send({ theme: "dark", notifications: { dnd: { enabled: true } } });
        const prefs = res.body.data.user.preferences;
        assert.equal(prefs.theme, "dark");
        assert.equal(prefs.notifications.categories.system.email, true);
        assert.equal(prefs.notifications.categories.system.inApp, true, "unset channels keep the category default");
        assert.equal(prefs.notifications.categories.security.inApp, true);
        assert.equal(prefs.notifications.dnd.start, "22:00");
        assert.equal(prefs.accent, "fatxi", "new accounts get the brand accent");
    });

    test("rejects unknown preference keys and invalid time zones", async () => {
        const { c } = await registerUser();
        assert.equal((await c.patch("/api/me/preferences").send({ isAdmin: true })).status, 400);
        assert.equal((await c.patch("/api/me/preferences").send({ timezone: "Mars/Olympus" })).status, 400);
        assert.equal((await c.patch("/api/me/preferences").send({ timezone: "Africa/Mogadishu" })).status, 200);
    });

    test("quiet hours handle windows that cross midnight", () => {
        const prefs = { timezone: "UTC", notifications: { dnd: { enabled: true, start: "22:00", end: "07:00" } } };
        assert.equal(inQuietHours(prefs, new Date("2026-01-01T23:30:00Z")), true);
        assert.equal(inQuietHours(prefs, new Date("2026-01-01T06:59:00Z")), true);
        assert.equal(inQuietHours(prefs, new Date("2026-01-01T12:00:00Z")), false);
    });
});

describe("password & email", () => {
    test("changing password requires the current one and signs out other devices", async () => {
        const { c, email } = await registerUser();
        const other = await client();
        await other.post("/api/auth/login").send({ email, password: PASSWORD });

        assert.equal((await c.post("/api/me/password").send({ currentPassword: "nope", newPassword: "N3wPassword!" })).status, 400);
        assert.equal((await c.post("/api/me/password").send({ currentPassword: PASSWORD, newPassword: PASSWORD })).status, 400);
        assert.equal((await c.post("/api/me/password").send({ currentPassword: PASSWORD, newPassword: "N3wPassword!" })).status, 200);

        assert.equal((await c.get("/api/auth/me")).status, 200, "current device stays signed in");
        assert.equal((await other.get("/api/auth/me")).status, 401, "other devices are signed out");
    });

    test("email change stays pending until the new address is confirmed", async () => {
        const { c, email } = await registerUser();
        assert.equal((await c.post("/api/me/email").send({ email: "new@example.com", password: "wrong" })).status, 400);
        const req1 = await c.post("/api/me/email").send({ email: "new@example.com", password: PASSWORD });
        assert.equal(req1.status, 200);
        assert.equal(req1.body.data.user.email, email, "current email unchanged while pending");
        assert.equal(req1.body.data.user.pendingEmail, "new@example.com");

        // The old address still signs in.
        const fresh = await client();
        assert.equal((await fresh.post("/api/auth/login").send({ email, password: PASSWORD })).status, 200);

        assert.equal((await c.post("/api/me/email/confirm").send({ code: "000000" })).status, 400);
        await User.updateOne({ email }, { "emailChange.hash": hashCode("123456") });
        const done = await c.post("/api/me/email/confirm").send({ code: "123456" });
        assert.equal(done.status, 200);
        assert.equal(done.body.data.user.email, "new@example.com");
        assert.equal(done.body.data.user.emailVerified, true);
        assert.equal(done.body.data.user.pendingEmail, null);
    });

    test("a pending email change can be cancelled and expires safely", async () => {
        const { c, email } = await registerUser();
        await c.post("/api/me/email").send({ email: "other@example.com", password: PASSWORD });
        const cancel = await c.delete("/api/me/email/pending");
        assert.equal(cancel.body.data.user.pendingEmail, null);
        assert.equal(cancel.body.data.user.email, email);
        assert.equal((await c.post("/api/me/email/confirm").send({ code: "123456" })).status, 400);
    });

    test("confirming fails if the new address was taken meanwhile", async () => {
        const { c, email } = await registerUser();
        await c.post("/api/me/email").send({ email: "race@example.com", password: PASSWORD });
        await registerUser({ email: "race@example.com" });
        await User.updateOne({ email }, { "emailChange.hash": hashCode("123456") });
        assert.equal((await c.post("/api/me/email/confirm").send({ code: "123456" })).status, 409);
    });
});

describe("avatar upload", () => {
    test("accepts a real image and re-encodes it to WebP", async () => {
        const { c } = await registerUser();
        const png = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#4f46e5" } }).png().toBuffer();
        const res = await c.post("/api/me/avatar").attach("file", png, { filename: "me.png", contentType: "image/png" });
        assert.equal(res.status, 200);
        const url = res.body.data.user.avatarUrl;
        assert.match(url, /^\/api\/files\/[a-f0-9]{24}$/);

        // Avatars are public files: readable without a session, stored re-encoded as WebP.
        const served = await supertest(app).get(url).buffer(true).parse((r, cb) => {
            const chunks = [];
            r.on("data", (d) => chunks.push(d));
            r.on("end", () => cb(null, Buffer.concat(chunks)));
        });
        assert.equal(served.status, 200);
        assert.equal(served.headers["content-type"], "image/webp");
        assert.equal(served.headers["x-content-type-options"], "nosniff");
        const meta = await sharp(served.body).metadata();
        assert.equal(meta.format, "webp");
        assert.equal(meta.width, 320);

        // Replacing the avatar deletes the old file.
        await c.post("/api/me/avatar").attach("file", png, { filename: "me2.png", contentType: "image/png" });
        assert.equal((await supertest(app).get(url)).status, 404);
    });

    test("rejects non-images that lie about their type", async () => {
        const { c } = await registerUser();
        const res = await c.post("/api/me/avatar").attach("file", Buffer.from("<script>alert(1)</script>"), { filename: "x.png", contentType: "image/png" });
        assert.equal(res.status, 400);
    });

    test("rejects disallowed types", async () => {
        const { c } = await registerUser();
        const res = await c.post("/api/me/avatar").attach("file", Buffer.from("<svg/>"), { filename: "x.svg", contentType: "image/svg+xml" });
        assert.equal(res.status, 400);
    });
});

describe("notifications", () => {
    test("welcome notification, read state, read-all and delete", async () => {
        const { c } = await registerUser();
        await settle(100);
        const list = await c.get("/api/notifications");
        assert.equal(list.status, 200);
        assert.equal(list.body.data.unread, 1);
        const id = list.body.data.items[0].id;

        await c.post("/api/notifications/test");
        assert.equal((await c.get("/api/notifications/unread-count")).body.data.unread, 2);
        assert.equal((await c.patch(`/api/notifications/${id}`).send({ read: true })).body.data.notification.read, true);
        assert.equal((await c.get("/api/notifications?filter=unread")).body.data.items.length, 1);
        await c.post("/api/notifications/read-all");
        assert.equal((await c.get("/api/notifications/unread-count")).body.data.unread, 0);
        assert.equal((await c.delete(`/api/notifications/${id}`)).status, 200);
        assert.equal((await c.get("/api/notifications")).body.data.items.length, 1);
    });

    test("users cannot touch each other's notifications", async () => {
        const a = await registerUser();
        const b = await registerUser();
        await settle(100);
        const bId = (await b.c.get("/api/notifications")).body.data.items[0].id;
        assert.equal((await a.c.patch(`/api/notifications/${bId}`).send({ read: true })).status, 404);
        assert.equal((await a.c.delete(`/api/notifications/${bId}`)).status, 404);
    });

    test("push config reports when push isn't configured", async () => {
        const { c } = await registerUser();
        const res = await c.get("/api/notifications/push/config");
        assert.equal(res.body.data.enabled, false);
    });
});

describe("dashboard, activity & export", () => {
    test("overview returns the user's security checklist and activity", async () => {
        const { c } = await registerUser();
        await settle(100);
        const res = await c.get("/api/me/overview");
        assert.equal(res.status, 200);
        assert.equal(res.body.data.activeSessions, 1);
        assert.ok(res.body.data.securityChecks.some((x) => x.id === "2fa" && x.passed === false));
        assert.ok(res.body.data.recentActivity.some((a) => a.action === "auth.register"));
    });

    test("activity log records sensitive actions", async () => {
        const { c } = await registerUser();
        await c.patch("/api/me/profile").send({ bio: "x" });
        const res = await c.get("/api/me/activity");
        const actions = res.body.data.items.map((i) => i.action);
        assert.ok(actions.includes("auth.register"));
        assert.ok(actions.includes("auth.login"));
        assert.ok(actions.includes("account.profile.update"));
    });

    test("export contains the user's data but no secrets", async () => {
        const { c } = await registerUser();
        const res = await c.get("/api/me/export");
        assert.equal(res.status, 200);
        assert.match(res.headers["content-disposition"], /attachment/);
        const text = res.text;
        // Real secrets must never appear (the word "password" itself legitimately appears as a sign-in method).
        assert.ok(!text.includes("tokenHash"));
        assert.ok(!/"password"\s*:/.test(text), "no password field");
        assert.ok(!/\$2[aby]\$\d{2}\$/.test(text), "no bcrypt hash");
        assert.ok(!/"(secret|pendingSecret|recoveryCodes)"\s*:/.test(text), "no 2FA secrets");
    });
});

describe("account deletion", () => {
    test("requires password and typed confirmation, then removes everything", async () => {
        const { c, email } = await registerUser();
        assert.equal((await c.delete("/api/me").send({ password: PASSWORD, confirmation: "yes" })).status, 400);
        assert.equal((await c.delete("/api/me").send({ password: "wrong", confirmation: "DELETE" })).status, 400);
        assert.equal((await c.delete("/api/me").send({ password: PASSWORD, confirmation: "DELETE" })).status, 200);
        assert.equal(await User.exists({ email }), null);
        assert.equal((await c.get("/api/auth/me")).status, 401);
    });

    test("the last super admin cannot delete their account", async () => {
        const { c, email } = await registerUser();
        await User.updateOne({ email }, { role: "super_admin" });
        assert.equal((await c.delete("/api/me").send({ password: PASSWORD, confirmation: "DELETE" })).status, 400);
    });
});

