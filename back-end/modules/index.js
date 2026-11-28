import fs from "node:fs";
import { env } from "../config/env.js";
import { registerAuditActions, registerHook, registerNotificationCategory, registerPermissions } from "../core/registry.js";
import { logger } from "../utils/logger.js";

/**
 * Optional modules. A module is a folder in back-end/modules/<id>/ whose index.js default-exports:
 *
 *   {
 *     id: "orders",
 *     routes: [{ path: "/orders", router }],            // mounted under /api
 *     permissions: { admin: ["orders:manage"] },        // merged into role permissions
 *     notificationCategories: [{ id, label, description, defaults }],
 *     auditActions: { "orders.refund": "Order refunded" },
 *     hooks: { exportData(userId), userDeleted(userId) },
 *   }
 *
 * Enable modules with MODULES=a,b in .env. The core never imports a module directly.
 */
const loaded = [];

export async function loadModules(ids = env.modules) {
    if (loaded.length) return loaded;
    for (const id of ids) {
        if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error(`Invalid module name "${id}"`);
        const entry = new URL(`./${id}/index.js`, import.meta.url);
        if (!fs.existsSync(entry)) throw new Error(`Module "${id}" is listed in MODULES but back-end/modules/${id}/index.js doesn't exist. Remove it from MODULES or add the module.`);
        const mod = (await import(entry.href)).default;
        if (mod?.id !== id) throw new Error(`back-end/modules/${id}/index.js must default-export a module definition with id "${id}"`);
        if (mod.permissions) registerPermissions(mod.permissions);
        for (const c of mod.notificationCategories ?? []) registerNotificationCategory(c);
        if (mod.auditActions) registerAuditActions(mod.auditActions);
        for (const [name, fn] of Object.entries(mod.hooks ?? {})) registerHook(name, fn);
        loaded.push(mod);
    }
    if (loaded.length && !env.isTest) logger.info(`Modules: ${loaded.map((m) => m.id).join(", ")}`);
    return loaded;
}

export const enabledModules = () => loaded.map((m) => m.id);
