import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import en from "./locales/en/translation.json";
import so from "./locales/so/translation.json";
import soUi from "./locales/so/ui.json";

import { LANGUAGES } from "@shared/preferences.js";

/**
 * Translations. English is the source language; missing keys fall back to it.
 * To add a language: add it to LANGUAGES in shared/preferences.js (API and UI both follow),
 * create locales/<code>/translation.json, and import it in RESOURCES below.
 */
export { LANGUAGES };

// "ui": interface text keyed by its English wording (see tx.js). English needs no file.
const RESOURCES = { en: { translation: en, ui: {} }, so: { translation: so, ui: soUi } };
if (import.meta.env.DEV) {
    for (const { code } of LANGUAGES) if (!RESOURCES[code]) console.warn(`[i18n] No translation file for "${code}" — it will fall back to English.`);
}

i18n.use(LanguageDetector)
    .use(initReactI18next)
    .init({
        resources: RESOURCES,
        fallbackLng: "en",
        supportedLngs: LANGUAGES.map((l) => l.code),
        interpolation: { escapeValue: false }, // React already escapes output
        detection: { order: ["localStorage", "navigator"], caches: ["localStorage"], lookupLocalStorage: "lang" },
    });

export default i18n;
