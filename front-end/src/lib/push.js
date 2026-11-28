import { api } from "./api.js";

/**
 * Browser/device push notifications (Web Push + service worker).
 * Permission is only ever requested from an explicit user action — never on page load.
 */
export const pushSupport = () => {
    if (typeof window === "undefined") return { supported: false, reason: "unsupported" };
    if (!window.isSecureContext) return { supported: false, reason: "insecure" };
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
        return { supported: false, reason: iOS ? "ios-install" : "unsupported" };
    }
    return { supported: true };
};

export const permissionState = () => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);

export async function registerServiceWorker() {
    if (!pushSupport().supported) return null;
    try {
        return await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    } catch {
        return null;
    }
}

function base64UrlToBytes(b64) {
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function currentSubscription() {
    if (!pushSupport().supported) return null;
    const reg = await navigator.serviceWorker.getRegistration("/");
    return reg ? reg.pushManager.getSubscription() : null;
}

/** Ask permission (must be called from a click), subscribe and register with the server. */
export async function enablePush(publicKey) {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
        const err = new Error(permission === "denied" ? "Notifications are blocked for this site in your browser settings." : "Permission was not granted.");
        err.code = permission === "denied" ? "DENIED" : "DISMISSED";
        throw err;
    }
    await registerServiceWorker();
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
    const json = sub.toJSON();
    await api.post("/notifications/push/subscribe", { endpoint: json.endpoint, keys: json.keys });
    return sub;
}

/** Unsubscribe this device. Server call first (needs the session), then the browser. */
export async function disablePush() {
    const sub = await currentSubscription();
    if (!sub) return;
    await api.post("/notifications/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
}
