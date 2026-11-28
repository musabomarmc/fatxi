import { Router } from "express";
import { burnTime, hashPassword, needsRehash, verifyPassword } from "../services/password.service.js";
import jwt from "jsonwebtoken";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { env } from "../config/env.js";
import { sendMail } from "../config/mailer.js";
import { User } from "../models/user.model.js";
import { Session } from "../models/session.model.js";
import { AuditLog } from "../models/auditLog.model.js";
import { requireAuth } from "../middleware/auth.js";
import { issueCsrfToken, limits } from "../middleware/security.js";
import { fields, validate } from "../middleware/validate.js";
import { audit } from "../services/audit.service.js";
import { templates } from "../services/email.templates.js";
import { notifyLater } from "../services/notification.service.js";
import { clearAuthCookies, COOKIE, revokeAllSessions, revokeSession, rotateSession, startSession, verifyAccess } from "../services/session.service.js";
import { consumeRecoveryCode, verifyTotp } from "../services/twoFactor.service.js";
import { checkCode, issueCode } from "../services/oneTimeCode.service.js";
import { toPublicUser } from "../services/user.serializer.js";
import { checkAccountToken } from "../services/accountToken.service.js";
import { invitationPending, sendVerificationEmail } from "../services/account.service.js";
import { DEFAULT_ROLE, ADMIN_ROLE, SUPER_ADMIN_ROLE } from "../config/permissions.js";
import { AppError, unauthorized } from "../utils/AppError.js";
import { randomToken, sha256 } from "../utils/crypto.js";
import { parseUserAgent } from "../utils/device.js";
import { logger } from "../utils/logger.js";

const router = Router();

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const RESET_CODE_MINUTES = 10;

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const VERIFY_MESSAGE = (email) => `We've sent a verification link to ${email}. Open it to activate your account, then sign in.`;

/** Account status gate shared by every sign-in path (password, 2FA, Google). */
function assertCanSignIn(user) {
    if (user.status === "suspended") throw new AppError(403, "ACCOUNT_SUSPENDED", "This account has been suspended. Please contact an administrator.");
    if (user.status !== "active") throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled. Please contact an administrator.");
}

/* ----------------------------------------------------------------------------------------- */
/* Shared helpers                                                                            */
/* ----------------------------------------------------------------------------------------- */

/* Trusted devices: a random value in a long-lived httpOnly cookie; only its SHA-256 is stored on the user. */
const DEVICE_COOKIE = "device_id";
const deviceCookie = { httpOnly: true, secure: env.isProd, sameSite: "lax", path: "/api/auth", maxAge: 400 * 24 * 60 * 60 * 1000 };
const deviceValue = (req) => {
    const v = req.cookies?.[DEVICE_COOKIE];
    return typeof v === "string" && /^[\w-]{20,100}$/.test(v) ? v : null;
};

/** Has this account signed in from this device before? */
async function isTrustedDevice(req, user) {
    const u = await User.findById(user._id).select("+trustedDevices").lean();
    const list = u?.trustedDevices ?? [];
    const value = deviceValue(req);
    if (value && list.some((d) => d.hash === sha256(value))) return true;
    // Accounts from before device trust existed: a browser/OS that already signed in counts, once.
    if (!list.length) {
        const label = parseUserAgent(req.get("user-agent")).label;
        return Boolean(await AuditLog.exists({ user: user._id, action: "auth.login", success: true, "device.label": label }));
    }
    return false;
}

/** Remember this device for the account (keeps the 20 most recent). */
async function trustDevice(req, res, user) {
    const value = deviceValue(req) ?? randomToken(32);
    res.cookie(DEVICE_COOKIE, value, deviceCookie);
    const hash = sha256(value);
    const now = new Date();
    const label = parseUserAgent(req.get("user-agent")).label;
    const r = await User.updateOne({ _id: user._id, "trustedDevices.hash": hash }, { $set: { "trustedDevices.$.lastUsedAt": now, "trustedDevices.$.label": label } });
    if (!r.matchedCount) await User.updateOne({ _id: user._id }, { $push: { trustedDevices: { $each: [{ hash, label, addedAt: now, lastUsedAt: now }], $slice: -20 } } });
}

/** Important security events also reach the super admins (in-app + their security channels). */
async function alertSuperAdmins(title, body, { except } = {}) {
    try {
        const admins = await User.find({ role: SUPER_ADMIN_ROLE, status: "active", ...(except ? { _id: { $ne: except } } : {}) }).select("_id").lean();
        for (const a of admins) notifyLater(a._id, { category: "security", level: "danger", title, body, link: "/admin/security" });
    } catch (err) {
        logger.warn("Super admin alert failed", { err });
    }
}

const maskEmail = (email) => {
    const [name, domain] = String(email).split("@");
    return `${name.slice(0, 2)}${"•".repeat(Math.max(name.length - 2, 1))}@${domain}`;
};

/** Count a failed password / code against the account lockout (shared by every sign-in step). */
async function countFailure(user, reason) {
    user.failedLogins = (user.failedLogins || 0) + 1;
    let locked = false;
    if (user.failedLogins >= MAX_FAILED_LOGINS) {
        user.lockUntil = new Date(Date.now() + LOCK_MINUTES * 60 * 1000);
        user.failedLogins = 0;
        locked = true;
        notifyLater(user._id, {
            category: "security",
            level: "danger",
            title: "Account temporarily locked",
            body: `We blocked sign-ins for ${LOCK_MINUTES} minutes after ${MAX_FAILED_LOGINS} failed attempts.`,
            link: "/settings/security",
        });
        if ([ADMIN_ROLE, SUPER_ADMIN_ROLE].includes(user.role)) alertSuperAdmins("Administrator account locked", `${user.email} was locked for ${LOCK_MINUTES} minutes after ${MAX_FAILED_LOGINS} failed attempts (${reason}).`, { except: user._id });
    }
    await user.save();
    return locked;
}

async function completeLogin(req, res, user, { remember, method, newDevice, verifiedBy }) {
    const device = parseUserAgent(req.get("user-agent"));
    const isNew = newDevice ?? !(await isTrustedDevice(req, user));
    const hasPriorLogins = Boolean(user.lastLoginAt);

    await startSession(req, res, user, { remember, method });
    await trustDevice(req, res, user);
    user.lastLoginAt = new Date();
    user.failedLogins = 0;
    user.lockUntil = null;
    await user.save();
    await audit(req, "auth.login", { user: user._id, meta: { method, ...(hasPriorLogins && isNew ? { newDevice: true, verifiedBy: verifiedBy ?? null } : {}) } });

    if (hasPriorLogins && isNew) {
        await audit(req, "auth.login.new_device", { user: user._id, meta: { device: device.label, verifiedBy: verifiedBy ?? null } });
        notifyLater(user._id, {
            category: "security",
            level: "warning",
            title: "New sign-in to your account",
            body: `${device.label} signed in${verifiedBy ? ` (confirmed with ${verifiedBy === "email" ? "an emailed code" : "your 2FA code"})` : ""}. If this wasn't you, secure your account now.`,
            link: "/settings/security",
        });
    }
    return toPublicUser(user);
}

function issueDeviceChallenge(user, remember, method) {
    return jwt.sign({ sub: String(user._id), typ: "device", remember: Boolean(remember), method }, env.jwtSecret, { expiresIn: "10m", algorithm: "HS256" });
}

function issueTwoFactorChallenge(user, remember, method) {
    return jwt.sign({ sub: String(user._id), typ: "2fa", remember: Boolean(remember), method }, env.jwtSecret, {
        expiresIn: "5m",
        algorithm: "HS256",
    });
}

/* ----------------------------------------------------------------------------------------- */
/* CSRF bootstrap                                                                            */
/* ----------------------------------------------------------------------------------------- */

router.get("/csrf", (req, res) => ok(res, { csrfToken: issueCsrfToken(req, res) }));


/* ----------------------------------------------------------------------------------------- */
/* Registration & login                                                                      */
/* ----------------------------------------------------------------------------------------- */

router.post(
    "/register",
    limits.auth,
    validate({
        body: z.object({
            firstName: fields.name,
            lastName: fields.name,
            email: fields.email,
            password: fields.password,
            acceptTerms: z.literal(true, { error: "You must accept the terms to continue" }),
        }),
    }),
    async (req, res) => {
        if (!env.features.registration) throw new AppError(403, "REGISTRATION_CLOSED", "New sign-ups are currently closed.");
        const { firstName, lastName, email, password } = req.valid.body;
        // Same answer whether or not the email is registered (no account enumeration). The owner of an
        // existing account gets a notice instead of a second account.
        const existing = await User.findOne({ email });
        if (existing) {
            await audit(req, "auth.register.duplicate", { user: existing._id, success: false });
            sendMail({ to: email, ...templates.accountExists(existing.firstName) }).catch((err) => logger.warn("Duplicate-registration notice failed", { err }));
        } else {
            // Role and permissions are never accepted from the client: public sign-up is always a customer.
            const user = await User.create({ firstName, lastName, email, role: DEFAULT_ROLE, permissions: [], password: await hashPassword(password), passwordChangedAt: new Date() });
            await audit(req, "auth.register", { user: user._id });
            await sendVerificationEmail(user, { force: true }).catch((err) => logger.warn("Verification email failed", { err }));
        }
        // No session is created: the account can't be used until the email is verified.
        ok(res, { verificationRequired: true, email, message: VERIFY_MESSAGE(email) }, 202);
    }
);

router.post(
    "/login",
    limits.auth,
    validate({ body: z.object({ email: fields.email, password: fields.anyPassword, remember: z.boolean().optional().default(false) }) }),
    async (req, res) => {
        const { email, password, remember } = req.valid.body;
        const user = await User.findOne({ email }).select("+password +failedLogins +lockUntil");
        const invalid = () => new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");

        if (!user) {
            await burnTime(password);
            await audit(req, "auth.login.failed", { success: false, meta: { reason: "unknown_email" } });
            throw invalid();
        }
        if (user.lockUntil && user.lockUntil > new Date()) {
            await audit(req, "auth.login.locked", { user: user._id, success: false });
            const mins = Math.ceil((user.lockUntil - Date.now()) / 60000);
            throw new AppError(423, "ACCOUNT_LOCKED", `Too many failed attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}, or reset your password.`);
        }
        if (!(await verifyPassword(password, user.password))) {
            const locked = await countFailure(user, "wrong password");
            await audit(req, "auth.login.failed", { user: user._id, success: false, meta: { reason: "bad_password" } });
            if (locked) await audit(req, "auth.lockout", { user: user._id, success: false, meta: { reason: "bad_password" } });
            throw invalid();
        }
        // The password was right, so these answers don't leak anything to someone guessing emails.
        assertCanSignIn(user);
        if (!user.emailVerified) {
            user.failedLogins = 0;
            await user.save();
            await audit(req, "auth.login.unverified", { user: user._id, success: false });
            // No session, and no automatic email (the user can ask for one with "resend").
            throw new AppError(403, "EMAIL_NOT_VERIFIED", "Please verify your email address before signing in. Check your inbox for the link, or send a new one.", { email: user.email });
        }

        // Transparently upgrade hashes created with a weaker cost (e.g. the original project's cost of 10).
        if (needsRehash(user.password)) user.password = await hashPassword(password);

        if (user.twoFactor?.enabled) {
            user.failedLogins = 0;
            await user.save();
            return ok(res, { twoFactorRequired: true, challenge: issueTwoFactorChallenge(user, remember, "password") });
        }
        // A device this account never used: confirm with a code sent to the account's email first.
        if (env.security.newDeviceCheck && user.lastLoginAt && !(await isTrustedDevice(req, user))) {
            user.failedLogins = 0;
            const label = parseUserAgent(req.get("user-agent")).label;
            const code = await issueCode(user, "deviceCode", 10);
            sendMail({ to: user.email, ...templates.newDeviceCode(user.firstName, code, label) }).catch((err) => logger.error("New-device email failed", { err }));
            await audit(req, "auth.device.challenge", { user: user._id, meta: { device: label } });
            return ok(res, { deviceVerificationRequired: true, challenge: issueDeviceChallenge(user, remember, "password"), email: maskEmail(user.email) });
        }
        ok(res, { user: await completeLogin(req, res, user, { remember, method: "password" }) });
    }
);

router.post(
    "/login/2fa",
    limits.codeCheck,
    validate({ body: z.object({ challenge: z.string().min(10).max(2000), code: z.string().trim().min(6).max(12) }) }),
    async (req, res) => {
        const { challenge, code } = req.valid.body;
        let payload;
        try {
            payload = jwt.verify(challenge, env.jwtSecret, { algorithms: ["HS256"] });
            if (payload.typ !== "2fa") throw new Error();
        } catch {
            throw new AppError(401, "CHALLENGE_EXPIRED", "Your sign-in attempt expired. Please sign in again.");
        }
        const user = await User.findById(payload.sub).select("+twoFactor.secret +twoFactor.recoveryCodes +twoFactor.lastStep +failedLogins +lockUntil");
        if (!user || user.status !== "active" || !user.emailVerified || !user.twoFactor?.enabled) throw unauthorized();
        if (user.lockUntil && user.lockUntil > new Date()) {
            throw new AppError(423, "ACCOUNT_LOCKED", "Too many failed attempts. Please wait a few minutes and sign in again.");
        }

        let usedRecovery = false;
        const step = verifyTotp(user.twoFactor.secret, code, { label: user.email, lastStep: user.twoFactor.lastStep ?? -1 });
        if (step !== null) {
            user.twoFactor.lastStep = step;
        } else {
            const remaining = consumeRecoveryCode(user.twoFactor.recoveryCodes, code);
            if (!remaining) {
                // Wrong codes count toward the same lockout as wrong passwords (per account, across IPs).
                await countFailure(user, "wrong 2FA code");
                await audit(req, "auth.login.failed", { user: user._id, success: false, meta: { reason: "bad_2fa" } });
                throw new AppError(401, "INVALID_CODE", "That code isn't valid. Check your authenticator app and try again.");
            }
            user.twoFactor.recoveryCodes = remaining;
            usedRecovery = true;
        }
        const publicUser = await completeLogin(req, res, user, { remember: payload.remember, method: payload.method, verifiedBy: "2fa" });
        if (usedRecovery) {
            notifyLater(user._id, {
                category: "security",
                level: "warning",
                title: "Recovery code used",
                body: `A recovery code was used to sign in. ${user.twoFactor.recoveryCodes.length} codes remain.`,
                link: "/settings/security",
            });
        }
        ok(res, { user: publicUser });
    }
);

/** Verify the challenge from a new-device sign-in. */
function deviceChallenge(token) {
    try {
        const payload = jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] });
        if (payload.typ !== "device") throw new Error();
        return payload;
    } catch {
        throw new AppError(401, "CHALLENGE_EXPIRED", "Your sign-in attempt expired. Please sign in again.");
    }
}

router.post(
    "/login/device",
    limits.codeCheck,
    validate({ body: z.object({ challenge: z.string().min(10).max(2000), code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code") }) }),
    async (req, res) => {
        const payload = deviceChallenge(req.valid.body.challenge);
        const user = await User.findById(payload.sub).select("+deviceCode +failedLogins +lockUntil");
        if (!user || user.status !== "active" || !user.emailVerified) throw unauthorized();
        if (user.lockUntil && user.lockUntil > new Date()) throw new AppError(423, "ACCOUNT_LOCKED", "Too many failed attempts. Please wait a few minutes and sign in again.");
        if (!(await checkCode(user, "deviceCode", req.valid.body.code))) {
            const locked = await countFailure(user, "wrong new-device code");
            await audit(req, "auth.login.failed", { user: user._id, success: false, meta: { reason: "bad_device_code" } });
            if (locked) await audit(req, "auth.lockout", { user: user._id, success: false, meta: { reason: "bad_device_code" } });
            throw new AppError(401, "INVALID_CODE", "That code isn't valid or has expired. Check the email we sent, or send a new code.");
        }
        user.deviceCode = undefined;
        const publicUser = await completeLogin(req, res, user, { remember: payload.remember, method: payload.method, newDevice: true, verifiedBy: "email" });
        await audit(req, "auth.device.verified", { user: user._id });
        ok(res, { user: publicUser });
    }
);

router.post("/login/device/resend", limits.codeCheck, validate({ body: z.object({ challenge: z.string().min(10).max(2000) }) }), async (req, res) => {
    const payload = deviceChallenge(req.valid.body.challenge);
    const user = await User.findById(payload.sub);
    if (!user || user.status !== "active") throw unauthorized();
    const code = await issueCode(user, "deviceCode", 10);
    sendMail({ to: user.email, ...templates.newDeviceCode(user.firstName, code, parseUserAgent(req.get("user-agent")).label) }).catch((err) => logger.error("New-device email failed", { err }));
    ok(res, { sent: true, email: maskEmail(user.email) });
});

/**
 * Step-up authentication: re-enter the password (or a 2FA code) to unlock sensitive actions on this
 * device for REAUTH_MINUTES. Wrong answers count toward the account lockout like a sign-in.
 */
router.post(
    "/reauth",
    requireAuth,
    limits.codeCheck,
    validate({ body: z.object({ password: z.string().max(200).optional(), code: z.string().trim().max(12).optional() }).refine((b) => b.password || b.code, { message: "Enter your password", path: ["password"] }) }),
    async (req, res) => {
        const user = await User.findById(req.user._id).select("+password +twoFactor.secret +twoFactor.lastStep +failedLogins +lockUntil");
        if (user.lockUntil && user.lockUntil > new Date()) throw new AppError(423, "ACCOUNT_LOCKED", "Too many failed attempts. Please wait a few minutes and try again.");
        const { password, code } = req.valid.body;
        let good = false;
        if (code && user.twoFactor?.enabled) {
            const step = verifyTotp(user.twoFactor.secret, code, { label: user.email, lastStep: user.twoFactor.lastStep ?? -1 });
            if (step !== null) {
                user.twoFactor.lastStep = step;
                good = true;
            }
        } else if (password && user.password) {
            good = await verifyPassword(password, user.password);
        }
        if (!good) {
            const locked = await countFailure(user, "wrong password on a sensitive action");
            await audit(req, "auth.reauth", { success: false });
            if (locked) await audit(req, "auth.lockout", { success: false, meta: { reason: "bad_reauth" } });
            throw new AppError(401, "INVALID_CREDENTIALS", code ? "That code isn't valid." : "That password isn't right.", { fields: code ? { code: "Wrong code" } : { password: "Wrong password" } });
        }
        user.failedLogins = 0;
        await user.save();
        const at = new Date();
        await Session.updateOne({ _id: req.sessionId }, { $set: { reauthAt: at } });
        await audit(req, "auth.reauth");
        ok(res, { until: new Date(at.getTime() + env.security.reauthMinutes * 60 * 1000) });
    }
);

/* Google sign-in: the ID token is verified against Google's public keys — never trusted blindly. */
const googleJwks = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

router.post(
    "/google",
    limits.auth,
    validate({ body: z.object({ credential: z.string().min(20).max(5000), remember: z.boolean().optional().default(true) }) }),
    async (req, res) => {
        if (!env.googleClientId) throw new AppError(501, "NOT_CONFIGURED", "Google sign-in is not configured on this server.");
        let claims;
        try {
            ({ payload: claims } = await jwtVerify(req.valid.body.credential, googleJwks, {
                issuer: ["https://accounts.google.com", "accounts.google.com"],
                audience: env.googleClientId,
            }));
        } catch {
            throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Google sign-in failed. Please try again.");
        }
        if (!claims.email || claims.email_verified !== true) throw new AppError(401, "EMAIL_UNVERIFIED", "Your Google email address is not verified.");

        const email = String(claims.email).toLowerCase();
        let user = await User.findOne({ $or: [{ googleId: claims.sub }, { email }] }).select("+googleId");
        if (!user) {
            if (!env.features.registration) throw new AppError(403, "REGISTRATION_CLOSED", "New sign-ups are currently closed.");
            user = await User.create({
                firstName: claims.given_name || email.split("@")[0],
                lastName: claims.family_name || "-",
                email,
                role: DEFAULT_ROLE,
                emailVerified: true, // Google has verified this address (checked above)
                emailVerifiedAt: new Date(),
                googleId: claims.sub,
                password: await hashPassword(randomToken(32)),
                passwordSet: false,
            });
            await audit(req, "auth.register", { user: user._id, meta: { method: "google" } });
        } else {
            assertCanSignIn(user);
            if (invitationPending(user)) throw new AppError(403, "INVITATION_PENDING", "Accept your invitation email first to activate this account.");
            if (!user.googleId) user.googleId = claims.sub;
            if (!user.emailVerified) {
                user.emailVerified = true; // proven by Google
                user.emailVerifiedAt = new Date();
                user.emailVerification = undefined;
            }
        }
        if (user.twoFactor?.enabled) {
            await user.save();
            return ok(res, { twoFactorRequired: true, challenge: issueTwoFactorChallenge(user, req.valid.body.remember, "google") });
        }
        ok(res, { user: await completeLogin(req, res, user, { remember: req.valid.body.remember, method: "google" }) });
    }
);

/* ----------------------------------------------------------------------------------------- */
/* Session lifecycle                                                                         */
/* ----------------------------------------------------------------------------------------- */

router.post("/refresh", limits.api, async (req, res) => {
    // Unverified accounts never hold a session; this also rejects any session created before the rule.
    const result = await rotateSession(req, res, req.cookies?.[COOKIE.refresh], (id) => User.findOne({ _id: id, emailVerified: true }));
    if (result.error) {
        clearAuthCookies(res);
        if (result.error === "reused") {
            await audit(req, "auth.refresh.reuse", { user: result.session.user, success: false });
            notifyLater(result.session.user, {
                category: "security",
                level: "danger",
                title: "Suspicious sign-in activity",
                body: "A stolen or replayed session token was detected and that session was signed out. Consider changing your password.",
                link: "/settings/security",
            });
        }
        if (result.error === "idle") {
            await audit(req, "auth.session.idle", { user: result.session.user, success: false });
            throw new AppError(401, "SESSION_IDLE", "You were signed out after a period of inactivity. Please sign in again.");
        }
        throw unauthorized("Your session has expired. Please sign in again.");
    }
    ok(res, { user: toPublicUser(result.user) });
});

router.post("/logout", async (req, res) => {
    const refresh = req.cookies?.[COOKIE.refresh];
    const sid = refresh?.split(".")[0];
    let userId = null;
    try {
        const payload = verifyAccess(req.cookies?.[COOKIE.access]);
        userId = payload.sub;
        await revokeSession({ _id: payload.sid }, "logout");
    } catch {
        /* access token missing/expired — fall back to the refresh cookie */
    }
    if (sid && /^[a-f0-9]{24}$/.test(sid)) await revokeSession({ _id: sid }, "logout");
    if (userId) await audit(req, "auth.logout", { user: userId });
    clearAuthCookies(res);
    ok(res, { signedOut: true });
});

router.get("/me", requireAuth, (req, res) => ok(res, { user: toPublicUser(req.user) }));

/* ----------------------------------------------------------------------------------------- */
/* Password reset — responses never reveal whether an email is registered                    */
/* ----------------------------------------------------------------------------------------- */

const GENERIC_RESET = "If an account exists for that email, we've sent a 6-digit code. Check your inbox and spam folder.";

router.post("/forgot-password", limits.sensitive, validate({ body: z.object({ email: fields.email }) }), async (req, res) => {
    const user = await User.findOne({ email: req.valid.body.email }).select("+passwordReset");
    if (user && user.status === "active") {
        // Throttle: at most one email per minute per account.
        const issuedAt = user.passwordReset?.expiresAt ? user.passwordReset.expiresAt.getTime() - RESET_CODE_MINUTES * 60000 : 0;
        if (Date.now() - issuedAt > 60_000) {
            const code = await issueCode(user, "passwordReset", RESET_CODE_MINUTES);
            await audit(req, "auth.password.reset.request", { user: user._id });
            sendMail({ to: user.email, ...templates.passwordReset(code) }).catch((err) => logger.error("Reset email failed", { err }));
        }
    }
    ok(res, { message: GENERIC_RESET });
});

const resetCodeBody = z.object({ email: fields.email, code: fields.code6 });
const invalidCode = () => new AppError(400, "INVALID_CODE", "That code is invalid or has expired.", { fields: { code: "Invalid or expired code" } });

router.post("/verify-reset-code", limits.codeCheck, validate({ body: resetCodeBody }), async (req, res) => {
    const user = await User.findOne({ email: req.valid.body.email }).select("+passwordReset");
    if (!user || !(await checkCode(user, "passwordReset", req.valid.body.code))) throw invalidCode();
    ok(res, { valid: true });
});

router.post(
    "/reset-password",
    limits.codeCheck,
    validate({ body: resetCodeBody.extend({ password: fields.password }) }),
    async (req, res) => {
        const { email, code, password } = req.valid.body;
        const user = await User.findOne({ email }).select("+passwordReset +failedLogins +lockUntil");
        if (!user || !(await checkCode(user, "passwordReset", code))) throw invalidCode();

        user.password = await hashPassword(password);
        user.passwordSet = true;
        user.passwordChangedAt = new Date();
        user.passwordReset = undefined;
        user.failedLogins = 0;
        user.lockUntil = null;
        // The code was delivered to this inbox, so entering it proves ownership of the address.
        if (!user.emailVerified) {
            user.emailVerified = true;
            user.emailVerifiedAt = new Date();
            user.emailVerification = undefined;
            user.invitation = undefined;
        }
        await user.save();
        await revokeAllSessions(user._id, "password_reset");
        await audit(req, "auth.password.reset", { user: user._id });
        notifyLater(user._id, {
            category: "security",
            level: "warning",
            title: "Your password was reset",
            body: "All devices were signed out. If you didn't do this, contact support immediately.",
            link: "/settings/security",
        });
        ok(res, { message: "Password updated. You can now sign in with your new password." });
    }
);

/* ----------------------------------------------------------------------------------------- */
/* Email verification (link tokens) — required before any sign-in                            */
/* ----------------------------------------------------------------------------------------- */

const linkBody = z.object({ userId: fields.objectId, token: z.string().trim().min(20).max(200) });
const invalidLink = () => new AppError(400, "INVALID_LINK", "This link is invalid, has expired or was already used. Request a new one.");

/**
 * Confirm an email address. Called by the /verify-email page only when the user presses
 * "Verify my email" — opening the link alone never verifies anything (link scanners can't).
 */
router.post("/verify-email", limits.codeCheck, validate({ body: linkBody }), async (req, res) => {
    const { userId, token } = req.valid.body;
    const user = await User.findById(userId).select("+emailVerification");
    if (!user || user.status !== "active" || !(await checkAccountToken(user, "emailVerification", token))) {
        await audit(req, "account.email.verify", { user: user?._id, success: false });
        throw invalidLink();
    }
    user.emailVerified = true;
    user.emailVerifiedAt = new Date();
    user.emailVerification = undefined; // single use
    await user.save();
    await audit(req, "account.email.verify", { user: user._id });
    // Welcome only once the address is proven (notifications may also be emailed).
    notifyLater(user._id, {
        category: "account",
        level: "success",
        title: `Welcome to ${env.appName}, ${user.firstName}!`,
        body: "Your email is verified and your account is ready. Turn on two-factor authentication to keep it secure.",
        link: "/settings/security",
    });
    ok(res, { verified: true, email: user.email });
});

/** Send a new verification link. Same answer for every email (no enumeration); rate-limited per IP + email and throttled per account. */
router.post("/verify-email/resend", limits.sensitive, validate({ body: z.object({ email: fields.email }) }), async (req, res) => {
    const user = await User.findOne({ email: req.valid.body.email }).select("+emailVerification");
    if (user && !user.emailVerified && user.status === "active" && !invitationPending(user)) {
        const result = await sendVerificationEmail(user, { resend: true }).catch((err) => {
            logger.error("Verification email failed", { err });
            return { sent: false };
        });
        if (result.sent) await audit(req, "account.email.verify.resend", { user: user._id });
    }
    ok(res, { message: "If that account still needs verification, a new link is on its way. Check your inbox and spam folder." });
});

/* ----------------------------------------------------------------------------------------- */
/* Staff invitations — the invitee confirms their email and chooses their own password       */
/* ----------------------------------------------------------------------------------------- */

async function loadInvitation(userId, token) {
    const user = await User.findById(userId).select("+invitation");
    if (!user || user.status !== "active" || !invitationPending(user) || !(await checkAccountToken(user, "invitation", token))) throw invalidLink();
    return user;
}

/** Validate an invitation link (does not use it up) so the page can greet the invitee. */
router.post("/invitation/check", limits.codeCheck, validate({ body: linkBody }), async (req, res) => {
    const user = await loadInvitation(req.valid.body.userId, req.valid.body.token);
    ok(res, { firstName: user.firstName, email: user.email, role: user.role });
});

router.post("/invitation/accept", limits.codeCheck, validate({ body: linkBody.extend({ password: fields.password }) }), async (req, res) => {
    const { userId, token, password } = req.valid.body;
    const user = await loadInvitation(userId, token);
    user.password = await hashPassword(password);
    user.passwordSet = true;
    user.passwordChangedAt = new Date();
    user.emailVerified = true; // the link reached this inbox and the invitee acted on it
    user.emailVerifiedAt = new Date();
    user.invitation = undefined; // single use
    user.emailVerification = undefined;
    await user.save();
    await audit(req, "account.invitation.accept", { user: user._id });
    ok(res, { accepted: true, email: user.email });
});

export default router;
