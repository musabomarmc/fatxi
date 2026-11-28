import { env } from "./config/env.js";
import { connectDB, disconnectDB } from "./config/db.js";
import { mailMode } from "./config/mailer.js";
import { createApp } from "./app.js";
import { runMigrations } from "./migrations/runner.js";
import { startBackupScheduler } from "./services/backup.service.js";
import { logger } from "./utils/logger.js";

async function main() {
    // Connect before accepting traffic so the first requests never hit an unready database.
    await connectDB();
    if (env.migrateOnStart) await runMigrations();
    const app = await createApp();
    startBackupScheduler();
    const server = app.listen(env.port, () => {
        logger.info(`API listening on http://localhost:${env.port} (${env.nodeEnv})`);
        if (mailMode === "console") logger.warn("Email is not configured — emails are printed to this console instead of being sent.");
        if (mailMode === "disabled") logger.warn("Email is not configured — password reset and verification emails cannot be sent.");
        if (!env.push.enabled) logger.warn("VAPID keys missing — device push notifications are disabled (run `npm run setup`).");
    });

    const shutdown = (signal) => {
        logger.info(`${signal} received, shutting down…`);
        server.close(async () => {
            await disconnectDB();
            process.exit(0);
        });
        // Open SSE connections would otherwise keep the server alive.
        server.closeAllConnections?.();
        setTimeout(() => process.exit(1), 10_000).unref();
    };
    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
    logger.error("Failed to start server", { err });
    process.exit(1);
});
