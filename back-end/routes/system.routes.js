import { Router } from "express";
import { env } from "../config/env.js";
import { dbState } from "../config/db.js";
import { mailMode } from "../config/mailer.js";
import { enabledModules } from "../modules/index.js";

const router = Router();
const startedAt = Date.now();

/**
 * Public client configuration: feature flags, sign-in providers and enabled modules.
 * Only non-secret values belong here — this is readable by anyone.
 */
router.get("/config", (req, res) => {
    res.json({
        success: true,
        data: {
            appName: env.appName,
            features: {
                registration: env.features.registration,
                notifications: env.features.notifications,
                push: env.push.enabled,
                googleSignIn: Boolean(env.googleClientId),
            },
            google: env.googleClientId ? { clientId: env.googleClientId } : null,
            modules: enabledModules(),
        },
    });
});

/** Health/status for uptime monitors and the admin System page. */
router.get("/health", (req, res) => {
    const db = dbState();
    const up = db === "connected";
    res.status(up ? 200 : 503).json({
        success: up,
        data: {
            status: up ? "operational" : "degraded",
            uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
            time: new Date().toISOString(),
            services: {
                api: "operational",
                database: up ? "operational" : db,
                email: mailMode === "smtp" ? "operational" : mailMode === "console" ? "development" : "not_configured",
                realtime: env.features.notifications ? "operational" : "disabled",
                push: env.push.enabled ? "operational" : env.features.push ? "not_configured" : "disabled",
                storage: env.storageDriver,
            },
            modules: enabledModules(),
        },
    });
});

export default router;
