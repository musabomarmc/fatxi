/** Minimal, dependency-free user-agent summary for session/device lists. */
export function parseUserAgent(ua = "") {
    const s = String(ua);
    const browser =
        /Edg\//.test(s) ? "Edge" :
        /OPR\/|Opera/.test(s) ? "Opera" :
        /Firefox\//.test(s) ? "Firefox" :
        /Chrome\//.test(s) ? "Chrome" :
        /Safari\//.test(s) ? "Safari" :
        /curl|node|undici|supertest|axios/i.test(s) ? "API client" : "Unknown browser";
    const os =
        /Windows/.test(s) ? "Windows" :
        /iPhone|iPad|iPod/.test(s) ? "iOS" :
        /Mac OS X/.test(s) ? "macOS" :
        /Android/.test(s) ? "Android" :
        /CrOS/.test(s) ? "ChromeOS" :
        /Linux/.test(s) ? "Linux" : "Unknown OS";
    const type = /iPad|Tablet/.test(s) ? "tablet" : /Mobi|iPhone|Android/.test(s) ? "mobile" : "desktop";
    return { browser, os, type, label: `${browser} on ${os}` };
}

export const clientInfo = (req) => ({ ip: req.ip, userAgent: String(req.get("user-agent") || "").slice(0, 400) });
