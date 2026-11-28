import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import zlib from "node:zlib";
import { pipeline } from "node:stream/promises";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";

/**
 * Backups — a complete copy of the store in ONE compressed file:
 *   every database collection (products, stock, sales, customers, debts, suppliers, cash, users,
 *   history…) and every uploaded file (product images, avatars).
 *
 * Format: gzip'd newline-delimited JSON, so huge stores never need to fit in memory.
 *   {"type":"meta", version, app, createdAt, kind}
 *   {"type":"doc", "c": collection, "d": <Extended JSON document>}   (types like ObjectId/Date kept exactly)
 *   {"type":"file", "p": relative path, "b": base64 bytes}
 *   {"type":"end", collections: {name: count}, files: n}           (a file without it is incomplete)
 * A small "<name>.meta.json" next to each backup describes it without opening it.
 */

const { EJSON } = mongoose.mongo.BSON;
const FORMAT_VERSION = 1;
const NAME_RE = /^fatxi-backup-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}-(manual|automatic|before-restore)\.ndjson\.gz$/;
export const KINDS = ["manual", "automatic", "before-restore"];

export const backupDir = () => path.resolve(env.backup.dir);
const uploadRoot = () => path.resolve(env.uploadDir);
let busy = null; // one backup/restore at a time

export const isValidName = (name) => NAME_RE.test(String(name ?? ""));
const fullPath = (name) => {
    if (!isValidName(name)) throw Object.assign(new Error("Invalid backup name"), { status: 400 });
    return path.join(backupDir(), name);
};
const stamp = (d = new Date()) => {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
};

async function* walk(dir, base = dir) {
    let entries = [];
    try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) yield* walk(full, base);
        else if (e.isFile()) yield { full, rel: path.relative(base, full).split(path.sep).join("/") };
    }
}

/** Write a line to a stream, waiting when it's full. */
const writeLine = (stream, obj) => (stream.write(JSON.stringify(obj) + "\n") ? Promise.resolve() : new Promise((r) => stream.once("drain", r)));

/**
 * Create a backup. @param {{ kind?: "manual"|"automatic"|"before-restore", by?: string }} options
 * @returns the backup's description (meta)
 */
export async function createBackup({ kind = "manual", by = "system" } = {}) {
    if (busy) throw Object.assign(new Error(`A ${busy} is already running. Try again in a moment.`), { status: 409, code: "BACKUP_BUSY" });
    busy = "backup";
    const started = Date.now();
    const createdAt = new Date();
    const name = `fatxi-backup-${stamp(createdAt)}-${kind}.ndjson.gz`;
    const dir = backupDir();
    await fsp.mkdir(dir, { recursive: true });
    const target = path.join(dir, name);
    const partial = `${target}.partial`;
    try {
        const gzip = zlib.createGzip({ level: 6 });
        const out = fs.createWriteStream(partial);
        const done = pipeline(gzip, out);
        const db = mongoose.connection.db;
        const collections = {};
        await writeLine(gzip, { type: "meta", version: FORMAT_VERSION, app: env.appName, database: db.databaseName, createdAt: createdAt.toISOString(), kind, by });
        const list = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith("system.")).sort();
        for (const c of list) {
            let n = 0;
            for await (const doc of db.collection(c).find({})) {
                await writeLine(gzip, { type: "doc", c, d: EJSON.serialize(doc, { relaxed: false }) });
                n++;
            }
            collections[c] = n;
        }
        let files = 0;
        let fileBytes = 0;
        for await (const f of walk(uploadRoot())) {
            const buf = await fsp.readFile(f.full);
            await writeLine(gzip, { type: "file", p: f.rel, b: buf.toString("base64") });
            files++;
            fileBytes += buf.length;
        }
        await writeLine(gzip, { type: "end", collections, files });
        gzip.end();
        await done;
        await fsp.rename(partial, target);
        const { size } = await fsp.stat(target);
        const meta = { name, kind, createdAt: createdAt.toISOString(), by, sizeBytes: size, collections, documents: Object.values(collections).reduce((a, b) => a + b, 0), files, fileBytes, durationMs: Date.now() - started };
        await fsp.writeFile(`${target}.meta.json`, JSON.stringify(meta, null, 2));
        logger.info(`Backup created: ${name} (${(size / 1024 / 1024).toFixed(2)} MB, ${meta.documents} records, ${files} files)`);
        return meta;
    } catch (err) {
        await fsp.rm(partial, { force: true }).catch(() => {});
        throw err;
    } finally {
        busy = null;
    }
}

/** All backups, newest first. */
export async function listBackups() {
    let names = [];
    try {
        names = (await fsp.readdir(backupDir())).filter(isValidName);
    } catch {
        return [];
    }
    const out = [];
    for (const name of names) {
        const full = path.join(backupDir(), name);
        let meta = null;
        try {
            meta = JSON.parse(await fsp.readFile(`${full}.meta.json`, "utf8"));
        } catch {
            const st = await fsp.stat(full).catch(() => null);
            if (!st) continue;
            meta = { name, kind: name.match(NAME_RE)[1], createdAt: st.mtime.toISOString(), sizeBytes: st.size };
        }
        out.push(meta);
    }
    return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function deleteBackup(name) {
    const full = fullPath(name);
    await fsp.rm(full);
    await fsp.rm(`${full}.meta.json`, { force: true });
}

export const backupStream = (name) => fs.createReadStream(fullPath(name));
export async function backupExists(name) {
    return Boolean(await fsp.stat(fullPath(name)).catch(() => null));
}

/** Read every line of a backup file. */
async function* readLines(file) {
    const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
    for await (const line of rl) if (line) yield JSON.parse(line);
}

/** Check a backup is complete and readable before anything is changed. */
export async function verifyBackup(file) {
    let meta = null;
    let end = null;
    let docs = 0;
    let files = 0;
    for await (const row of readLines(file)) {
        if (!meta) {
            if (row.type !== "meta") throw new Error("This is not a Fatxi Store backup file.");
            if (row.version > FORMAT_VERSION) throw new Error("This backup was made by a newer version of the app.");
            meta = row;
        } else if (row.type === "doc") docs++;
        else if (row.type === "file") files++;
        else if (row.type === "end") end = row;
    }
    if (!meta || !end) throw new Error("The backup file is incomplete or damaged.");
    return { meta, end, docs, files };
}

/**
 * Replace the current data with a backup's. Collections in the backup are emptied and refilled
 * (indexes kept); uploaded files are written back. Collections the backup doesn't have are left alone.
 * @param {string} file absolute path of the backup file
 */
export async function restoreFromFile(file) {
    if (busy) throw Object.assign(new Error(`A ${busy} is already running. Try again in a moment.`), { status: 409, code: "BACKUP_BUSY" });
    busy = "restore";
    const started = Date.now();
    try {
        const check = await verifyBackup(file);
        const db = mongoose.connection.db;
        const cleared = new Set();
        const batch = new Map();
        const flush = async (c) => {
            const docs = batch.get(c);
            if (docs?.length) await db.collection(c).insertMany(docs, { ordered: false });
            batch.set(c, []);
        };
        let files = 0;
        await fsp.mkdir(uploadRoot(), { recursive: true });
        for await (const row of readLines(file)) {
            if (row.type === "doc") {
                if (!cleared.has(row.c)) {
                    await db.collection(row.c).deleteMany({});
                    cleared.add(row.c);
                    batch.set(row.c, []);
                }
                batch.get(row.c).push(EJSON.deserialize(row.d, { relaxed: false }));
                if (batch.get(row.c).length >= 500) await flush(row.c);
            } else if (row.type === "file") {
                const dest = path.resolve(uploadRoot(), row.p);
                if (!dest.startsWith(uploadRoot() + path.sep)) continue; // never write outside the uploads folder
                await fsp.mkdir(path.dirname(dest), { recursive: true });
                await fsp.writeFile(dest, Buffer.from(row.b, "base64"));
                files++;
            }
        }
        for (const c of batch.keys()) await flush(c);
        // Collections that were empty when backed up are emptied too.
        for (const [c, n] of Object.entries(check.end.collections)) if (n === 0 && !cleared.has(c)) await db.collection(c).deleteMany({});
        const result = { restoredFrom: check.meta.createdAt, collections: Object.keys(check.end.collections).length, documents: check.docs, files, durationMs: Date.now() - started };
        logger.warn(`Backup restored from ${path.basename(file)}: ${result.documents} records, ${files} files`);
        return result;
    } finally {
        busy = null;
    }
}

/** Delete the oldest automatic backups beyond BACKUP_KEEP (manual ones are never auto-deleted). */
export async function pruneAutomatic(keep = env.backup.keep) {
    const auto = (await listBackups()).filter((b) => b.kind === "automatic");
    for (const old of auto.slice(keep)) await deleteBackup(old.name).catch(() => {});
}

export const backupStatus = () => busy;

/** One automatic backup every 24 hours while the server runs (checked hourly). */
export function startBackupScheduler() {
    if (!env.backup.auto || env.isTest) return;
    const check = async () => {
        try {
            const last = (await listBackups()).find((b) => b.kind === "automatic");
            if (last && Date.now() - new Date(last.createdAt).getTime() < 24 * 3_600_000) return;
            await createBackup({ kind: "automatic" });
            await pruneAutomatic();
        } catch (err) {
            if (err.code !== "BACKUP_BUSY") logger.error("Automatic backup failed", { err });
        }
    };
    setTimeout(check, 60_000).unref();
    setInterval(check, 3_600_000).unref();
}

/** When the next automatic backup is due (for the System page). */
export async function nextAutomaticAt() {
    if (!env.backup.auto) return null;
    const last = (await listBackups()).find((b) => b.kind === "automatic");
    return last ? new Date(new Date(last.createdAt).getTime() + 24 * 3_600_000).toISOString() : new Date(Date.now() + 60_000).toISOString();
}
