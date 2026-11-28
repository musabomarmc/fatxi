/* Service worker: Web Push only (no offline caching, so users never get a stale app). */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/** Only same-origin, in-app paths may be opened from a notification. */
const safePath = (url) => (typeof url === "string" && url.startsWith("/") && !url.startsWith("//") ? url : "/notifications");

self.addEventListener("push", (event) => {
    let data = {};
    try {
        data = event.data ? event.data.json() : {};
    } catch {
        data = { title: "New notification", body: event.data?.text() };
    }
    event.waitUntil(
        (async () => {
            // If the app is open and visible, the in-app toast already covers it — don't double-notify.
            const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
            const visible = windows.some((c) => c.visibilityState === "visible" && c.focused);
            if (visible) return;
            await self.registration.showNotification(data.title || "New notification", {
                body: data.body || "",
                icon: "/icon-192.png",
                badge: "/favicon-64.png",
                tag: data.tag, // identical tag replaces instead of stacking duplicates
                renotify: false,
                data: { url: safePath(data.url) },
            });
        })()
    );
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const url = new URL(safePath(event.notification.data?.url), self.location.origin).href;
    event.waitUntil(
        (async () => {
            const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
            for (const client of windows) {
                if (new URL(client.url).origin === self.location.origin) {
                    await client.focus();
                    client.postMessage({ type: "navigate", url: safePath(event.notification.data?.url) });
                    return;
                }
            }
            await self.clients.openWindow(url);
        })()
    );
});
