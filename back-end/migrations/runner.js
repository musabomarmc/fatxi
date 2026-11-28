// @ts-check
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { logger } from "../utils/logger.js";

/**
 * Minimal, dependency-free migration runner.
 *
 * Migrations are files named NNN-description.js in this folder, run once each in name order:
 *
 *   export const description = "What this changes";
 *   export async function up(db) { await db.collection("users").updateMany(...) }
 *
 * `db` is the native MongoDB driver Db (use it rather than Mongoose models, so old migrations
 * keep working when models change). Applied names are recorded in the "migrations" collection.
 * A unique index on the name makes concurrent starts safe: only one instance can claim a migration.
 */
const DIR = path.dirname(fileURLToPath(import.meta.url));

export async function runMigrations({ dryRun = false } = {}) {
    const db = mongoose.connection.db;
    if (!db) throw new Error("Connect to the database before running migrations");
    const col = db.collection("migrations");
    await col.createIndex({ name: 1 }, { unique: true });
    const applied = new Set((await col.find({}, { projection: { name: 1 } }).toArray()).map((m) => m.name));
    const files = fs.readdirSync(DIR).filter((f) => /^\d{3}-[\w-]+\.js$/.test(f)).sort();
    const pending = files.filter((f) => !applied.has(f));
    if (dryRun) return pending;

    for (const name of pending) {
        try {
            await col.insertOne({ name, startedAt: new Date(), status: "running" });
        } catch (err) {
            if (/** @type {{ code?: number }} */ (err).code === 11000) continue; // another instance claimed it
            throw err;
        }
        const mod = await import(pathToFileURL(path.join(DIR, name)).href);
        try {
            const result = await mod.up(db);
            await col.updateOne({ name }, { $set: { status: "done", finishedAt: new Date(), result: result ?? null } });
            logger.info(`Migration applied: ${name}${mod.description ? ` — ${mod.description}` : ""}`);
        } catch (err) {
            await col.deleteOne({ name }); // allow a retry after the bug is fixed
            throw new Error(`Migration ${name} failed: ${/** @type {Error} */ (err).message}`);
        }
    }
    return pending;
}
