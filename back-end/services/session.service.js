import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { Session } from "../models/session.model.js";
import { randomToken, sha256, safeEqual } from "../utils/crypto.js";
import { clientInfo, parseUserAgent } from "../utils/device.js";

export const ACCESS_TTL_SECONDS = 15 * 60;
const PERSISTENT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // "remember me"
const BROWSER_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // closes with the browser, hard limit 1 day

const baseCookie = { httpOnly: true, secure: env.isProd, sameSite: "lax" };
export const COOKIE = { access: "access_token", refresh: "refresh_token" };
const REFRESH_PATH = "/api/auth";

const signAccess = (user, session) =>
    jwt.sign({ sub: String(user._id), sid: String(session._id), typ: "access" }, env.jwtSecret, {
        expiresIn: ACCESS_TTL_SECONDS,
        algorithm: "HS256",
    });

export const verifyAccess = (token) => {
    const payload = jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] });
    if (payload.typ !== "access") throw new Error("wrong token type");
    return payload;
};

function setCookies(res, session, refreshToken, accessToken) {
    const maxAge = session.persistent ? session.expiresAt.getTime() - Date.now() : undefined;
    res.cookie(COOKIE.access, accessToken, { ...baseCookie, path: "/", maxAge: ACCESS_TTL_SECONDS * 1000 });
    res.cookie(COOKIE.refresh, refreshToken, { ...baseCookie, path: REFRESH_PATH, maxAge });
}

export function clearAuthCookies(res) {
    res.clearCookie(COOKIE.access, { ...baseCookie, path: "/" });
    res.clearCookie(COOKIE.refresh, { ...baseCookie, path: REFRESH_PATH });
}

/** Create a new device session and set auth cookies. */
export async function startSession(req, res, user, { remember = false, method = "password" } = {}) {
    const secret = randomToken(48);
    const { ip, userAgent } = clientInfo(req);
    const session = await Session.create({
        user: user._id,
        tokenHash: sha256(secret),
        persistent: Boolean(remember),
        ip,
        userAgent,
        device: parseUserAgent(userAgent),
        method,
        expiresAt: new Date(Date.now() + (remember ? PERSISTENT_TTL_MS : BROWSER_SESSION_TTL_MS)),
    });
    setCookies(res, session, `${session._id}.${secret}`, signAccess(user, session));
    return session;
}

/**
 * Rotate the refresh token. If a *previous* token is presented again, someone may have stolen
 * it — the whole session is revoked (refresh-token reuse detection).
 * Returns { session } on success or { error: "invalid" | "reused" }.
 */
/**
 * Grace window for the previous refresh token. Without it, legitimate races — two tabs refreshing
 * at once, or a refresh response lost because the page navigated — look exactly like token theft
 * and sign the user out. Presenting the previous token after this window still revokes the session.
 */
export const REUSE_GRACE_MS = 20_000;

export async function rotateSession(req, res, presented, loadUser) {
    const [sid, secret] = String(presented || "").split(".");
    if (!sid || !secret || !/^[a-f0-9]{24}$/.test(sid)) return { error: "invalid" };
    const session = await Session.findById(sid);
    if (!session || session.revokedAt || session.expiresAt < new Date()) return { error: "invalid" };
    // Inactivity timeout: a session nobody used for a while ends, even if its absolute expiry is later.
    if (isIdle(session)) {
        session.revokedAt = new Date();
        session.revokedReason = "idle";
        await session.save();
        return { error: "idle", session };
    }

    const hash = sha256(secret);
    let withinGrace = false;
    if (!safeEqual(hash, session.tokenHash)) {
        if (session.previousTokenHash && safeEqual(hash, session.previousTokenHash)) {
            if (session.rotatedAt && Date.now() - session.rotatedAt.getTime() < REUSE_GRACE_MS) {
                withinGrace = true; // benign race: issue a fresh token, keep the original rotation window
            } else {
                session.revokedAt = new Date();
                session.revokedReason = "token_reuse";
                await session.save();
                return { error: "reused", session };
            }
        } else {
            return { error: "invalid" };
        }
    }

    const user = await loadUser(session.user);
    if (!user || user.status !== "active") return { error: "invalid" };

    const next = randomToken(48);
    if (!withinGrace) {
        session.previousTokenHash = session.tokenHash;
        session.rotatedAt = new Date();
    }
    session.tokenHash = sha256(next);
    session.lastUsedAt = new Date();
    session.ip = req.ip;
    await session.save();
    setCookies(res, session, `${session._id}.${next}`, signAccess(user, session));
    return { session, user };
}

/** True when the session has not been used for longer than the idle limit (shorter without "remember me"). */
export function isIdle(session, now = Date.now()) {
    const last = (session.lastUsedAt ?? session.createdAt ?? new Date()).getTime();
    const limit = session.persistent ? env.security.idleRememberedDays * 24 * 60 * 60 * 1000 : env.security.idleMinutes * 60 * 1000;
    return now - last > limit;
}

export const revokeSession = (filter, reason) =>
    Session.updateMany({ ...filter, revokedAt: null }, { $set: { revokedAt: new Date(), revokedReason: reason } });

export const revokeAllSessions = (userId, reason, exceptSessionId) =>
    revokeSession(exceptSessionId ? { user: userId, _id: { $ne: exceptSessionId } } : { user: userId }, reason);
