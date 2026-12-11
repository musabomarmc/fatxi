/**
 * Locale/timezone-aware formatting driven by the user's preferences.
 * timezone "auto" follows the device; dateFormat / timeFormat come from Settings → General.
 */
export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const LOCALES = { en: "en-US", so: "so-SO" };

// Browsers such as Chrome ship no Somali data for Intl and silently answer in English,
// so relative times and medium dates are worded here.
const SO_MONTHS = ["Jan", "Feb", "Mar", "Abr", "May", "Jun", "Lul", "Ogo", "Seb", "Okt", "Nof", "Dis"];
const SO_UNITS = { minute: ["daqiiqo", "daqiiqo"], hour: ["saac", "saacadood"], day: ["maalin", "maalmood"], week: ["toddobaad", "toddobaad"] };

function somaliRelative(n, unit) {
    if (unit === "second") return "hadda";
    if (unit === "day" && n === -1) return "shalay";
    if (unit === "day" && n === 1) return "berri";
    const count = Math.abs(n);
    return `${count} ${SO_UNITS[unit][count === 1 ? 0 : 1]} ${n < 0 ? "ka hor" : "kadib"}`;
}

export function makeFormatters(prefs = {}, language = "en") {
    const locale = LOCALES[language] || "en-US";
    const timeZone = prefs.timezone && prefs.timezone !== "auto" ? prefs.timezone : undefined;
    const hour12 = (prefs.timeFormat || "12h") === "12h";
    const dateStyle = prefs.dateFormat || "medium";

    const safe = (fn) => (value) => {
        if (value === null || value === undefined || value === "") return "—";
        const d = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(d.getTime())) return "—";
        try {
            return fn(d);
        } catch {
            return d.toISOString();
        }
    };

    const isoDate = (d) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

    const somaliDate = (d) => {
        const [year, month, day] = isoDate(d).split("-").map(Number);
        return `${day} ${SO_MONTHS[month - 1]} ${year}`;
    };

    const date = safe((d) => {
        if (dateStyle === "iso") return isoDate(d);
        if (dateStyle !== "short" && language === "so") return somaliDate(d);
        return new Intl.DateTimeFormat(locale, { timeZone, dateStyle: dateStyle === "short" ? "short" : "medium" }).format(d);
    });
    const time = safe((d) => new Intl.DateTimeFormat(locale, { timeZone, hour: "numeric", minute: "2-digit", hour12 }).format(d));
    const dateTime = safe((d) => `${date(d)}, ${time(d)}`);
    const weekdayLong = safe((d) => new Intl.DateTimeFormat(locale, { timeZone, weekday: "long", month: "long", day: "numeric" }).format(d));
    /** For "YYYY-MM-DD" day keys coming from the server (UTC days). */
    const dayShort = safe((d) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "short", day: "numeric" }).format(d));

    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    const formatRelative = (n, unit) => (language === "so" ? somaliRelative(n, unit) : rtf.format(n, unit));
    const relative = safe((d) => {
        const diff = (d.getTime() - Date.now()) / 1000;
        const abs = Math.abs(diff);
        if (abs < 45) return formatRelative(0, "second");
        const units = [
            ["minute", 60, 3600],
            ["hour", 3600, 86400],
            ["day", 86400, 604800],
            ["week", 604800, 2629800],
        ];
        for (const [unit, size, limit] of units) if (abs < limit) return formatRelative(Math.round(diff / size), unit);
        return date(d);
    });

    const number = (n, opts) => new Intl.NumberFormat(locale, opts).format(n ?? 0);
    const hourIn = (d = new Date()) => Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hour12: false }).format(d)) % 24;

    return { date, time, dateTime, relative, weekdayLong, dayShort, number, hourIn, timeZone: timeZone || deviceTimeZone(), locale };
}

/** "Today" / "Yesterday" / formatted date bucket for grouping lists. */
export function dayBucket(value, fmt) {
    const key = (x) => new Intl.DateTimeFormat("en-CA", { timeZone: fmt.timeZone }).format(x);
    const k = key(new Date(value));
    if (k === key(new Date())) return "Today";
    if (k === key(new Date(Date.now() - 86400000))) return "Yesterday";
    return fmt.date(value);
}

export const initials = (name = "") =>
    name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase())
        .join("") || "?";
