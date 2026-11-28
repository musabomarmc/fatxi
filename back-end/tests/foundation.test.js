import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import sharp from "sharp";
import supertest from "supertest";
import { PASSWORD, app, registerUser, resetDb, settle, setup, teardown } from "./helpers.js";
import { registerNotificationCategory } from "../core/registry.js";
import { Notification } from "../models/notification.model.js";
import { User } from "../models/user.model.js";
import { notify } from "../services/notification.service.js";
import { saveImage } from "../services/file.service.js";
import { storage } from "../services/storage/index.js";
import { runMigrations } from "../migrations/runner.js";

before(setup);
after(teardown);
beforeEach(resetDb);

describe("public config", () => {
    test("exposes feature flags and enabled modules, never secrets", async () => {
        const res = await supertest(app).get("/api/config");
        assert.equal(res.status, 200);
        assert.equal(res.body.data.features.registration, true);
        assert.deepEqual(res.body.data.modules, [], "a new project starts core-only");
        assert.ok(!/secret|vapid|smtp|jwt/i.test(JSON.stringify(res.body)));
    });
});

describe("notification category registry", () => {
    test("core and module categories are listed", async () => {
        const { c } = await registerUser();
        const ids = (await c.get("/api/notifications/categories")).body.data.categories.map((x) => x.id);
        assert.deepEqual(ids.sort(), ["account", "security", "system"]);
    });

    test("a project can register its own category and deliver to it", async () => {
        registerNotificationCategory({ id: "orders", label: "Orders", defaults: { inApp: true } });
        const { c, user } = await registerUser();
        await notify(user.id, { category: "orders", title: "Order shipped" });
        const list = await c.get("/api/notifications?category=orders");
        assert.equal(list.body.data.items[0].title, "Order shipped");
        const prefs = (await c.patch("/api/me/preferences").send({ notifications: { categories: { orders: { inApp: false } } } })).body.data.user.preferences;
        assert.equal(prefs.notifications.categories.orders.inApp, false);
    });

    test("unknown categories are rejected everywhere", async () => {
        const { c, user } = await registerUser();
        await assert.rejects(notify(user.id, { category: "nope", title: "x" }), /Unknown notification category/);
        assert.equal((await c.patch("/api/me/preferences").send({ notifications: { categories: { nope: { email: true } } } })).status, 400);
        assert.equal((await c.get("/api/notifications?category=nope")).status, 400);
    });

    test("locked channels can't be turned off (security alerts always reach the inbox)", async () => {
        const { c, user } = await registerUser();
        await c.patch("/api/me/preferences").send({ notifications: { inApp: false, categories: { security: { inApp: false } } } });
        const me = (await c.get("/api/auth/me")).body.data.user;
        assert.equal(me.preferences.notifications.categories.security.inApp, true);
        await notify(user.id, { category: "security", title: "Alert" });
        await notify(user.id, { category: "system", title: "Muted" });
        const titles = (await Notification.find({ user: user.id })).map((n) => n.title);
        assert.ok(titles.includes("Alert"));
        assert.ok(!titles.includes("Muted"));
    });
});

describe("file access control", () => {
    const image = () => sharp({ create: { width: 50, height: 50, channels: 3, background: "#000" } }).png().toBuffer();

    test("private files are only readable by the owner or files:read-any", async () => {
        const owner = await registerUser();
        const other = await registerUser();
        const file = await saveImage(await image(), { owner: owner.user.id, purpose: "attachment", width: 50, height: 50, fit: "inside" });
        const url = `/api/files/${file._id}`;
        assert.equal((await owner.c.get(url)).status, 200);
        assert.equal((await other.c.get(url)).status, 404, "looks like it doesn't exist");
        assert.equal((await supertest(app).get(url)).status, 404);
        await User.updateOne({ email: other.email }, { role: "admin" });
        assert.equal((await other.c.get(url)).status, 200);
    });

    test("storage keys can't escape the storage root", async () => {
        await assert.rejects(storage.put("../escape.txt", Buffer.from("x")), /Invalid storage key/);
        await assert.rejects(storage.put("a/../../escape.txt", Buffer.from("x")), /Invalid storage key/);
    });

    test("deleting the account deletes the user's files", async () => {
        const { c, user } = await registerUser();
        const file = await saveImage(await image(), { owner: user.id, purpose: "attachment", width: 50, height: 50 });
        await c.delete("/api/me").send({ password: PASSWORD, confirmation: "DELETE" });
        assert.equal((await supertest(app).get(`/api/files/${file._id}`)).status, 404);
    });
});

describe("privacy enforcement", () => {
    test("profile visibility, email and activity status are applied for other viewers", async () => {
        const owner = await registerUser();
        await owner.c.patch("/api/me/profile").send({ username: "owner_1", phone: "+1 555 0100" });
        const other = await registerUser();
        const anon = supertest(app);
        const view = (c) => c.get("/api/users/owner_1");

        // Default: members only, email hidden, activity shown, phone never shown.
        assert.equal((await view(anon)).status, 404);
        let p = (await view(other.c)).body.data.profile;
        assert.equal(p.email, null);
        assert.ok(p.lastActiveAt);
        assert.equal(p.phone, undefined);

        await owner.c.patch("/api/me/preferences").send({ privacy: { profileVisibility: "public", showEmail: true, activityStatus: false } });
        p = (await view(anon)).body.data.profile;
        assert.equal(p.email, owner.email);
        assert.equal(p.lastActiveAt, null);

        await owner.c.patch("/api/me/preferences").send({ privacy: { profileVisibility: "private" } });
        assert.equal((await view(other.c)).status, 404, "private profiles look like they don't exist");
        assert.equal((await view(owner.c)).status, 200, "you can always see yourself");
        await User.updateOne({ email: other.email }, { role: "admin" });
        assert.equal((await view(other.c)).body.data.profile.email, owner.email, "staff see the full view");
    });
});

describe("core without modules", () => {
    test("module routes are not mounted", async () => {
        assert.equal((await supertest(app).get("/api/support/tickets")).status, 404);
    });
});

describe("migrations", () => {
    test("apply once, in order, and are recorded", async () => {
        await mongoose.connection.db.collection("users").insertOne({ email: "legacy@example.com", firstName: "L", lastName: "G", password: "x", role: "customer", coverStyle: "aurora", jobTitle: "x" });
        const first = await runMigrations();
        assert.deepEqual(first, ["001-generic-roles.js", "002-drop-legacy-profile-fields.js", "003-drop-job-title.js", "004-fatxi-brand-accent.js", "005-account-roles.js", "006-fatxi-green-accent.js", "007-single-selling-price.js", "008-invoice-stages.js", "009-customer-portal.js", "010-derived-cost-prices.js", "011-average-cost-prices.js", "012-recycle-bin.js", "013-system-records.js", "014-customer-wallet.js", "015-category-recycle-bin.js"]);
        const legacy = await mongoose.connection.db.collection("users").findOne({ email: "legacy@example.com" });
        assert.equal(legacy.role, "customer", "legacy roles end up as least-privileged customers");
        assert.equal(legacy.coverStyle, undefined);
        assert.equal(legacy.jobTitle, undefined);
        assert.deepEqual(await runMigrations(), [], "nothing runs twice");
    });
});
