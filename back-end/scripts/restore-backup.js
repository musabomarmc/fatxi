/**
 * Restore a backup — e.g. on a new computer after copying a backup file onto it.
 *
 *   npm run restore-backup -- path/to/fatxi-backup-....ndjson.gz          (checks the file, asks nothing, changes nothing)
 *   npm run restore-backup -- path/to/fatxi-backup-....ndjson.gz --yes    (replaces the current data)
 *
 * Run it from the project root with the API stopped. A safety backup of the current data is made
 * first (unless the database is empty). Everyone signs in again afterwards.
 */
import path from "node:path";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "../config/db.js";
import { createBackup, restoreFromFile, verifyBackup } from "../services/backup.service.js";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const yes = args.includes("--yes");
if (!file) {
    console.error("\nUsage: npm run restore-backup -- <backup file> [--yes]\n");
    process.exit(1);
}
const full = path.resolve(file);

await connectDB();
try {
    const check = await verifyBackup(full);
    console.log(`\nBackup from ${check.meta.createdAt} (${check.meta.kind}) — ${check.docs} records, ${check.files} files. The file is complete.`);
    if (!yes) {
        console.log("Nothing was changed. Add --yes to replace the current data with this backup.\n");
    } else {
        const existing = await mongoose.connection.db.collection("users").countDocuments();
        if (existing) {
            const safety = await createBackup({ kind: "before-restore", by: "command line" });
            console.log(`Safety backup of the current data: ${safety.name}`);
        }
        const result = await restoreFromFile(full);
        console.log(`\n✔ Restored ${result.documents} records and ${result.files} files.\n`);
    }
} catch (err) {
    console.error(`\n✖ Restore failed: ${err.message}\n`);
    process.exitCode = 1;
} finally {
    await disconnectDB();
}
