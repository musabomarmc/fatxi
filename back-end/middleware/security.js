import crypto from "node:crypto";
import helmet from "helmet";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { safeEqual } from "../utils/crypto.js";

/** Attach a request id for log correlation; returned to the client on errors. */
export function requestId(req, res, next) {
    req.id = crypto.randomUUID();
    res.setHeader("X-Request-Id", req.id);
    next();
}

export const securityHeaders = helmet({
    contentSecurityPolicy: {
        useDefaults: true,
        directives: {
            "default-src": ["'self'"],
            "script-src": ["'self'", "https://accounts.google.com/gsi/client"],
            "frame-src": ["'self'", "https://accounts.google.com/gsi/"],
            "connect-src": ["'self'", "https://accounts.google.com/gsi/"],
            "img-src": ["'self'", "data:", "blob:", "https://*.googleusercontent.com"],
            // Inline style attributes are used by the animation library for transforms.
            "style-src": ["'self'", "'unsafe-inline'", "https://accounts.google.com/gsi/style"],
            "font-src": ["'self'", "data:"],
            "worker-src": ["'self'"],
            "object-src": ["'none'"],
            "base-uri": ["'self'"],
            "form-action": ["'self'"],
            "frame-ancestors": ["'none'"],
            "upgrade-insecure-requests": env.isProd ? [] : null,
        },
    },
    crossOriginEmbedderPolicy: false,
    // Google sign-in popup needs to talk back to the opener.
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    hsts: env.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
});

export function permissionsPolicy(req, res, next) {
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    next();
}

/**
 * CSRF protection — double-submit cookie.
 * A random token is stored in a readable, SameSite=Strict cookie; every state-changing request
 * must echo it in the X-CSRF-Token header. A cross-site attacker can't read the cookie, so
 * they can't forge the header. Combined with SameSite=Lax auth cookies this blocks CSRF.
 */
export const CSRF_COOKIE = "csrf_token";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function issueCsrfToken(req, res) {
    let token = req.cookies?.[CSRF_COOKIE];
    if (!token || !/^[A-Za-z0-9_-]{32,}$/.test(token)) {
        token = crypto.randomBytes(32).toString("base64url");
        res.cookie(CSRF_COOKIE, token, { httpOnly: false, sameSite: "strict", secure: env.isProd, path: "/" });
    }
    return token;
}

export function csrfProtection(req, res, next) {
    issueCsrfToken(req, res);
    if (SAFE_METHODS.has(req.method)) return next();
    const cookie = req.cookies?.[CSRF_COOKIE];
    const header = req.get("x-csrf-token");
    // Distinct code so the client can transparently re-fetch the token and retry once.
    if (!cookie || !header || !safeEqual(cookie, header)) return next(new AppError(403, "CSRF_INVALID", "Invalid or missing CSRF token. Refresh the page and try again."));
    next();
}

/** Rate limiter factory. Disabled in tests unless explicitly enabled per-test. */
export const limiter = ({ windowMinutes = 15, limit, message, keyByEmail = false }) =>
    rateLimit({
        windowMs: windowMinutes * 60 * 1000,
        limit,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        skip: () => env.isTest && process.env.TEST_RATE_LIMIT !== "1",
        keyGenerator: keyByEmail
            ? (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.email || "").toLowerCase()}`
            : undefined,
        handler: (req, res) =>
            res.status(429).json({
                success: false,
                error: { code: "RATE_LIMITED", message: message || "Too many requests. Please slow down and try again shortly." },
                requestId: req.id,
            }),
    });

export const limits = {
    api: limiter({ windowMinutes: 15, limit: env.rateLimitApi }),
    auth: limiter({ windowMinutes: 15, limit: 20, message: "Too many sign-in attempts. Please wait a few minutes and try again." }),
    sensitive: limiter({ windowMinutes: 15, limit: 5, keyByEmail: true, message: "Too many requests for this account. Please wait 15 minutes." }),
    codeCheck: limiter({ windowMinutes: 15, limit: 10, message: "Too many code attempts. Please wait and try again." }),
    write: limiter({ windowMinutes: 60, limit: 10, message: "You've sent a lot of requests. Please try again later." }),
};
