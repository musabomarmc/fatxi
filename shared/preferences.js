// @ts-check
/**
 * SINGLE SOURCE OF TRUTH for user-preference options and defaults.
 *
 * Imported by the API (Mongoose schema + request validation) and by the web app (settings UI,
 * theme application, defaults for signed-out visitors). Change an option here and both sides
 * follow — never re-declare these lists anywhere else.
 *
 * This file must stay dependency-free and environment-neutral (no Node or browser APIs).
 */

/** @typedef {{ code: string, label: string }} Language */
/** @typedef {{ id: string, label: string, hue: number, chroma: number }} Accent */

/**
 * Interface languages. Adding one also needs front-end/src/i18n/locales/<code>/translation.json
 * (registered in front-end/src/i18n/index.js); missing keys fall back to English.
 * @type {readonly Language[]}
 */
export const LANGUAGES = Object.freeze([
    { code: "en", label: "English" },
    { code: "so", label: "Soomaali" },
]);

/**
 * Accent colors as OKLCH hue + chroma. Lightness comes from the active theme, so contrast is
 * correct in light and dark mode for every accent. Add or replace presets freely.
 * @type {readonly Accent[]}
 */
export const ACCENTS = Object.freeze([
    // Fatxi Store brand colours (from the neon logo): royal blue #2F5BFF, cyan #1FC8FF, violet #8E2DF5.
    { id: "fatxi", label: "Fatxi blue", hue: 266, chroma: 0.22 },
    { id: "cyan", label: "Fatxi cyan", hue: 225, chroma: 0.15 },
    { id: "lime", label: "Lime", hue: 128, chroma: 0.19 },
    { id: "indigo", label: "Indigo", hue: 277, chroma: 0.2 },
    { id: "violet", label: "Violet", hue: 300, chroma: 0.21 },
    { id: "blue", label: "Blue", hue: 255, chroma: 0.18 },
    { id: "emerald", label: "Emerald", hue: 160, chroma: 0.14 },
    { id: "rose", label: "Rose", hue: 12, chroma: 0.2 },
    { id: "amber", label: "Amber", hue: 60, chroma: 0.15 },
    { id: "slate", label: "Slate", hue: 260, chroma: 0.03 },
]);

/** Allowed values for every enumerated preference. */
export const OPTIONS = Object.freeze({
    theme: ["light", "dark", "system"],
    accent: ACCENTS.map((a) => a.id),
    density: ["comfortable", "compact"],
    motion: ["system", "full", "reduced"],
    language: LANGUAGES.map((l) => l.code),
    dateFormat: ["medium", "short", "iso"],
    timeFormat: ["12h", "24h"],
    weekStart: ["monday", "sunday"],
    profileVisibility: ["public", "members", "private"],
    fontScale: ["sm", "md", "lg"],
});

/**
 * Defaults for a new account (and for signed-out visitors in the browser).
 * Per-category notification choices are resolved from the server's category registry.
 */
export const DEFAULT_PREFERENCES = Object.freeze({
    theme: "system",
    accent: "fatxi",
    density: "comfortable",
    motion: "system",
    sidebarCollapsed: false,
    language: "en",
    timezone: "auto", // "auto" = follow the device
    dateFormat: "medium",
    timeFormat: "12h",
    weekStart: "monday",
    notifications: {
        inApp: true,
        email: true,
        push: false,
        sound: true,
        dnd: { enabled: false, start: "22:00", end: "07:00" },
        categories: {},
    },
    privacy: { profileVisibility: "members", showEmail: false, activityStatus: true },
    accessibility: { fontScale: "md", underlineLinks: false, highContrast: false },
});

/** @param {string} id */
export const accentById = (id) => ACCENTS.find((a) => a.id === id) ?? ACCENTS[0];
