/**
 * Centralised API client.
 *  - Same-origin cookies only (auth tokens are httpOnly — JavaScript never sees them).
 *  - Sends the CSRF double-submit header on every state-changing request.
 *  - Silently refreshes an expired access token once, then retries the request.
 *  - Normalises every failure into an ApiError with a safe, user-facing message.
 */
import { translateFields, translateServer } from "../i18n/server.js";

const BASE = "/api";
const CSRF_COOKIE = "csrf_token";
const NO_REFRESH = /^\/auth\/(login|login\/2fa|register|refresh|logout|google|forgot-password|verify-reset-code|reset-password|csrf)$/;

export class ApiError extends Error {
    constructor(status, code, message, { fields, requestId, details } = {}) {
        super(translateServer(message)); // the server writes English; show it in the user's language
        this.name = "ApiError";
        this.status = status;
        this.code = code;
        this.fields = translateFields(fields || {});
        this.requestId = requestId;
        this.details = details || {}; // the full error body (extra data such as conflicts or impact summaries)
    }
}

export function readCookie(name) {
    const match = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
    return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

let csrfInflight = null;
async function ensureCsrf(force = false) {
    if (!force && readCookie(CSRF_COOKIE)) return;
    csrfInflight ??= fetch(`${BASE}/auth/csrf`, { credentials: "same-origin" }).finally(() => (csrfInflight = null));
    await csrfInflight;
}

const sessionListeners = new Set();
/** Subscribe to "the session could not be refreshed" (e.g. revoked from another device). */
export const onSessionExpired = (fn) => {
    sessionListeners.add(fn);
    return () => sessionListeners.delete(fn);
};

async function send(path, { method = "GET", body, signal, headers = {} }) {
    const unsafe = !["GET", "HEAD"].includes(method);
    if (unsafe) await ensureCsrf();
    const isForm = typeof FormData !== "undefined" && body instanceof FormData;
    const h = { Accept: "application/json", ...headers };
    if (unsafe) h["X-CSRF-Token"] = readCookie(CSRF_COOKIE) || "";
    if (body !== undefined && !isForm) h["Content-Type"] = "application/json";
    try {
        return await fetch(`${BASE}${path}`, {
            method,
            credentials: "same-origin",
            headers: h,
            signal,
            body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
        });
    } catch (err) {
        if (err?.name === "AbortError") throw err;
        throw new ApiError(0, "NETWORK", "Can't reach the server. Check your connection and try again.");
    }
}

async function parse(res) {
    const type = res.headers.get("content-type") || "";
    const json = type.includes("application/json") ? await res.json().catch(() => null) : null;
    if (res.ok) return json ? json.data : res;
    const e = json?.error || {};
    const fallback =
        res.status === 429 ? "Too many requests. Please wait a moment." : res.status >= 500 ? "Something went wrong on our side. Please try again." : "Request failed.";
    throw new ApiError(res.status, e.code || `HTTP_${res.status}`, e.message || fallback, { fields: e.fields, requestId: json?.requestId, details: e });
}

let refreshInflight = null;
/** Rotate the refresh token. Resolves to true when the session is still valid. Single-flight. */
export function refreshSession() {
    refreshInflight ??= send("/auth/refresh", { method: "POST" })
        .then((res) => res.ok)
        .catch(() => false)
        .finally(() => setTimeout(() => (refreshInflight = null), 0));
    return refreshInflight;
}

/**
 * Step-up authentication: a sensitive endpoint answers 403 REAUTH_REQUIRED until the password was
 * re-entered on this device. The app registers a handler (a password dialog) that resolves true once
 * the user confirmed; the original request is then sent again, once.
 */
let reauthHandler = null;
export const onReauthRequired = (fn) => {
    reauthHandler = fn;
    return () => {
        if (reauthHandler === fn) reauthHandler = null;
    };
};

export async function request(path, options = {}) {
    const res = await send(path, options);

    if (res.status === 403 && (!options._csrfRetried || !options._reauthed)) {
        const body = await res
            .clone()
            .json()
            .catch(() => null);
        if (body?.error?.code === "CSRF_INVALID" && !options._csrfRetried) {
            await ensureCsrf(true);
            return request(path, { ...options, _csrfRetried: true });
        }
        if (body?.error?.code === "REAUTH_REQUIRED" && !options._reauthed && reauthHandler) {
            if (await reauthHandler(body.error.message)) return request(path, { ...options, _reauthed: true });
        }
    }
    if (res.status === 401 && !NO_REFRESH.test(path) && !options._refreshed) {
        if (await refreshSession()) return request(path, { ...options, _refreshed: true });
        if (!options.silent) sessionListeners.forEach((fn) => fn());
    }
    return options.raw ? res : parse(res);
}

export const api = {
    get: (path, opts) => request(path, { ...opts, method: "GET" }),
    post: (path, body, opts) => request(path, { ...opts, method: "POST", body }),
    patch: (path, body, opts) => request(path, { ...opts, method: "PATCH", body }),
    put: (path, body, opts) => request(path, { ...opts, method: "PUT", body }),
    del: (path, body, opts) => request(path, { ...opts, method: "DELETE", body }),
};
/** Same as api.del, so either name works. */
api.delete = api.del;

/** Build a query string, skipping empty values. */
export const qs = (params) => {
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
    const out = s.toString();
    return out ? `?${out}` : "";
};

/**
 * Retry an API call on transient failures (network, 429, 5xx) with exponential backoff.
 * Definitive answers (401/403/404/400) are returned immediately — e.g. "not signed in".
 */
export async function withRetry(fn, { attempts = 4, baseMs = 800 } = {}) {
    for (let i = 0; ; i++) {
        try {
            return await fn();
        } catch (err) {
            const transient = err?.status === 0 || err?.status === 429 || err?.status >= 500;
            if (!transient || i >= attempts - 1) throw err;
            await new Promise((r) => setTimeout(r, baseMs * 2 ** i));
        }
    }
}
