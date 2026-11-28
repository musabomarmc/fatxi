import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, withRetry } from "../lib/api.js";

/**
 * Server-driven configuration: feature flags, sign-in providers and enabled modules
 * (GET /api/config). One source of truth — the client never guesses what the server enabled.
 */
const ConfigContext = createContext(null);

export function ConfigProvider({ children }) {
    const [config, setConfig] = useState(null);
    const [error, setError] = useState(null);

    // The server is authoritative: never guess flags. Retry transient failures, then report the error.
    const fetchConfig = useCallback(
        () =>
            withRetry(() => api.get("/config"))
                .then((c) => {
                    setConfig(c);
                    setError(null);
                })
                .catch(setError),
        []
    );
    useEffect(() => {
        fetchConfig();
    }, [fetchConfig]);
    const load = useCallback(() => {
        setError(null);
        fetchConfig();
    }, [fetchConfig]);

    const value = useMemo(
        () => ({
            config,
            ready: config !== null,
            error,
            reload: load,
            feature: (name) => Boolean(config?.features?.[name]),
            moduleEnabled: (id) => Boolean(config?.modules?.includes(id)),
        }),
        [config, error, load]
    );
    return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>;
}

export function useConfig() {
    const ctx = useContext(ConfigContext);
    if (!ctx) throw new Error("useConfig must be used inside <ConfigProvider>");
    return ctx;
}
