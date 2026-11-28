import { can, SUPER_ADMIN_ROLE } from "../config/permissions.js";
import { env } from "../config/env.js";
import { Session } from "../models/session.model.js";
import { User } from "../models/user.model.js";
import { AppError, forbidden, unauthorized } from "../utils/AppError.js";
import { COOKIE, verifyAccess } from "../services/session.service.js";

async function resolve(req) {
    const token = req.cookies?.[COOKIE.access];
    if (!token) return null;
    let payload;
    try {
        payload = verifyAccess(token);
    } catch {
        return null;
    }
    // Checking the session on every request makes "sign out this device" take effect immediately.
    const [session, user] = await Promise.all([
        Session.findById(payload.sid).select("revokedAt expiresAt user"),
        User.findById(payload.sub),
    ]);
    if (!session || session.revokedAt || session.expiresAt < new Date() || String(session.user) !== payload.sub) return null;
    // Suspended/disabled or unverified accounts are rejected on every request, so existing sessions
    // stop working the moment access is revoked.
    if (!user || user.status !== "active" || !user.emailVerified) return null;
    return { user, sessionId: String(session._id) };
}

/** Require a signed-in, active user. Sets req.user and req.sessionId. */
/** What an account that still has its starting password may use: only enough to choose a new one. */
const ALLOWED_EXACT = new Set(["/api/me", "/api/me/", "/api/me/password", "/api/me/preferences", "/api/config"]);
const ALLOWED_PREFIX = ["/api/auth/", "/api/notifications"];
const ALLOWED_BEFORE_PASSWORD_CHANGE = [{ test: (p) => ALLOWED_EXACT.has(p) || ALLOWED_PREFIX.some((x) => p.startsWith(x)) }];

export async function requireAuth(req, res, next) {
    const ctx = await resolve(req);
    if (!ctx) return next(unauthorized());
    if (ctx.user.mustChangePassword && !ALLOWED_BEFORE_PASSWORD_CHANGE.some((r) => r.test(req.originalUrl.split("?")[0]))) {
        return next(new AppError(403, "PASSWORD_CHANGE_REQUIRED", "Choose your own password before continuing."));
    }
    if (mustSetUpTwoFactor(ctx.user) && !ALLOWED_BEFORE_2FA_SETUP(req.originalUrl.split("?")[0], req.method)) {
        return next(new AppError(403, "TWO_FACTOR_SETUP_REQUIRED", "Super admin accounts must turn on two-step verification before continuing."));
    }
    req.user = ctx.user;
    req.sessionId = ctx.sessionId;
    next();
}

/**
 * Super admins hold every permission, so their accounts must have two-step verification. Until it is on,
 * they can only reach what they need to set it up (and sign out).
 */
export const mustSetUpTwoFactor = (user) => env.security.superAdmin2fa && user?.role === SUPER_ADMIN_ROLE && !user?.twoFactor?.enabled;
const ALLOWED_BEFORE_2FA_SETUP = (path, method) =>
    path.startsWith("/api/auth/") || path.startsWith("/api/me/2fa") || path === "/api/config" || path.startsWith("/api/notifications") || ((path === "/api/me" || path === "/api/me/") && method === "GET") || path === "/api/me/preferences";

/**
 * Step-up authentication: the password (or a 2FA code) must have been re-entered on this device within
 * REAUTH_MINUTES (POST /api/auth/reauth). Use after requireAuth on destructive or high-risk routes.
 */
export async function requireRecentAuth(req, res, next) {
    if (!req.sessionId) return next(unauthorized());
    if (!env.security.reauth) return next();
    const s = await Session.findById(req.sessionId).select("reauthAt").lean();
    const fresh = s?.reauthAt && Date.now() - new Date(s.reauthAt).getTime() <= env.security.reauthMinutes * 60 * 1000;
    if (!fresh) return next(new AppError(403, "REAUTH_REQUIRED", "For your security, confirm your password to continue."));
    next();
}

/** Attach the user if signed in, but don't require it. */
export async function optionalAuth(req, res, next) {
    const ctx = await resolve(req);
    if (ctx) {
        req.user = ctx.user;
        req.sessionId = ctx.sessionId;
    }
    next();
}

export const requirePermission = (...permissions) => (req, res, next) => {
    if (!req.user) return next(unauthorized());
    if (!permissions.every((p) => can(req.user, p))) return next(forbidden());
    next();
};
