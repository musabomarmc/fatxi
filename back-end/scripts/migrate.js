/**
 * Run pending database migrations (back-end/migrations/NNN-*.js).
 *
 *   npm run migrate            apply pending migrations
 *   npm run migrate -- --dry   list pending migrations without applying them
 *
 * The server also applies pending migrations at startup unless MIGRATE_ON_START=false.
 */
import { connectDB, disconnectDB } from "../config/db.js";
import { env } from "../config/env.js";
import { runMigrations } from "../migrations/runner.js";

if (!env.mongoUri) {
    console.error("MONGODB_URI is not set — there is no persistent database to migrate.");
    process.exit(1);
}
const dryRun = process.argv.includes("--dry");
await connectDB();
const names = await runMigrations({ dryRun });
console.log(names.length ? `${dryRun ? "Pending" : "Applied"}: ${names.join(", ")}` : "Database is up to date.");
await disconnectDB();
