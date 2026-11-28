/**
 * Make a full backup now (database + uploaded files), e.g. before an update or from a scheduled task.
 *
 *   npm run backup
 *
 * Run it from the project root. The file is saved in BACKUP_DIR (default: ./backups).
 * Copy backups to another place too (USB drive, cloud folder) — a backup on the same computer
 * doesn't help if that computer is lost.
 */
import { connectDB, disconnectDB } from "../config/db.js";
import { createBackup } from "../services/backup.service.js";

await connectDB();
try {
    const meta = await createBackup({ kind: "manual", by: "command line" });
    console.log(`\n✔ Backup saved: ${meta.name}`);
    console.log(`  ${meta.documents} records · ${meta.files} files · ${(meta.sizeBytes / 1024 / 1024).toFixed(2)} MB\n`);
} catch (err) {
    console.error(`\n✖ Backup failed: ${err.message}\n`);
    process.exitCode = 1;
} finally {
    await disconnectDB();
}
