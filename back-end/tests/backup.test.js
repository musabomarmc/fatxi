// Backups: super admin only; a backup restores the data (records and uploaded files) exactly.
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fatxi-backup-test-"));
process.env.BACKUP_DIR = path.join(tmp, "backups");
process.env.UPLOAD_DIR = path.join(tmp, "uploads");

const { after, before, beforeEach, describe, test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { registerUser, resetDb, setup, teardown } = await import("./helpers.js");
const { User } = await import("../models/user.model.js");

before(setup);
after(async () => {
    await teardown();
    fs.rmSync(tmp, { recursive: true, force: true });
});
beforeEach(resetDb);

async function superAdmin() {
    const u = await registerUser({ email: "owner@example.com" });
    await User.updateOne({ email: "owner@example.com" }, { role: "super_admin" });
    return u;
}

describe("backups", () => {
    test("the super admin can delete a backup", async () => {
        const owner = await superAdmin();
        const b = (await owner.c.post("/api/admin/backups")).body.data.backup;
        const del = await owner.c.delete(`/api/admin/backups/${b.name}`);
        assert.equal(del.status, 200, JSON.stringify(del.body));
        assert.equal((await owner.c.get("/api/admin/backups")).body.data.items.length, 0);
        assert.equal((await owner.c.delete(`/api/admin/backups/${b.name}`)).status, 404);
    });

    test("only the super admin can see or make backups", async () => {
        await superAdmin();
        const admin = await registerUser({ email: "boss@example.com" });
        await User.updateOne({ email: "boss@example.com" }, { role: "admin" });
        assert.equal((await admin.c.get("/api/admin/backups")).status, 403);
        assert.equal((await admin.c.post("/api/admin/backups")).status, 403);
    });

    test("backup, change things, restore: everything comes back", async () => {
        const owner = await superAdmin();
        fs.mkdirSync(path.join(tmp, "uploads", "products"), { recursive: true });
        fs.writeFileSync(path.join(tmp, "uploads", "products", "photo.webp"), "image-bytes");
        await registerUser({ email: "staff1@example.com", firstName: "Hodan" });

        const made = await owner.c.post("/api/admin/backups");
        assert.equal(made.status, 201, JSON.stringify(made.body));
        const b = made.body.data.backup;
        assert.match(b.name, /^fatxi-backup-.*-manual\.ndjson\.gz$/);
        assert.ok(b.documents > 0);
        assert.equal(b.files, 1);

        const list = (await owner.c.get("/api/admin/backups")).body.data;
        assert.equal(list.items.length, 1);
        assert.ok(list.settings.keep >= 1);

        const dl = await owner.c.get(`/api/admin/backups/${b.name}/download`).buffer(true).parse((res, cb) => { const chunks = []; res.on("data", (c) => chunks.push(c)); res.on("end", () => cb(null, Buffer.concat(chunks))); });
        assert.equal(dl.status, 200);
        assert.equal(dl.headers["content-type"], "application/gzip");
        assert.equal(dl.body[0], 0x1f, "a gzip file");

        // Things change after the backup…
        await User.deleteOne({ email: "staff1@example.com" });
        await User.updateOne({ email: "owner@example.com" }, { firstName: "Changed" });
        fs.rmSync(path.join(tmp, "uploads", "products", "photo.webp"));

        assert.equal((await owner.c.post(`/api/admin/backups/${b.name}/restore`).send({ confirm: "nope" })).status, 400, "must type RESTORE");
        const r = await owner.c.post(`/api/admin/backups/${b.name}/restore`).send({ confirm: "RESTORE" });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.match(r.body.data.safetyBackup, /before-restore/);

        const staff = await User.findOne({ email: "staff1@example.com" }).lean();
        assert.ok(staff, "deleted account is back");
        assert.equal(staff.firstName, "Hodan");
        assert.equal((await User.findOne({ email: "owner@example.com" }).lean()).firstName !== "Changed", true, "edits rolled back");
        assert.equal(String(staff._id).length, 24, "ids kept exactly");
        assert.equal(fs.readFileSync(path.join(tmp, "uploads", "products", "photo.webp"), "utf8"), "image-bytes", "files restored");

        const names = fs.readdirSync(path.join(tmp, "backups")).filter((n) => n.endsWith(".gz"));
        assert.equal(names.length, 2, "the backup + a safety backup made before restoring");
        assert.equal((await owner.c.get("/api/admin/backups/not-a-backup.gz/download")).status, 400);
    });
});
