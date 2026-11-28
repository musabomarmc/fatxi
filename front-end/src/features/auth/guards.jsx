import { lazy, Suspense } from "react";
import { Navigate, Outlet, useLocation, useSearchParams } from "react-router-dom";
import { motion } from "motion/react";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useConfig } from "../../providers/ConfigProvider.jsx";
import { safeRedirect } from "../../lib/utils.js";
import { LogoMark } from "../../components/layout/Logo.jsx";
import { Forbidden } from "../system/SystemPages.jsx";
import { tx } from "../../i18n/tx.js";
// Loaded on demand: it pulls in the security settings, which would otherwise form an import cycle here.
const TwoFactorRequired = lazy(() => import("./TwoFactorRequired.jsx").then((m) => ({ default: m.TwoFactorRequired })));

/** Full-screen splash while the session is being restored — or a retry screen if the server can't be reached. */
export function Splash() {
    const { status, retryBootstrap } = useAuth();
    const { error, ready, reload } = useConfig();
    if (status === "error" || (error && !ready)) {
        return (
            <div className="grid min-h-dvh place-items-center px-6 text-center" role="alert">
                <div className="max-w-sm">
                    <LogoMark className="mx-auto mb-5 size-12 rounded-2xl" />
                    <h1 className="text-lg font-semibold text-fg">{tx("Can't connect right now")}</h1>
                    <p className="mt-2 text-sm text-fg-muted">{(error ?? {}).status === 429 ? tx("The server is busy. Please try again in a moment.") : tx("We couldn't reach the server. Check your connection and try again.")}</p>
                    <button
                        type="button"
                        onClick={() => {
                            if (status === "error") retryBootstrap();
                            if (error) reload();
                        }}
                        className="mt-6 inline-flex h-10 items-center rounded-xl bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent-hover"
                    >
                        {tx("Try again")}
                    </button>
                </div>
            </div>
        );
    }
    return (
        <div className="grid min-h-dvh place-items-center" role="status" aria-label={tx("Loading")}>
            <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.4 }} className="flex flex-col items-center gap-5">
                <motion.div animate={{ scale: [1, 1.06, 1] }} transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}>
                    <LogoMark className="size-12 rounded-2xl" />
                </motion.div>
                <div className="h-1 w-28 overflow-hidden rounded-full bg-surface-3">
                    <motion.div className="h-full w-1/2 rounded-full bg-accent" animate={{ x: ["-100%", "200%"] }} transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }} />
                </div>
            </motion.div>
        </div>
    );
}

/** Signed-in users only. Remembers where they were going (validated against open redirects). */
export function RequireAuth() {
    const { status, user } = useAuth();
    const { ready } = useConfig();
    const location = useLocation();
    if (status === "loading" || status === "error" || !ready) return <Splash />;
    if (status !== "authenticated") {
        const next = location.pathname + location.search;
        return <Navigate to={next === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(next)}`} replace />;
    }
    // A starting password from the store must be replaced before anything else (the server enforces it too).
    if (user?.mustChangePassword && location.pathname !== "/choose-password") return <Navigate to="/choose-password" replace />;
    if (!user?.mustChangePassword && location.pathname === "/choose-password") return <Navigate to="/" replace />;
    // Super admins must turn on two-step verification first (the server refuses everything else until then).
    if (user?.twoFactorSetupRequired) {
        return (
            <Suspense fallback={<Splash />}>
                <TwoFactorRequired />
            </Suspense>
        );
    }
    return <Outlet />;
}

/** Signed-out pages (sign in / sign up / reset). Signed-in users go to their destination. */
export function RequireGuest() {
    const { status } = useAuth();
    const { ready } = useConfig();
    const [params] = useSearchParams();
    if (status === "loading" || status === "error" || !ready) return <Splash />;
    if (status === "authenticated") return <Navigate to={safeRedirect(params.get("next"))} replace />;
    return <Outlet />;
}

/** Hides a page from users without the permission. The API enforces the same rule server-side. */
export function RequirePermission({ permission, children }) {
    const { can } = useAuth();
    // A list means "any of these".
    if (Array.isArray(permission) ? !permission.some(can) : !can(permission)) return <Forbidden inline />;
    return children ?? <Outlet />;
}
