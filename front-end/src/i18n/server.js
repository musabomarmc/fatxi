import i18n from "./index.js";
import so from "./locales/so/server.json";

/**
 * translateServer(text) — show a message written by the API (errors, notifications, ledger lines,
 * activity labels) in the user's language.
 *
 * The server always writes English. locales/<lang>/server.json maps each English message to its
 * translation; dynamic parts are written {{0}}, {{1}} … in the order they appear in the English
 * text, e.g. "Only {{0}} {{1}} in stock." → "Kaydka waxaa ku jira {{0}} {{1}} oo keliya."
 * Lookup order: exact entry → template entry → the interface dictionary (ui.json) → sentence by
 * sentence (messages are often built from several sentences). Anything unknown stays English, so
 * a new server message never breaks the screen — add it to server.json.
 */
const TABLES = { so };
const compiled = new Map(); // lang → { exact, patterns, cache }

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function compile(lang) {
    if (compiled.has(lang)) return compiled.get(lang);
    const table = TABLES[lang];
    if (!table) return null;
    const exact = new Map();
    const patterns = [];
    for (const [en, out] of Object.entries(table)) {
        if (!/\{\{\d+\}\}/.test(en)) {
            exact.set(en, out);
            continue;
        }
        const order = [];
        const source = escapeRe(en).replace(/\\\{\\\{(\d+)\\\}\\\}/g, (_, n) => {
            order.push(Number(n));
            return "(.+?)";
        });
        // More literal text = more specific; try those first.
        patterns.push({ re: new RegExp(`^${source}$`, "s"), order, out, weight: en.replace(/\{\{\d+\}\}/g, "").length });
    }
    patterns.sort((a, b) => b.weight - a.weight);
    const entry = { exact, patterns, cache: new Map() };
    compiled.set(lang, entry);
    return entry;
}

function lookup(text, t, depth) {
    const hit = t.exact.get(text);
    if (hit !== undefined) return hit;
    for (const p of t.patterns) {
        // A short template such as "{{0}} on {{1}}" must not swallow a whole long message: at the top
        // level its fixed text has to be a real part of the text (the sentence split handles the rest).
        if (depth === 0 && text.length > 40 && p.weight < text.length * 0.3) continue;
        const m = p.re.exec(text);
        if (!m) continue;
        const values = {};
        p.order.forEach((n, i) => {
            const v = m[i + 1];
            // A value can itself be a known phrase (e.g. "a device", "Chrome on Windows").
            values[n] = depth < 1 ? lookup(v, t, depth + 1) ?? v : v;
        });
        return p.out.replace(/\{\{(\d+)\}\}/g, (_, n) => values[n] ?? "");
    }
    if (i18n.exists(text, { ns: "ui", keySeparator: false, nsSeparator: false })) return i18n.t(text, { ns: "ui", keySeparator: false, nsSeparator: false });
    return null;
}

export function translateServer(text) {
    if (typeof text !== "string" || !text.trim()) return text;
    const lang = i18n.resolvedLanguage || i18n.language;
    const t = compile(lang);
    if (!t) return text;
    if (t.cache.has(text)) return t.cache.get(text);
    let out = lookup(text, t, 0);
    if (out === null) {
        // Sentence by sentence: "Promised: $5. Owes $20. Note: …"
        const parts = text.split(/(?<=[.!?])\s+(?=[A-Z“"(])/);
        if (parts.length > 1) {
            let changed = false;
            const done = parts.map((s) => {
                const r = lookup(s, t, 0);
                if (r !== null) changed = true;
                return r ?? s;
            });
            if (changed) out = done.join(" ");
        }
    }
    out ??= text;
    if (t.cache.size > 2000) t.cache.clear();
    t.cache.set(text, out);
    return out;
}

/** Field errors from the API ({ name: "Enter a name" }) in the user's language. */
export const translateFields = (fields) => (fields && typeof fields === "object" ? Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, translateServer(v)])) : fields);
