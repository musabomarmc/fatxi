import path from "node:path";
import express from "express";
import compression from "compression";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import "./core/defaults.js";
import { csrfProtection, limits, permissionsPolicy, requestId, securityHeaders } from "./middleware/security.js";
import { errorHandler, notFoundApi } from "./middleware/error.js";
import { loadModules } from "./modules/index.js";
import authRoutes from "./routes/auth.routes.js";
import meRoutes from "./routes/me.routes.js";
import notificationRoutes from "./routes/notifications.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import backupRoutes from "./routes/backup.routes.js";
import fileRoutes from "./routes/files.routes.js";
import userRoutes from "./routes/users.routes.js";
import systemRoutes from "./routes/system.routes.js";
import { logger } from "./utils/logger.js";

/** Build the Express app without starting a listener (tests mount it directly). */
export async function createApp() {
    const modules = await loadModules();
    const app = express();
    app.disable("x-powered-by");
    if (env.trustProxy) app.set("trust proxy", /^\d+$/.test(env.trustProxy) ? Number(env.trustProxy) : env.trustProxy);

    app.use(requestId);
    app.use(securityHeaders);
    app.use(permissionsPolicy);
    // Never compress the SSE stream — it would buffer events.
    app.use(compression({ filter: (req, res) => !String(res.getHeader("Content-Type") || "").includes("text/event-stream") && compression.filter(req, res) }));

    if (!env.isTest) {
        app.use((req, res, next) => {
            const start = process.hrtime.bigint();
            res.on("finish", () => {
                if (!req.originalUrl.startsWith("/api")) return;
                const ms = Number(process.hrtime.bigint() - start) / 1e6;
                logger.debug(`${req.method} ${req.originalUrl.split("?")[0]} ${res.statusCode} ${ms.toFixed(0)}ms`);
            });
            next();
        });
    }

    const api = express.Router();
    api.use(express.json({ limit: "100kb" }));
    api.use(cookieParser());
    api.use(limits.api);
    api.use(csrfProtection);
    api.use((req, res, next) => {
        res.setHeader("Cache-Control", "no-store"); // routes that serve cacheable content override this
        next();
    });

    // Core
    api.use("/", systemRoutes);
    api.use("/auth", authRoutes);
    api.use("/me", meRoutes);
    api.use("/files", fileRoutes);
    api.use("/users", userRoutes);
    api.use("/admin/backups", backupRoutes);
    api.use("/admin", adminRoutes);
    if (env.features.notifications) api.use("/notifications", notificationRoutes);

    // Optional modules
    for (const mod of modules) for (const r of mod.routes ?? []) api.use(r.path, r.router);

    api.use(notFoundApi);
    app.use("/api", api);

    // Production: serve the built SPA from the same origin (first-party cookies, no CORS needed).
    if (env.isProd) {
        const dist = path.resolve("front-end", "dist");
        app.use(
            express.static(dist, {
                index: false,
                setHeaders: (res, file) => {
                    if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
                    else res.setHeader("Cache-Control", "no-cache");
                },
            })
        );
        app.get(/.*/, (req, res) => {
            res.setHeader("Cache-Control", "no-cache");
            res.sendFile(path.join(dist, "index.html"));
        });
    }

    app.use(errorHandler);
    return app;
}
