import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { MotionConfig } from "motion/react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api.js";
import { makeFormatters } from "../lib/format.js";
import { deepMerge, storage } from "../lib/utils.js";
import { useMediaQuery } from "../hooks/index.js";
import { useAuth } from "./AuthProvider.jsx";
import { DEFAULT_PREFERENCES, accentById } from "@shared/preferences.js";

/** Briefly animate color changes when the theme switches (skipped for reduced motion). */
function smoothThemeChange() {
    const d = document.documentElement;
    if (d.dataset.motion === "reduced" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    d.classList.add("theme-transition");
    window.setTimeout(() => d.classList.remove("theme-transition"), 320);
}
import { useToast } from "./ToastProvider.jsx";
import { tx } from "../i18n/tx.js";

// Defaults and options are shared with the API — see shared/preferences.js.
export { DEFAULT_PREFERENCES };

const GUEST_KEY = "guest-prefs";
const PreferencesContext = createContext(null);

export function PreferencesProvider({ children }) {
    const { user, setUser, status } = useAuth();
    const toast = useToast();
    const { i18n } = useTranslation();
    const [guest, setGuest] = useState(() => storage.get(GUEST_KEY, {}));
    const systemDark = useMediaQuery("(prefers-color-scheme: dark)");
    const pending = useRef(0);

    const prefs = useMemo(
        () => deepMerge(DEFAULT_PREFERENCES, status === "authenticated" ? user?.preferences ?? {} : guest),
        [status, user?.preferences, guest]
    );
    const resolvedTheme = prefs.theme === "system" ? (systemDark ? "dark" : "light") : prefs.theme;

    // Apply to the document. Also mirrored to localStorage so public/theme-init.js avoids a flash on reload.
    useEffect(() => {
        const d = document.documentElement;
        if (d.classList.contains("dark") !== (resolvedTheme === "dark")) smoothThemeChange();
        d.classList.toggle("dark", resolvedTheme === "dark");
        d.style.colorScheme = resolvedTheme;
        const accent = accentById(prefs.accent);
        d.dataset.accent = accent.id;
        d.style.setProperty("--accent-h", String(accent.hue));
        d.style.setProperty("--accent-c", String(accent.chroma));
        d.dataset.density = prefs.density;
        d.dataset.motion = prefs.motion;
        d.dataset.fontScale = prefs.accessibility.fontScale;
        if (prefs.accessibility.highContrast) d.dataset.contrast = "more";
        else delete d.dataset.contrast;
        d.dataset.underline = String(Boolean(prefs.accessibility.underlineLinks));
        storage.set("ui-prefs", {
            theme: prefs.theme,
            accent: prefs.accent,
            accentHue: accentById(prefs.accent).hue,
            accentChroma: accentById(prefs.accent).chroma,
            density: prefs.density,
            motion: prefs.motion,
            fontScale: prefs.accessibility.fontScale,
            highContrast: prefs.accessibility.highContrast,
            underlineLinks: prefs.accessibility.underlineLinks,
        });
    }, [resolvedTheme, prefs]);

    useEffect(() => {
        if (status === "authenticated" && prefs.language && i18n.resolvedLanguage !== prefs.language) i18n.changeLanguage(prefs.language);
    }, [status, prefs.language, i18n]);

    useEffect(() => {
        document.documentElement.lang = i18n.resolvedLanguage || "en";
    }, [i18n.resolvedLanguage]);

    /** Optimistically apply a (deep-partial) preference change and persist it. */
    const update = useCallback(
        async (patch, { silent = false } = {}) => {
            if (patch.language) i18n.changeLanguage(patch.language);
            if (status !== "authenticated") {
                setGuest((g) => {
                    const next = deepMerge(g, patch);
                    storage.set(GUEST_KEY, next);
                    return next;
                });
                return true;
            }
            const before = user;
            setUser((u) => (u ? { ...u, preferences: deepMerge(u.preferences ?? {}, patch) } : u));
            pending.current += 1;
            try {
                const d = await api.patch("/me/preferences", patch);
                // Only adopt the server copy once no newer edit is in flight (avoids flicker on fast toggling).
                if (pending.current === 1) setUser(d.user);
                if (!silent) toast.success(tx("Preferences saved"), undefined, { dedupeKey: "prefs-saved", duration: 1800 });
                return true;
            } catch (err) {
                setUser(before);
                toast.fromError(err, "Couldn't save your preference");
                return false;
            } finally {
                pending.current -= 1;
            }
        },
        [status, user, setUser, toast, i18n]
    );

    const fmt = useMemo(() => makeFormatters(prefs, i18n.resolvedLanguage), [prefs, i18n.resolvedLanguage]);

    const reducedMotion = prefs.motion === "reduced" ? "always" : prefs.motion === "full" ? "never" : "user";

    const value = useMemo(() => ({ prefs, update, resolvedTheme, fmt }), [prefs, update, resolvedTheme, fmt]);

    return (
        <PreferencesContext.Provider value={value}>
            <MotionConfig reducedMotion={reducedMotion}>{children}</MotionConfig>
        </PreferencesContext.Provider>
    );
}

export function usePreferences() {
    const ctx = useContext(PreferencesContext);
    if (!ctx) throw new Error("usePreferences must be used inside <PreferencesProvider>");
    return ctx;
}

/** Shortcut for the preference-aware date/number formatters. */
export const useFormat = () => usePreferences().fmt;
