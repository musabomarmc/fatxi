import { Router } from "express";
import bcrypt from "bcrypt";
import { z } from "zod";
import { sendMail } from "../config/mailer.js";
import { AuditLog } from "../models/auditLog.model.js";
import { Notification } from "../models/notification.model.js";
import { PushSubscription } from "../models/pushSubscription.model.js";
import { Session } from "../models/session.model.js";
import { User } from "../models/user.model.js";
import { requireAuth } from "../middleware/auth.js";
import { env } from "../config/env.js";
import { SUPER_ADMIN_ROLE } from "../config/permissions.js";
const mustKeepTwoFactor = (user) => env.security.superAdmin2fa && user.role === SUPER_ADMIN_ROLE;
import { limits } from "../middleware/security.js";
import { uploadSingle } from "../middleware/upload.js";
import { fields, validate } from "../middleware/validate.js";
import { auditLabel, isNotificationCategory, runHooks } from "../core/registry.js";
import { audit } from "../services/audit.service.js";
import { deleteFile, deleteFilesOwnedBy, saveImage } from "../services/file.service.js";
import { File } from "../models/file.model.js";
import { templates } from "../services/email.templates.js";
import { notifyLater } from "../services/notification.service.js";
import { clearAuthCookies, revokeAllSessions, revokeSession } from "../services/session.service.js";
import { consumeRecoveryCode, createRecoveryCodes, createSetup, verifyTotp } from "../services/twoFactor.service.js";
import { toPublicUser } from "../services/user.serializer.js";
import { AppError, badRequest, notFound } from "../utils/AppError.js";
import { hashPassword } from "../services/password.service.js";
import { checkCode, issueCode } from "../services/oneTimeCode.service.js";
import { OPTIONS } from "../../shared/preferences.js";
import { logger } from "../utils/logger.js";

const router = Router();
router.use(requireAuth);

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

async function assertPassword(userId, password) {
    const user = await User.findById(userId).select("+password");
    // No current password asked when there isn't one of their own yet (Google sign-up, or a starting password from staff).
    if (!user.passwordSet || user.mustChangePassword) return user;
    if (!password || !(await bcrypt.compare(password, user.password))) {
        throw new AppError(400, "WRONG_PASSWORD", "Your current password is incorrect.", { fields: { password: "Incorrect password", currentPassword: "Incorrect password" } });
    }
    return user;
}

/* ----------------------------------------------------------------------------------------- */
/* Profile                                                                                   */
/* ----------------------------------------------------------------------------------------- */

const optionalUrl = z
    .string()
    .trim()
    .max(200)
    .refine((v) => v === "" || /^https?:\/\/[^\s]+\.[^\s]+$/i.test(v), "Enter a full URL starting with https://");

router.patch(
    "/profile",
    validate({
        body: z
            .object({
                firstName: fields.name,
                lastName: fields.name,
                username: z
                    .string()
                    .trim()
                    .toLowerCase()
                    .regex(/^[a-z0-9_.]{3,30}$/, "3–30 characters: letters, numbers, dots and underscores")
                    .or(z.literal("").transform(() => null)),
                bio: z.string().trim().max(280),
                phone: z.string().trim().regex(/^[+()\d\s-]{0,30}$/, "Enter a valid phone number"),
                location: z.string().trim().max(80),
                website: optionalUrl,
            })
            .partial(),
    }),
    async (req, res) => {
        const updates = req.valid.body;
        if (updates.username && (await User.exists({ username: updates.username, _id: { $ne: req.user._id } }))) {
            throw new AppError(409, "USERNAME_TAKEN", "That username is taken.", { fields: { username: "That username is taken" } });
        }
        if (updates.username === null) updates.username = undefined;
        const user = await User.findByIdAndUpdate(req.user._id, { $set: updates }, { returnDocument: "after", runValidators: true });
        await audit(req, "account.profile.update", { meta: { fields: Object.keys(updates) } });
        ok(res, { user: toPublicUser(user) });
    }
);

router.post("/avatar", limits.write, uploadSingle({ maxBytes: 5 * 1024 * 1024 }), async (req, res) => {
    if (!req.file) throw badRequest("Choose an image to upload");
    const file = await saveImage(req.file.buffer, { owner: req.user._id, purpose: "avatar", width: 320, height: 320, visibility: "public" });
    const previous = req.user.avatarFile;
    req.user.avatarFile = file._id;
    await req.user.save();
    await deleteFile(previous);
    await audit(req, "account.avatar.update");
    ok(res, { user: toPublicUser(req.user) });
});

router.delete("/avatar", async (req, res) => {
    await deleteFile(req.user.avatarFile);
    req.user.avatarFile = null;
    await req.user.save();
    await audit(req, "account.avatar.remove");
    ok(res, { user: toPublicUser(req.user) });
});

/* ----------------------------------------------------------------------------------------- */
/* Preferences (deep-partial update)                                                         */
/* ----------------------------------------------------------------------------------------- */

const channel = z.object({ inApp: z.boolean(), email: z.boolean(), push: z.boolean() }).partial();
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
const isTimezone = (tz) => {
    try {
        new Intl.DateTimeFormat("en", { timeZone: tz });
        return true;
    } catch {
        return false;
    }
};

const preferencesSchema = z
    .object({
        theme: z.enum(OPTIONS.theme),
        accent: z.enum(OPTIONS.accent),
        density: z.enum(OPTIONS.density),
        motion: z.enum(OPTIONS.motion),
        sidebarCollapsed: z.boolean(),
        language: z.enum(OPTIONS.language),
        timezone: z.string().max(64).refine((v) => v === "auto" || isTimezone(v), "Unknown time zone"),
        resolvedTimezone: z.string().max(64).refine(isTimezone, "Unknown time zone"),
        dateFormat: z.enum(OPTIONS.dateFormat),
        timeFormat: z.enum(OPTIONS.timeFormat),
        weekStart: z.enum(OPTIONS.weekStart),
        notifications: z
            .object({
                inApp: z.boolean(),
                email: z.boolean(),
                push: z.boolean(),
                sound: z.boolean(),
                dnd: z.object({ enabled: z.boolean(), start: hhmm, end: hhmm }).partial(),
                // Any category registered by the core or a module (core/registry.js).
                categories: z.record(z.string().refine(isNotificationCategory, "Unknown notification category"), channel),
            })
            .partial(),
        privacy: z
            .object({ profileVisibility: z.enum(OPTIONS.profileVisibility), showEmail: z.boolean(), activityStatus: z.boolean() })
            .partial(),
        accessibility: z.object({ fontScale: z.enum(OPTIONS.fontScale), underlineLinks: z.boolean(), highContrast: z.boolean() }).partial(),
    })
    .partial()
    .strict();

/** Flatten { a: { b: 1 } } into { "preferences.a.b": 1 } so a partial update never wipes siblings. */
function toDotPaths(obj, prefix) {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
        const key = `${prefix}.${k}`;
        if (v && typeof v === "object" && !Array.isArray(v)) Object.assign(out, toDotPaths(v, key));
        else out[key] = v;
    }
    return out;
}

router.patch("/preferences", validate({ body: preferencesSchema }), async (req, res) => {
    const updates = toDotPaths(req.valid.body, "preferences");
    if (Object.keys(updates).length === 0) return ok(res, { user: toPublicUser(req.user) });
    const user = await User.findByIdAndUpdate(req.user._id, { $set: updates }, { returnDocument: "after", runValidators: true });
    // Only record meaningful changes, not the automatic timezone sync.
    if (!(Object.keys(updates).length === 1 && updates["preferences.resolvedTimezone"])) {
        await audit(req, "account.preferences.update", { meta: { keys: Object.keys(updates).map((k) => k.replace("preferences.", "")) } });
    }
    ok(res, { user: toPublicUser(user) });
});

/* ----------------------------------------------------------------------------------------- */
/* Password & email                                                                          */
/* ----------------------------------------------------------------------------------------- */

router.post(
    "/password",
    limits.sensitive,
    validate({ body: z.object({ currentPassword: z.string().max(128).optional(), newPassword: fields.password }) }),
    async (req, res) => {
        const { currentPassword, newPassword } = req.valid.body;
        const user = await assertPassword(req.user._id, currentPassword);
        if (user.passwordSet && (await bcrypt.compare(newPassword, user.password))) {
            throw new AppError(400, "SAME_PASSWORD", "Choose a password you haven't used here before.", { fields: { newPassword: "Must differ from your current password" } });
        }
        user.password = await hashPassword(newPassword);
        user.passwordSet = true;
        user.passwordChangedAt = new Date();
        user.mustChangePassword = false;
        await user.save();
        await revokeAllSessions(user._id, "password_change", req.sessionId);
        await audit(req, "account.password.change");
        notifyLater(user._id, {
            category: "security",
            level: "success",
            title: "Password changed",
            body: "Your password was changed and all other devices were signed out.",
            link: "/settings/security",
        });
        ok(res, { user: toPublicUser(user) });
    }
);

const EMAIL_CHANGE_MINUTES = 30;
const emailTaken = (email, userId) => User.exists({ email, _id: { $ne: userId } });

/**
 * Change email, step 1: verify the password, then send a code to the NEW address.
 * The current (verified) address stays active and keeps receiving mail until step 2.
 */
router.post(
    "/email",
    limits.sensitive,
    validate({ body: z.object({ email: fields.email, password: z.string().max(128).optional() }) }),
    async (req, res) => {
        const { email, password } = req.valid.body;
        await assertPassword(req.user._id, password);
        const user = await User.findById(req.user._id).select("+emailChange");
        if (email === user.email) throw badRequest("That's already your email address.");
        if (await emailTaken(email, user._id)) throw new AppError(409, "EMAIL_TAKEN", "That email is already in use.", { fields: { email: "Already in use" } });

        user.pendingEmail = email;
        const code = await issueCode(user, "emailChange", EMAIL_CHANGE_MINUTES);
        await audit(req, "account.email.change.request", { meta: { to: email } });
        sendMail({ to: email, ...templates.emailChangeCode(user.firstName, code) }).catch((err) => logger.warn("Email-change code failed", { err }));
        sendMail({
            to: user.email,
            ...templates.securityAlert("Email change requested", `Someone asked to change your account email to ${email}. Nothing changes unless the code sent to that address is entered.`),
        }).catch((err) => logger.warn("Email-change alert failed", { err }));
        ok(res, { user: toPublicUser(user) });
    }
);

/** Change email, step 2: confirm the code sent to the new address; only now is the email swapped. */
router.post("/email/confirm", limits.codeCheck, validate({ body: z.object({ code: fields.code6 }) }), async (req, res) => {
    const user = await User.findById(req.user._id).select("+emailChange");
    if (!user.pendingEmail) throw badRequest("There's no email change in progress.");
    if (!(await checkCode(user, "emailChange", req.valid.body.code))) {
        throw new AppError(400, "INVALID_CODE", "That code is invalid or has expired.", { fields: { code: "Invalid or expired code" } });
    }
    const newEmail = user.pendingEmail;
    if (await emailTaken(newEmail, user._id)) {
        user.pendingEmail = null;
        user.emailChange = undefined;
        await user.save();
        throw new AppError(409, "EMAIL_TAKEN", "That email was taken by another account in the meantime.");
    }
    const oldEmail = user.email;
    user.email = newEmail;
    user.emailVerified = true; // proven by the code
    user.emailVerifiedAt = new Date();
    user.pendingEmail = null;
    user.emailChange = undefined;
    await user.save();
    await audit(req, "account.email.change", { meta: { from: oldEmail, to: newEmail } });
    sendMail({ to: oldEmail, ...templates.securityAlert("Your email address was changed", `Your account email was changed from ${oldEmail} to ${newEmail}.`) }).catch((err) =>
        logger.warn("Email-change alert failed", { err })
    );
    notifyLater(user._id, { category: "security", title: "Email address changed", body: `Your account email is now ${newEmail}.`, link: "/settings/account" });
    ok(res, { user: toPublicUser(user) });
});

/** Abandon a pending email change. */
router.delete("/email/pending", async (req, res) => {
    const user = await User.findById(req.user._id).select("+emailChange");
    if (user.pendingEmail) {
        user.pendingEmail = null;
        user.emailChange = undefined;
        await user.save();
        await audit(req, "account.email.change.cancel");
    }
    ok(res, { user: toPublicUser(user) });
});

/* ----------------------------------------------------------------------------------------- */
/* Sessions & devices                                                                        */
/* ----------------------------------------------------------------------------------------- */

router.get("/sessions", async (req, res) => {
    const sessions = await Session.find({ user: req.user._id, revokedAt: null, expiresAt: { $gt: new Date() } }).sort({ lastUsedAt: -1 }).lean();
    ok(res, {
        sessions: sessions.map((s) => ({
            id: String(s._id),
            device: s.device,
            ip: s.ip,
            method: s.method,
            persistent: s.persistent,
            createdAt: s.createdAt,
            lastUsedAt: s.lastUsedAt,
            current: String(s._id) === req.sessionId,
        })),
    });
});

router.delete("/sessions/:id", validate({ params: z.object({ id: fields.objectId }) }), async (req, res) => {
    const result = await revokeSession({ _id: req.valid.params.id, user: req.user._id }, "user_revoked");
    if (!result.modifiedCount) throw notFound("Session not found");
    await audit(req, "session.revoke", { meta: { session: req.valid.params.id } });
    if (req.valid.params.id === req.sessionId) clearAuthCookies(res);
    ok(res, { revoked: true });
});

router.delete("/sessions", async (req, res) => {
    const result = await revokeAllSessions(req.user._id, "user_revoked_others", req.sessionId);
    await audit(req, "session.revoke.others", { meta: { count: result.modifiedCount } });
    ok(res, { revoked: result.modifiedCount });
});

/* ----------------------------------------------------------------------------------------- */
/* Activity, dashboard, export                                                               */
/* ----------------------------------------------------------------------------------------- */

const serializeActivity = (a) => ({
    id: String(a._id),
    action: a.action,
    label: auditLabel(a.action),
    success: a.success,
    device: a.device?.label ?? null,
    ip: a.ip,
    createdAt: a.createdAt,
});

router.get(
    "/activity",
    validate({
        query: z.object({
            type: z.enum(["all", "logins", "security"]).default("all"),
            page: z.coerce.number().int().min(1).max(500).default(1),
            limit: z.coerce.number().int().min(1).max(50).default(20),
        }),
    }),
    async (req, res) => {
        const { type, page, limit } = req.valid.query;
        const filter = { user: req.user._id };
        if (type === "logins") filter.action = { $in: ["auth.login", "auth.login.failed", "auth.login.locked"] };
        if (type === "security") filter.action = { $regex: /^(auth\.|account\.(password|email|2fa)|session\.)/ };
        const [items, total] = await Promise.all([
            AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            AuditLog.countDocuments(filter),
        ]);
        ok(res, { items: items.map(serializeActivity), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
    }
);

const dayKey = (d) => d.toISOString().slice(0, 10);

/** Account overview for the home page: security checklist, counts and recent activity. */
router.get("/overview", async (req, res) => {
    const userId = req.user._id;
    const user = await User.findById(userId).select("+twoFactor.recoveryCodes");
    const [unread, activeSessions, recent, failed7d] = await Promise.all([
        Notification.countDocuments({ user: userId, readAt: null }),
        Session.countDocuments({ user: userId, revokedAt: null, expiresAt: { $gt: new Date() } }),
        AuditLog.find({ user: userId }).sort({ createdAt: -1 }).limit(6).lean(),
        AuditLog.countDocuments({ user: userId, action: "auth.login.failed", createdAt: { $gte: new Date(Date.now() - 7 * 86400000) } }),
    ]);
    const passwordAgeDays = user.passwordChangedAt ? Math.floor((Date.now() - user.passwordChangedAt) / 86400000) : null;
    const checks = [
        { id: "email", label: "Verify your email address", passed: user.emailVerified, link: "/settings/account" },
        { id: "2fa", label: "Turn on two-factor authentication", passed: Boolean(user.twoFactor?.enabled), link: "/settings/security" },
        { id: "recovery", label: "Keep recovery codes available", passed: (user.twoFactor?.recoveryCodes?.length ?? 0) > 0, link: "/settings/security" },
        { id: "password", label: "Password changed in the last 6 months", passed: user.passwordSet && passwordAgeDays !== null && passwordAgeDays <= 180, link: "/settings/account" },
        { id: "failed", label: "No failed sign-ins this week", passed: failed7d === 0, link: "/settings/security" },
    ];
    ok(res, {
        unreadNotifications: unread,
        activeSessions,
        failedSignIns7d: failed7d,
        securityChecks: checks,
        securityScore: Math.round((checks.filter((c) => c.passed).length / checks.length) * 100),
        recentActivity: recent.map(serializeActivity),
    });
});

router.get("/export", limits.write, async (req, res) => {
    const userId = req.user._id;
    const [sessions, notifications, activity, files, extra] = await Promise.all([
        Session.find({ user: userId }).select("-tokenHash -previousTokenHash").lean(),
        Notification.find({ user: userId }).lean(),
        AuditLog.find({ user: userId }).sort({ createdAt: -1 }).lean(),
        File.find({ owner: userId }).select("-key").lean(),
        runHooks("exportData", userId), // modules contribute { sectionName: data }
    ]);
    await audit(req, "account.export");
    const payload = { exportedAt: new Date().toISOString(), profile: toPublicUser(req.user), sessions, notifications, activity, files, ...Object.assign({}, ...extra) };
    res.setHeader("Content-Disposition", `attachment; filename="account-export-${dayKey(new Date())}.json"`);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.send(JSON.stringify(payload, null, 2));
});

/* ----------------------------------------------------------------------------------------- */
/* Two-factor authentication                                                                 */
/* ----------------------------------------------------------------------------------------- */

router.post("/2fa/setup", limits.sensitive, async (req, res) => {
    if (req.user.twoFactor?.enabled) throw badRequest("Two-factor authentication is already enabled.");
    const setup = await createSetup(req.user.email);
    await User.updateOne({ _id: req.user._id }, { $set: { "twoFactor.pendingSecret": setup.encryptedSecret } });
    ok(res, { qrDataUrl: setup.qrDataUrl, secret: setup.secret, otpauthUrl: setup.otpauthUrl });
});

router.post("/2fa/enable", limits.codeCheck, validate({ body: z.object({ code: fields.code6 }) }), async (req, res) => {
    const user = await User.findById(req.user._id).select("+twoFactor.pendingSecret");
    if (user.twoFactor?.enabled) throw badRequest("Two-factor authentication is already enabled.");
    if (!user.twoFactor?.pendingSecret) throw badRequest("Start setup first.");
    const step = verifyTotp(user.twoFactor.pendingSecret, req.valid.body.code, { label: user.email });
    if (step === null) {
        throw new AppError(400, "INVALID_CODE", "That code didn't match. Make sure your device time is correct.", { fields: { code: "Invalid code" } });
    }
    const { codes, hashes } = createRecoveryCodes();
    user.twoFactor.secret = user.twoFactor.pendingSecret;
    user.twoFactor.pendingSecret = undefined;
    user.twoFactor.enabled = true;
    user.twoFactor.enabledAt = new Date();
    user.twoFactor.lastStep = step;
    user.twoFactor.recoveryCodes = hashes;
    await user.save();
    await audit(req, "account.2fa.enable");
    notifyLater(user._id, { category: "security", level: "success", title: "Two-factor authentication enabled", body: "Your account now requires a code from your authenticator app to sign in.", link: "/settings/security" });
    ok(res, { user: toPublicUser(user), recoveryCodes: codes });
});

router.post(
    "/2fa/disable",
    limits.codeCheck,
    validate({ body: z.object({ password: z.string().max(128).optional(), code: z.string().trim().min(6).max(12) }) }),
    async (req, res) => {
        if (mustKeepTwoFactor(req.user)) throw new AppError(403, "TWO_FACTOR_REQUIRED", "Super admin accounts must keep two-step verification on. Set up a new authenticator with “Regenerate” instead.");
        await assertPassword(req.user._id, req.valid.body.password);
        const user = await User.findById(req.user._id).select("+twoFactor.secret +twoFactor.recoveryCodes +twoFactor.lastStep");
        if (!user.twoFactor?.enabled) throw badRequest("Two-factor authentication is not enabled.");
        const valid =
            verifyTotp(user.twoFactor.secret, req.valid.body.code, { label: user.email, lastStep: user.twoFactor.lastStep ?? -1 }) !== null ||
            consumeRecoveryCode(user.twoFactor.recoveryCodes, req.valid.body.code);
        if (!valid) throw new AppError(400, "INVALID_CODE", "That code isn't valid.", { fields: { code: "Invalid code" } });
        user.twoFactor = { enabled: false };
        await user.save();
        await audit(req, "account.2fa.disable");
        notifyLater(user._id, { category: "security", level: "warning", title: "Two-factor authentication disabled", body: "Your account is now protected by your password only.", link: "/settings/security" });
        ok(res, { user: toPublicUser(user) });
    }
);

router.post("/2fa/recovery-codes", limits.sensitive, validate({ body: z.object({ password: z.string().max(128).optional() }) }), async (req, res) => {
    await assertPassword(req.user._id, req.valid.body.password);
    if (!req.user.twoFactor?.enabled) throw badRequest("Two-factor authentication is not enabled.");
    const { codes, hashes } = createRecoveryCodes();
    await User.updateOne({ _id: req.user._id }, { $set: { "twoFactor.recoveryCodes": hashes } });
    await audit(req, "account.2fa.recovery.regenerate");
    ok(res, { recoveryCodes: codes });
});

/* ----------------------------------------------------------------------------------------- */
/* Account deletion                                                                          */
/* ----------------------------------------------------------------------------------------- */

router.delete(
    "/",
    limits.sensitive,
    validate({ body: z.object({ password: z.string().max(128).optional(), confirmation: z.literal("DELETE", { error: 'Type "DELETE" to confirm' }) }) }),
    async (req, res) => {
        const user = await assertPassword(req.user._id, req.valid.body.password);
        if (user.role === "super_admin" && (await User.countDocuments({ role: "super_admin", status: "active" })) <= 1) {
            throw badRequest("You're the only super administrator. Make someone else super administrator (server CLI) before deleting your account.");
        }
        await audit(req, "account.delete");
        await Promise.all([
            Session.deleteMany({ user: user._id }),
            Notification.deleteMany({ user: user._id }),
            PushSubscription.deleteMany({ user: user._id }),
            deleteFilesOwnedBy(user._id),
            runHooks("userDeleted", user._id), // modules clean up or anonymize their data
        ]);
        await user.deleteOne();
        clearAuthCookies(res);
        ok(res, { deleted: true });
    }
);

export default router;
