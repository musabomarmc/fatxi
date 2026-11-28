import mongoose from "mongoose";
import { deviceSchema } from "./session.model.js";
import { appendOnly } from "./appendOnly.js";

/** Append-only record of security-sensitive actions. */
const auditLogSchema = new mongoose.Schema(
    {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "users" }, // subject of the action
        actor: { type: mongoose.Schema.Types.ObjectId, ref: "users" }, // who performed it (differs for admin actions)
        action: { type: String, required: true }, // e.g. "auth.login", "account.password.change"
        success: { type: Boolean, default: true },
        ip: String,
        userAgent: String,
        device: deviceSchema,
        meta: { type: mongoose.Schema.Types.Mixed },
    },
    { timestamps: { createdAt: true, updatedAt: false } }
);

// Nobody can edit or delete entries through the application — not even administrators. Entries leave
// only through the one-year retention index below (MongoDB TTL, outside the application).
auditLogSchema.plugin(appendOnly, { name: "Security audit log" });
auditLogSchema.index({ user: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 365 });

export const AuditLog = mongoose.model("audit_logs", auditLogSchema);
