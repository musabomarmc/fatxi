import { env } from "../config/env.js";
import { ADMIN_ROLE, SUPER_ADMIN_ROLE } from "../config/permissions.js";
import { auditLabel } from "../core/registry.js";
import { AuditLog } from "../models/auditLog.model.js";
import { Session } from "../models/session.model.js";
import { User } from "../models/user.model.js";
import { listBackups, nextAutomaticAt } from "./backup.service.js";

/**
 * Security overview for administrators: accounts, sessions, sign-ins, lockouts, new devices, permission
 * changes, sensitive actions, suspicious patterns, backups and a configuration checklist. Read-only; every
 * figure comes from the users, sessions and security audit log collections.
 */

const DAY = 86_400_000;
const PERMISSION_ACTIONS = ["security.permissions.change", "products.staff.permissions", "admin.user.update", "admin.user.invite", "security.role-template.save", "security.role-template.delete"];
const SENSITIVE_ACTIONS = ["security.purge", "system.backup.restore", "system.backup.create", "system.backup.delete", "wallet.adjust", "wallet.refund", "payments.reverse", "suppliers.payment.reverse", "account.2fa.disable", "account.password.change", "account.delete"];

const who = (u) => (u ? { id: String(u._id), name: `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email, email: u.email, role: u.role } : null);
const entry = (a) => ({ id: String(a._id), action: a.action, label: auditLabel(a.action), success: a.success !== false, at: a.createdAt, ip: a.ip ?? null, device: a.device?.label ?? null, user: who(a.user), actor: a.actor && String(a.actor?._id ?? a.actor) !== String(a.user?._id ?? a.user) ? who(a.actor) : null, meta: a.meta ?? null });
const recent = (filter, limit = 8) => AuditLog.find(filter).sort({ createdAt: -1 }).limit(limit).populate("user", "firstName lastName email role").populate("actor", "firstName lastName email role").lean();

export async function securityOverview(now = new Date()) {
    const d1 = new Date(now - DAY);
    const d7 = new Date(now - 7 * DAY);
    const d14 = new Date(now - 14 * DAY);

    const [byRole, statuses, staffNo2fa, locked, activeSessions, sessionList, signIns, perDay, failedByIp, lockouts, reuse, newDevices, permissionChanges, sensitive, failedSignIns, failedReauth, backups, nextBackup] = await Promise.all([
        User.aggregate([{ $group: { _id: "$role", n: { $sum: 1 } } }]),
        User.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
        User.find({ role: { $in: [SUPER_ADMIN_ROLE, ADMIN_ROLE] }, status: "active", "twoFactor.enabled": { $ne: true } }).select("firstName lastName email role").lean(),
        User.find({ lockUntil: { $gt: now } }).select("firstName lastName email role +lockUntil").lean(),
        Session.countDocuments({ revokedAt: null, expiresAt: { $gt: now } }),
        Session.find({ revokedAt: null, expiresAt: { $gt: now } }).sort({ lastUsedAt: -1 }).limit(12).populate("user", "firstName lastName email role").lean(),
        AuditLog.aggregate([{ $match: { action: { $in: ["auth.login", "auth.login.failed"] }, createdAt: { $gte: d1 } } }, { $group: { _id: "$action", n: { $sum: 1 } } }]),
        AuditLog.aggregate([
            { $match: { action: { $in: ["auth.login", "auth.login.failed"] }, createdAt: { $gte: new Date(now - 13 * DAY - (now % DAY)) } } },
            { $group: { _id: { day: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, action: "$action" }, n: { $sum: 1 } } },
        ]),
        AuditLog.aggregate([{ $match: { action: "auth.login.failed", createdAt: { $gte: d1 } } }, { $group: { _id: "$ip", n: { $sum: 1 }, last: { $max: "$createdAt" }, users: { $addToSet: "$user" } } }, { $match: { n: { $gte: 5 } } }, { $sort: { n: -1 } }, { $limit: 10 }]),
        AuditLog.countDocuments({ action: "auth.lockout", createdAt: { $gte: d7 } }),
        recent({ action: "auth.refresh.reuse", createdAt: { $gte: d14 } }, 5),
        recent({ action: "auth.login.new_device", createdAt: { $gte: d14 } }),
        recent({ action: { $in: PERMISSION_ACTIONS } }),
        recent({ action: { $in: SENSITIVE_ACTIONS } }),
        recent({ action: "auth.login.failed", createdAt: { $gte: d7 } }),
        AuditLog.countDocuments({ action: "auth.reauth", success: false, createdAt: { $gte: d7 } }),
        listBackups(),
        nextAutomaticAt().catch(() => null),
    ]);

    const roles = Object.fromEntries(byRole.map((r) => [r._id, r.n]));
    const status = Object.fromEntries(statuses.map((r) => [r._id, r.n]));
    const logins = Object.fromEntries(signIns.map((r) => [r._id, r.n]));
    const days = [];
    for (let i = 13; i >= 0; i--) {
        const key = new Date(now - i * DAY).toISOString().slice(0, 10);
        const row = (a) => perDay.find((p) => p._id.day === key && p._id.action === a)?.n ?? 0;
        days.push({ day: key, success: row("auth.login"), failed: row("auth.login.failed") });
    }
    const lastBackup = backups[0] ?? null;
    const backupAgeHours = lastBackup ? (now - new Date(lastBackup.createdAt)) / 3_600_000 : null;

    // Suspicious patterns, most serious first.
    const alerts = [];
    for (const ip of failedByIp) alerts.push({ id: `ip-${ip._id}`, severity: ip.n >= 15 ? "danger" : "warning", kind: "failedFromIp", params: { ip: ip._id ?? "unknown", count: ip.n, accounts: ip.users.filter(Boolean).length }, at: ip.last });
    for (const r of reuse) alerts.push({ id: `reuse-${r._id}`, severity: "danger", kind: "tokenReuse", params: { user: who(r.user)?.email ?? "?" }, at: r.createdAt });
    for (const u of locked) alerts.push({ id: `lock-${u._id}`, severity: [SUPER_ADMIN_ROLE, ADMIN_ROLE].includes(u.role) ? "danger" : "warning", kind: "locked", params: { user: u.email, until: u.lockUntil }, at: now });
    for (const u of staffNo2fa) alerts.push({ id: `2fa-${u._id}`, severity: u.role === SUPER_ADMIN_ROLE ? "danger" : "warning", kind: "no2fa", params: { user: u.email, role: u.role }, at: now });
    if (failedReauth >= 3) alerts.push({ id: "reauth", severity: "warning", kind: "failedReauth", params: { count: failedReauth }, at: now });
    if (!lastBackup || backupAgeHours > 48) alerts.push({ id: "backup", severity: "warning", kind: "backupOld", params: { hours: backupAgeHours === null ? null : Math.round(backupAgeHours) }, at: now });

    const https = env.appUrl.startsWith("https://");
    const checks = [
        { id: "production", ok: env.isProd, level: "info" },
        { id: "https", ok: https, level: env.isProd ? "danger" : "info" },
        { id: "secureCookies", ok: env.isProd, level: env.isProd ? "danger" : "info" },
        { id: "jwtSecret", ok: (env.jwtSecret ?? "").length >= 32 && !/test-secret|change-me|changeme/i.test(env.jwtSecret ?? ""), level: "danger" },
        { id: "encryptionKey", ok: Boolean(process.env.ENCRYPTION_KEY) && process.env.ENCRYPTION_KEY !== env.jwtSecret, level: "warning" },
        { id: "database", ok: !env.useMemoryDb, level: "danger" },
        { id: "email", ok: Boolean(env.mail?.host || env.mail?.gmailLegacy), level: "warning" },
        { id: "superAdmin2fa", ok: env.security.superAdmin2fa, level: "danger" },
        { id: "adminsHave2fa", ok: staffNo2fa.length === 0, level: "warning" },
        { id: "newDeviceCheck", ok: env.security.newDeviceCheck, level: "warning" },
        { id: "idleTimeout", ok: env.security.idleMinutes <= 240, level: "info", params: { minutes: env.security.idleMinutes } },
        { id: "autoBackups", ok: env.backup.auto, level: "warning" },
        { id: "recentBackup", ok: backupAgeHours !== null && backupAgeHours <= 48, level: "warning" },
        { id: "registrationClosed", ok: !env.features.registration, level: "info" },
    ];
    const score = Math.round((checks.filter((c) => c.ok).length / checks.length) * 100);

    return {
        generatedAt: now,
        score,
        users: { total: Object.values(roles).reduce((a, b) => a + b, 0), byRole: roles, active: status.active ?? 0, suspended: status.suspended ?? 0, disabled: status.disabled ?? 0, staffWithout2fa: staffNo2fa.map(who) },
        sessions: { active: activeSessions, list: sessionList.map((s) => ({ id: String(s._id), user: who(s.user), device: s.device?.label ?? null, ip: s.ip ?? null, lastUsedAt: s.lastUsedAt, createdAt: s.createdAt, persistent: Boolean(s.persistent) })) },
        logins: { success24h: logins["auth.login"] ?? 0, failed24h: logins["auth.login.failed"] ?? 0, perDay: days, lockouts7d: lockouts },
        locked: locked.map((u) => ({ ...who(u), until: u.lockUntil })),
        alerts: alerts.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "danger" ? -1 : 1)),
        newDevices: newDevices.map(entry),
        permissionChanges: permissionChanges.map(entry),
        sensitiveActions: sensitive.map(entry),
        failedSignIns: failedSignIns.map(entry),
        backup: { last: lastBackup, ageHours: backupAgeHours === null ? null : Math.round(backupAgeHours), automatic: env.backup.auto, next: nextBackup },
        checks,
    };
}
