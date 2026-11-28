/** Join class names, skipping falsy values. */
export const cn = (...parts) => parts.flat(Infinity).filter(Boolean).join(" ");

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

/** Deep merge (arrays and primitives replace). Returns a new object. */
export function deepMerge(base, patch) {
    if (!isObj(base) || !isObj(patch)) return patch === undefined ? base : patch;
    const out = { ...base };
    for (const [k, v] of Object.entries(patch)) out[k] = isObj(v) && isObj(base[k]) ? deepMerge(base[k], v) : v;
    return out;
}

/**
 * Only allow same-app relative paths as post-login destinations.
 * Blocks open redirects such as "//evil.com", "/\evil.com" or "https://evil.com".
 */
export function safeRedirect(target, fallback = "/") {
    if (typeof target !== "string" || !target.startsWith("/") || target.startsWith("//") || target.startsWith("/\\")) return fallback;
    if (/^\/(sign-in|sign-up|forgot-password)\b/.test(target)) return fallback;
    return target;
}

/** localStorage that never throws (private mode, blocked storage). For non-critical UI conveniences only. */
export const storage = {
    get(key, fallback = null) {
        try {
            const v = localStorage.getItem(key);
            return v === null ? fallback : JSON.parse(v);
        } catch {
            return fallback;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch {
            /* ignore */
        }
    },
    remove(key) {
        try {
            localStorage.removeItem(key);
        } catch {
            /* ignore */
        }
    },
};

/** Trigger a browser download for a Blob. */
export function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
}
