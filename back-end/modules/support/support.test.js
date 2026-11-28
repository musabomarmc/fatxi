// Enable this module before the test helpers load the app (imports run in order).
import "./test-env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import supertest from "supertest";
import { PASSWORD, app, client, registerUser, resetDb, settle, setup, teardown } from "../../tests/helpers.js";
import { User } from "../../models/user.model.js";

before(setup);
after(teardown);
beforeEach(resetDb);

describe("support module", () => {
    test("is reported as enabled and registers its category", async () => {
        assert.deepEqual((await supertest(app).get("/api/config")).body.data.modules, ["support"]);
        const { c } = await registerUser();
        const ids = (await c.get("/api/notifications/categories")).body.data.categories.map((x) => x.id);
        assert.ok(ids.includes("support"));
    });

    test("anonymous users can submit; honeypot submissions are rejected", async () => {
        const c = await client();
        const body = { email: "help@example.com", subject: "Login issue", message: "I can't sign in to my account." };
        assert.equal((await c.post("/api/support/tickets").send(body)).status, 201);
        assert.equal((await c.post("/api/support/tickets").send({ ...body, website: "spam.example" })).status, 400);
    });

    test("the inbox requires the module's permissions", async () => {
        const user = await registerUser();
        assert.equal((await user.c.get("/api/support/tickets")).status, 403);
        await User.updateOne({ email: user.email }, { role: "admin" });
        assert.equal((await user.c.get("/api/support/tickets")).status, 200);
    });

    test("contributes to data export and detaches tickets on account deletion", async () => {
        const { c, email } = await registerUser();
        await c.post("/api/support/tickets").send({ email, subject: "Help me", message: "Something is not working at all." });
        await settle();
        const exported = JSON.parse((await c.get("/api/me/export")).text);
        assert.equal(exported.supportTickets.length, 1);

        await c.delete("/api/me").send({ password: PASSWORD, confirmation: "DELETE" });
        const ticket = await mongoose.connection.db.collection("support_tickets").findOne({ subject: "Help me" });
        assert.equal(ticket.user, null, "ticket kept but detached from the deleted account");
    });
});
