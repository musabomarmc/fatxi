import { AuditLog } from "../models/auditLog.model.js";
import { clientInfo, parseUserAgent } from "../utils/device.js";
import { logger } from "../utils/logger.js";

/**
 * Record a security-relevant action. Never throws — auditing must not break the request,
 * but failures are logged so they can be noticed.
 */
export async function audit(req, action, { user, actor, success = true, meta } = {}) {
    try {
        const { ip, userAgent } = clientInfo(req);
        const { browser, os, type, label } = parseUserAgent(userAgent);
        await AuditLog.create({
            user: user ?? req.user?._id,
            actor: actor ?? req.user?._id ?? user,
            action,
            success,
            ip,
            userAgent,
            device: { browser, os, type, label },
            meta,
        });
    } catch (err) {
        logger.error("Failed to write audit log", { action, err });
    }
}

// Labels live in the registry (core/defaults.js + modules).
export { auditLabel, registerAuditActions } from "../core/registry.js";
