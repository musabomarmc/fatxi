import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../lib/api.js";
import { inQuietHours, playChime } from "../lib/notify.js";
import { registerServiceWorker } from "../lib/push.js";
import { invalidate } from "../hooks/useApiQuery.js";
import { APP } from "../config/app.js";
import { useAuth } from "./AuthProvider.jsx";
import { useConfig } from "./ConfigProvider.jsx";
import { usePreferences } from "./PreferencesProvider.jsx";
import { useToast } from "./ToastProvider.jsx";
import { tx } from "../i18n/tx.js";
import { translateServer } from "../i18n/server.js";

/**
 * Real-time in-app notifications over Server-Sent Events, with unread badge, recent list,
 * sound and toasts. Must render inside the router (it handles notification deep links).
 */
const NotificationsContext = createContext(null);
const LEVEL_TO_TOAST = { success: "success", warning: "warning", danger: "error", info: "info" };

export function NotificationsProvider({ children }) {
    const { status } = useAuth();
    const { prefs } = usePreferences();
    const toast = useToast();
    const navigate = useNavigate();
    const location = useLocation();
    const [unread, setUnread] = useState(0);
    const [recent, setRecent] = useState([]);
    const [loaded, setLoaded] = useState(false);
    const [connection, setConnection] = useState("idle"); // idle | connecting | live | reconnecting
    const live = useRef({ prefs, path: location.pathname });
    useEffect(() => {
        live.current = { prefs, path: location.pathname };
    }, [prefs, location.pathname]);

    const { feature } = useConfig();
    // Disabled feature (FEATURE_NOTIFICATIONS=false) → provider stays idle; UI hides notification entry points.
    const authed = status === "authenticated" && feature("notifications");
    const [categories, setCategories] = useState([]);

    useEffect(() => {
        if (!authed) return;
        api.get("/notifications/categories").then((d) => setCategories(d.categories)).catch(() => {});
    }, [authed]);

    const loadRecent = useCallback(async () => {
        try {
            const d = await api.get("/notifications?limit=8");
            setRecent(d.items);
            setUnread(d.unread);
        } catch {
            /* the bell shows an error state via `loaded` */
        } finally {
            setLoaded(true);
        }
    }, []);

    // Live stream with automatic token refresh + exponential backoff.
    useEffect(() => {
        if (!authed) return; // state resets by remounting — see Root in App.jsx
        const initial = setTimeout(loadRecent, 0);
        registerServiceWorker();
        let es;
        let retry = 0;
        let timer;
        let closed = false;

        const connect = () => {
            setConnection(retry ? "reconnecting" : "connecting");
            es = new EventSource("/api/notifications/stream");
            es.addEventListener("ready", () => {
                retry = 0;
                setConnection("live");
            });
            es.addEventListener("unread", (e) => setUnread(JSON.parse(e.data).unread));
            es.addEventListener("notification", (e) => {
                const n = JSON.parse(e.data);
                setRecent((list) => [n, ...list.filter((x) => x.id !== n.id)].slice(0, 8));
                setUnread((c) => c + 1);
                invalidate("/notifications");
                invalidate("/me/overview");
                const { prefs: p, path } = live.current;
                const quiet = inQuietHours(p);
                if (p.notifications?.sound && !quiet) playChime();
                if (path !== "/notifications" && !quiet) {
                    toast.show({
                        title: translateServer(n.title),
                        description: translateServer(n.body),
                        variant: LEVEL_TO_TOAST[n.level] ?? "info",
                        dedupeKey: `n-${n.id}`,
                        action: n.link ? { label: tx("View"), onClick: () => navigate(n.link) } : undefined,
                    });
                }
            });
            es.onerror = async () => {
                if (es.readyState !== EventSource.CLOSED || closed) return; // browser is auto-retrying
                es.close();
                setConnection("reconnecting");
                retry += 1;
                // The stream may have closed because the access token expired. A normal API call
                // refreshes the session only if the server actually answers 401 (never needlessly).
                const ok = await api.get("/notifications/unread-count").then(
                    () => true,
                    (err) => err?.status !== 401
                );
                if (!ok || closed) return;
                timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** retry));
            };
            // Navigating away closes the stream; don't treat that as an error to recover from.
            window.addEventListener("pagehide", () => {
                closed = true;
            }, { once: true });
        };
        connect();

        // Catch up after the tab was hidden or the device slept.
        const onVisible = () => document.visibilityState === "visible" && loadRecent();
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            closed = true;
            clearTimeout(initial);
            clearTimeout(timer);
            es?.close();
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, [authed, loadRecent, toast, navigate]);

    // Deep links from device notifications (service worker → page).
    useEffect(() => {
        if (!("serviceWorker" in navigator)) return;
        const onMessage = (e) => {
            const url = e.data?.url;
            if (e.data?.type === "navigate" && typeof url === "string" && url.startsWith("/") && !url.startsWith("//")) navigate(url);
        };
        navigator.serviceWorker.addEventListener("message", onMessage);
        return () => navigator.serviceWorker.removeEventListener("message", onMessage);
    }, [navigate]);

    // "(3) Dashboard · Foundation"
    useEffect(() => {
        const apply = () => {
            const page = document.documentElement.dataset.pageTitle;
            document.title = `${unread > 0 ? `(${unread > 99 ? "99+" : unread}) ` : ""}${page ? `${page} · ` : ""}${APP.name}`;
        };
        apply();
        window.addEventListener("pagetitle", apply);
        return () => window.removeEventListener("pagetitle", apply);
    }, [unread]);

    const patchLocal = (id, changes) => setRecent((list) => list.map((n) => (n.id === id ? { ...n, ...changes } : n)));

    const markRead = useCallback(
        async (n, read = true) => {
            if (n.read === read) return;
            patchLocal(n.id, { read });
            setUnread((c) => Math.max(0, c + (read ? -1 : 1)));
            try {
                await api.patch(`/notifications/${n.id}`, { read });
                invalidate("/notifications");
            } catch (err) {
                patchLocal(n.id, { read: !read });
                setUnread((c) => Math.max(0, c + (read ? 1 : -1)));
                toast.fromError(err, "Couldn't update notification");
            }
        },
        [toast]
    );

    const markAllRead = useCallback(async () => {
        const prev = recent;
        setRecent((list) => list.map((n) => ({ ...n, read: true })));
        setUnread(0);
        try {
            const d = await api.post("/notifications/read-all");
            invalidate("/notifications");
            return d.updated;
        } catch (err) {
            setRecent(prev);
            loadRecent();
            toast.fromError(err, "Couldn't mark notifications as read");
        }
    }, [recent, loadRecent, toast]);

    const remove = useCallback(
        async (n) => {
            setRecent((list) => list.filter((x) => x.id !== n.id));
            if (!n.read) setUnread((c) => Math.max(0, c - 1));
            try {
                await api.del(`/notifications/${n.id}`);
                invalidate("/notifications");
                return true;
            } catch (err) {
                loadRecent();
                toast.fromError(err, "Couldn't delete notification");
                return false;
            }
        },
        [loadRecent, toast]
    );

    const sendTest = useCallback(async () => {
        try {
            await api.post("/notifications/test");
            return true;
        } catch (err) {
            toast.fromError(err, "Couldn't send a test notification");
            return false;
        }
    }, [toast]);

    const value = useMemo(
        () => ({ unread, setUnread, recent, loaded, connection, categories, markRead, markAllRead, remove, sendTest, reload: loadRecent }),
        [unread, recent, loaded, connection, categories, markRead, markAllRead, remove, sendTest, loadRecent]
    );
    return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications() {
    const ctx = useContext(NotificationsContext);
    if (!ctx) throw new Error("useNotifications must be used inside <NotificationsProvider>");
    return ctx;
}
