// Must run before any module that reads config/env.js.
process.env.NODE_ENV = "test";
process.env.UPLOAD_DIR = process.env.UPLOAD_DIR || "tmp/test-uploads";
// Set (not delete) so dotenv can't refill them from a developer's .env — tests must not depend on it.
for (const k of ["MONGODB_URI", "MONGOOSE_URL", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "SMTP_HOST", "EMAIL", "EMAIL_PASSWORD", "GOOGLE_CLIENT_ID", "SUPPORT_EMAIL", "TRUST_PROXY"]) process.env[k] = "";
// Core tests run core-only. A module's own tests opt in by setting TEST_MODULES first.
process.env.MODULES = process.env.TEST_MODULES ?? "";
for (const k of ["FEATURE_REGISTRATION", "FEATURE_NOTIFICATIONS", "FEATURE_PUSH", "MIGRATE_ON_START"]) process.env[k] = ""; // "" = default

const { MongoMemoryReplSet } = await import("mongodb-memory-server");
const mongoose = (await import("mongoose")).default;
const supertest = (await import("supertest")).default;
const { createApp } = await import("../app.js");

let mongo;
export let app;

export async function setup() {
    // Single-node replica set: modules that use multi-document transactions need one.
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri());
    app = await createApp();
}

export async function teardown() {
    await mongoose.disconnect();
    await mongo?.stop();
}

export const resetDb = async () => {
    const { collections } = mongoose.connection;
    await Promise.all(Object.values(collections).map((c) => c.deleteMany({})));
};

/** A cookie-keeping client that automatically sends the CSRF header on unsafe requests. */
export async function client(userAgent = "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36") {
    const agent = supertest.agent(app);
    const res = await agent.get("/api/auth/csrf").set("User-Agent", userAgent);
    const csrf = res.body.data.csrfToken;
    const wrap = (method) => (url) => agent[method](url).set("X-CSRF-Token", csrf).set("User-Agent", userAgent);
    return {
        agent,
        csrf,
        get: (url) => agent.get(url).set("User-Agent", userAgent),
        post: wrap("post"),
        patch: wrap("patch"),
        put: wrap("put"),
        delete: wrap("delete"),
    };
}

export const PASSWORD = "Str0ngPassword!";

// NOTE: never import app modules statically in this file — static imports run BEFORE the
// environment above is sanitized, which would load real credentials from a developer's .env.

/** The most recent email sent to `to` (optionally matching a subject regex). */
export async function lastEmail(to, subject) {
    const { testOutbox } = await import("../config/mailer.js");
    return [...testOutbox].reverse().find((m) => m.to === to && (!subject || subject.test(m.subject)));
}

/** { u, t } from the first app link in an email (verification or invitation). */
export const linkParams = (mail) => {
    const url = new URL(mail.text.match(/https?:\/\/\S+[?&]u=\S+/)[0]);
    return { userId: url.searchParams.get("u"), token: url.searchParams.get("t"), path: url.pathname };
};

/**
 * Register through the public form, verify the email using the link from the verification email
 * (exactly like a real user), then sign in. Returns a signed-in client.
 * Pass { verify: false } to stop after registration.
 */
export async function registerUser(overrides = {}, ua, { verify = true } = {}) {
    const c = await client(ua);
    const body = { firstName: "Ada", lastName: "Lovelace", email: `ada${Math.random().toString(36).slice(2, 8)}@example.com`, password: PASSWORD, acceptTerms: true, ...overrides };
    const res = await c.post("/api/auth/register").send(body);
    if (res.status !== 202) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
    if (!verify) return { c, email: body.email };
    const mail = await lastEmail(body.email, /verify/i);
    const v = await c.post("/api/auth/verify-email").send(linkParams(mail));
    if (v.status !== 200) throw new Error(`verify failed: ${v.status} ${JSON.stringify(v.body)}`);
    const login = await c.post("/api/auth/login").send({ email: body.email, password: body.password });
    if (login.status !== 200) throw new Error(`login failed: ${login.status} ${JSON.stringify(login.body)}`);
    return { c, user: login.body.data.user, email: body.email };
}

/** Cookies from a supertest response, keyed by name, with their attribute strings. */
export const cookiesOf = (res) =>
    Object.fromEntries((res.headers["set-cookie"] || []).map((c) => [c.split("=")[0], c]));

/** Wait for fire-and-forget work (notifications, audit) to land. */
export const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));
