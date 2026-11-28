import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, onSessionExpired, withRetry } from "../lib/api.js";
import { disablePush } from "../lib/push.js";
import { deviceTimeZone } from "../lib/format.js";
import { clearQueryCache } from "../hooks/useApiQuery.js";
import { useToast } from "./ToastProvider.jsx";
import { tx } from "../i18n/tx.js";

/**
 * Session state. The server is the source of truth: the user object is fetched from /auth/me
 * and never persisted in localStorage (tokens live in httpOnly cookies the browser manages).
 */
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
    const [user, setUser] = useState(null);
    const [status, setStatus] = useState("loading"); // loading | authenticated | anonymous | error
    const [attempt, setAttempt] = useState(0);
    const toast = useToast();
    const statusRef = useRef(status);
    useEffect(() => {
        statusRef.current = status;
    }, [status]);

    const signedIn = useCallback((u) => {
        setUser(u);
        setStatus("authenticated");
    }, []);

    const signedOut = useCallback(() => {
        setUser(null);
        setStatus("anonymous");
        clearQueryCache();
    }, []);

    // Initial bootstrap (the API client refreshes an expired access token automatically).
    // Only a 401 means "signed out"; transient failures (offline, 429, 5xx) retry, then show a retry screen.
    useEffect(() => {
        let cancelled = false;
        withRetry(() => api.get("/auth/me", { silent: true }))
            .then((d) => !cancelled && signedIn(d.user))
            .catch((err) => {
                if (cancelled) return;
                if (err?.status === 401) signedOut();
                else setStatus("error");
            });
        return () => {
            cancelled = true;
        };
    }, [signedIn, signedOut, attempt]);

    const retryBootstrap = useCallback(() => {
        setStatus("loading");
        setAttempt((a) => a + 1);
    }, []);

    // Session revoked elsewhere (other device, password change, admin suspension).
    useEffect(
        () =>
            onSessionExpired(() => {
                if (statusRef.current !== "authenticated") return;
                signedOut();
                toast.warning(tx("You've been signed out"), tx("Your session ended. Please sign in again."), { dedupeKey: "session-expired" });
            }),
        [signedOut, toast]
    );

    // Keep the server's copy of the device time zone current (used for Do Not Disturb windows).
    useEffect(() => {
        if (status !== "authenticated" || !user) return;
        const tz = deviceTimeZone();
        if (user.preferences?.resolvedTimezone !== tz) {
            api.patch("/me/preferences", { resolvedTimezone: tz }).then((d) => setUser(d.user)).catch(() => {});
        }
        // Only on sign-in / user switch.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [status, user?.id]);

    const login = useCallback(
        async ({ email, password, remember }) => {
            const data = await api.post("/auth/login", { email, password, remember });
            if (data.twoFactorRequired || data.deviceVerificationRequired) return data;
            signedIn(data.user);
            return data;
        },
        [signedIn]
    );

    const verifyTwoFactor = useCallback(
        async ({ challenge, code }) => {
            const data = await api.post("/auth/login/2fa", { challenge, code });
            signedIn(data.user);
            return data;
        },
        [signedIn]
    );

    /** Sign-in from a new device: the 6-digit code emailed to the account. */
    const verifyDevice = useCallback(
        async ({ challenge, code }) => {
            const data = await api.post("/auth/login/device", { challenge, code });
            signedIn(data.user);
            return data;
        },
        [signedIn]
    );

    const loginWithGoogle = useCallback(
        async (credential) => {
            const data = await api.post("/auth/google", { credential, remember: true });
            if (!data.twoFactorRequired) signedIn(data.user);
            return data;
        },
        [signedIn]
    );

    const register = useCallback(
        async (body) => {
            // No session until the email is verified: the caller shows "check your inbox".
            return api.post("/auth/register", body);
        },
        []
    );

    const logout = useCallback(async () => {
        // Stop device notifications for this account on this browser (shared-device privacy).
        await disablePush().catch(() => {});
        await api.post("/auth/logout").catch(() => {});
        signedOut();
    }, [signedOut]);

    const refreshUser = useCallback(async () => {
        const d = await api.get("/auth/me");
        setUser(d.user);
        return d.user;
    }, []);

    const can = useCallback((permission) => Boolean(user?.permissions?.includes(permission)), [user]);

    const value = useMemo(
        () => ({ user, status, setUser, login, verifyTwoFactor, verifyDevice, loginWithGoogle, register, logout, refreshUser, can, signedOut, retryBootstrap }),
        [user, status, login, verifyTwoFactor, verifyDevice, loginWithGoogle, register, logout, refreshUser, can, signedOut, retryBootstrap]
    );

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
    const ctx = useContext(AuthContext);
    if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
    return ctx;
}
