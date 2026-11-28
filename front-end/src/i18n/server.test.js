import { afterAll, beforeAll, describe, expect, test } from "vitest";
import i18n from "./index.js";
import { translateFields, translateServer } from "./server.js";
import so from "./locales/so/server.json";

describe("translateServer (API messages in the user's language)", () => {
    beforeAll(() => i18n.changeLanguage("so"));
    afterAll(() => i18n.changeLanguage("en"));

    test("exact message", () => {
        expect(translateServer("Customer not found")).toBe("Macmiilka lama helin");
    });

    test("message with values keeps them in the right place", () => {
        expect(translateServer("Only 0 haaf of unexpired stock are available (expired stock is excluded — remove it with the “Expired” reason).")).toBe(
            "Kaydka aan dhicin waxaa ka jira 0 haaf oo keliya (kaydka dhacay lama iibin karo — ka saar adigoo dooranaya sababta “Dhacay”)."
        );
        expect(translateServer("Your order ORD-000002 was accepted")).toBe("Dalabkaaga ORD-000002 waa la aqbalay");
    });

    test("messages built from several sentences are translated sentence by sentence", () => {
        expect(translateServer("Promised: $50.00. Owes $120.00. Note: Friday")).toBe("La ballamiyay: $50.00. Waxaa lagu leeyahay $120.00. Qoraal: Friday");
    });

    test("a value that is itself a known phrase is translated too", () => {
        expect(translateServer("An administrator signed out a device from your account.")).toBe("Maamule ayaa qalab ka saaray akoonkaaga.");
    });

    test("a short template never swallows a whole long message", () => {
        // "{{0}} on {{1}}" (device names) used to match the full sign-in alert and the category text.
        expect(translateServer("Chrome on Windows signed in (confirmed with your 2FA code). If this wasn't you, secure your account now.")).toBe(
            "Chrome · Windows ayaa soo galay (waxaa lagu xaqiijiyay koodhkaaga xaqiijinta labada tallaabo). Haddii aanad adigu ahayn, hadda sug amniga akoonkaaga."
        );
        expect(translateServer("Customers' promised payments: a few days before, on the day, and every day while overdue")).not.toContain(" on the day");
        expect(translateServer("Chrome on Windows")).toBe("Chrome · Windows");
    });

    test("unknown text and non-strings pass through unchanged", () => {
        expect(translateServer("Some brand-new server message")).toBe("Some brand-new server message");
        expect(translateServer(undefined)).toBe(undefined);
    });

    test("field errors", () => {
        expect(translateFields({ name: "Enter a name", amount: "Must be more than 0" })).toEqual({ name: "Geli magac", amount: "Waa inay ka badnaataa 0" });
    });

    test("English stays English", async () => {
        await i18n.changeLanguage("en");
        expect(translateServer("Customer not found")).toBe("Customer not found");
        await i18n.changeLanguage("so");
    });
});

describe("server.json", () => {
    test("every translation keeps the English placeholders", () => {
        const ph = (s) => (s.match(/\{\{\d+\}\}/g) || []).sort().join();
        const bad = Object.entries(so).filter(([en, out]) => ph(en) !== ph(out));
        expect(bad).toEqual([]);
    });
});
