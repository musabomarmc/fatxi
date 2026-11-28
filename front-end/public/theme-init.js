// Runs synchronously before the app renders to avoid a flash of the wrong theme.
(function () {
    try {
        var p = JSON.parse(localStorage.getItem("ui-prefs") || "{}");
        var d = document.documentElement;
        var dark = p.theme === "dark" || ((!p.theme || p.theme === "system") && matchMedia("(prefers-color-scheme: dark)").matches);
        d.classList.toggle("dark", dark);
        d.style.colorScheme = dark ? "dark" : "light";
        d.dataset.accent = p.accent || "fatxi"; // brand default (shared/preferences.js)
        // Accent hue/chroma are saved by the app (from shared/preferences.js) so first paint matches.
        if (typeof p.accentHue === "number") d.style.setProperty("--accent-h", String(p.accentHue));
        if (typeof p.accentChroma === "number") d.style.setProperty("--accent-c", String(p.accentChroma));
        if (p.density) d.dataset.density = p.density;
        if (p.fontScale) d.dataset.fontScale = p.fontScale;
        if (p.motion) d.dataset.motion = p.motion;
        if (p.highContrast) d.dataset.contrast = "more";
        if (p.underlineLinks) d.dataset.underline = "true";
    } catch {
        /* storage unavailable — defaults apply */
    }
})();
