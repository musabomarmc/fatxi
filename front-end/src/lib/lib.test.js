import { describe, expect, test } from "vitest";
import { deepMerge, safeRedirect } from "./utils.js";
import { meetsPasswordRules, passwordScore } from "./password.js";
import { inQuietHours } from "./notify.js";
import { makeFormatters } from "./format.js";

describe("safeRedirect (open-redirect protection)", () => {
    test.each([
        ["/settings/security", "/settings/security"],
        ["/profile?tab=edit", "/profile?tab=edit"],
        ["//evil.com", "/"],
        ["/\\evil.com", "/"],
        ["https://evil.com", "/"],
        ["javascript:alert(1)", "/"],
        ["/sign-in?next=/x", "/"],
        [null, "/"],
    ])("%s → %s", (input, expected) => expect(safeRedirect(input)).toBe(expected));
});

describe("password rules mirror the server", () => {
    test("accepts what the server accepts", () => {
        expect(meetsPasswordRules("Str0ngPassword!")).toBe(true);
        expect(meetsPasswordRules("Abcdefg1")).toBe(true);
    });
    test("rejects what the server rejects", () => {
        for (const bad of ["short1A", "alllowercase1", "ALLUPPERCASE1", "NoNumbersHere"]) expect(meetsPasswordRules(bad)).toBe(false);
    });
    test("scores obvious passwords as weak", () => {
        expect(passwordScore("Password1")).toBe(1);
        expect(passwordScore("Tr1cky-Horse-Battery!")).toBe(4);
    });
});

describe("deepMerge", () => {
    test("merges nested objects without dropping siblings; arrays replace", () => {
        const base = { a: { b: 1, c: 2 }, list: [1, 2] };
        expect(deepMerge(base, { a: { c: 3 }, list: [9] })).toEqual({ a: { b: 1, c: 3 }, list: [9] });
        expect(base.a.c).toBe(2);
    });
});

describe("quiet hours (same rule as the server)", () => {
    const prefs = (start, end) => ({ timezone: "UTC", notifications: { dnd: { enabled: true, start, end } } });
    test("window crossing midnight", () => {
        expect(inQuietHours(prefs("22:00", "07:00"), new Date("2026-01-01T23:30:00Z"))).toBe(true);
        expect(inQuietHours(prefs("22:00", "07:00"), new Date("2026-01-01T06:59:00Z"))).toBe(true);
        expect(inQuietHours(prefs("22:00", "07:00"), new Date("2026-01-01T12:00:00Z"))).toBe(false);
    });
    test("disabled means never quiet", () => {
        expect(inQuietHours({ notifications: { dnd: { enabled: false } } })).toBe(false);
    });
});

describe("formatters respect preferences", () => {
    test("ISO date format and time zone", () => {
        const f = makeFormatters({ dateFormat: "iso", timezone: "Asia/Tokyo", timeFormat: "24h" });
        expect(f.date("2026-01-01T20:00:00Z")).toBe("2026-01-02");
        expect(f.time("2026-01-01T20:00:00Z")).toBe("05:00");
    });
    test("Somali relative times and dates don't depend on the browser's Intl data", () => {
        const f = makeFormatters({ timezone: "UTC" }, "so");
        const ago = (minutes) => f.relative(new Date(Date.now() - minutes * 60_000));
        expect(ago(0)).toBe("hadda");
        expect(ago(10)).toBe("10 daqiiqo ka hor");
        expect(ago(60)).toBe("1 saac ka hor");
        expect(ago(180)).toBe("3 saacadood ka hor");
        expect(ago(24 * 60)).toBe("shalay");
        expect(ago(14 * 24 * 60)).toBe("2 toddobaad ka hor");
        expect(f.relative(new Date(Date.now() + 5 * 3600_000))).toBe("5 saacadood kadib");
        expect(f.date("2026-12-09T10:00:00Z")).toBe("9 Dis 2026");
    });
    test("invalid values render a dash instead of crashing", () => {
        expect(makeFormatters().date("not a date")).toBe("—");
    });
});

describe("shared configuration stays consistent", () => {
    test("every language in shared/preferences.js has a translation file", async () => {
        const { LANGUAGES } = await import("@shared/preferences.js");
        const files = Object.keys(import.meta.glob("../i18n/locales/*/translation.json"));
        for (const { code } of LANGUAGES) expect(files).toContain(`../i18n/locales/${code}/translation.json`);
    });
    test("accent ids are unique and defaults are valid options", async () => {
        const { ACCENTS, OPTIONS, DEFAULT_PREFERENCES } = await import("@shared/preferences.js");
        expect(new Set(ACCENTS.map((a) => a.id)).size).toBe(ACCENTS.length);
        for (const key of ["theme", "accent", "density", "motion", "language", "dateFormat", "timeFormat", "weekStart"]) {
            expect(OPTIONS[key]).toContain(DEFAULT_PREFERENCES[key]);
        }
    });
});
