import { describe, expect, it } from "vitest";
import { amountFromMinor, calculateInvoice, parseAmountMinor, parseQuantity } from "./invoiceCalculations.js";

describe("invoice calculations", () => {
    it("uses configured currency precision and whole-number quantities", () => {
        expect(parseQuantity("1.5").valid).toBe(false);
        expect(parseQuantity("0").valid).toBe(false);
        expect(parseQuantity("2")).toEqual({ valid: true, value: 2 });
        expect(parseAmountMinor("1.005", 3)).toEqual({ valid: true, value: 1005 });
        expect(parseAmountMinor(".5", 2)).toEqual({ valid: true, value: 50 });
        expect(parseAmountMinor("1.001", 2).valid).toBe(false);
        expect(amountFromMinor(2010, 3)).toBe(2.01);

        const invoice = calculateInvoice(
            [{ unitPrice: 1.005, unitCost: 0.755, quantity: "2", discount: "0" }],
            "",
            3,
        );
        expect(invoice.profitMinor).toBe(500);
    });

    it("rejects a line discount above its gross instead of silently reducing the line to zero", () => {
        const invoice = calculateInvoice(
            [{ unitPrice: 28.75, unitCost: 24.75, quantity: "1", discount: "700" }],
            "",
            2,
        );

        expect(invoice.valid).toBe(false);
        expect(invoice.lines[0].discountValid).toBe(false);
        expect(amountFromMinor(invoice.subtotalMinor, 2)).toBe(28.75);
        expect(invoice.profitMinor).toBe(null);
    });

    it("deducts line and invoice discounts from profit and allocates invoice discounts exactly", () => {
        const invoice = calculateInvoice(
            [
                { unitPrice: 10, unitCost: 6, quantity: "1", discount: "1" },
                { unitPrice: 20, unitCost: 12, quantity: "1", discount: "0" },
            ],
            "3",
            2,
        );

        expect(invoice.valid).toBe(true);
        expect(invoice.subtotalMinor).toBe(2900);
        expect(invoice.totalMinor).toBe(2600);
        expect(invoice.profitMinor).toBe(800);
        expect(invoice.lines.map((line) => line.profitMinor)).toEqual([207, 593]);
        expect(invoice.lines.reduce((sum, line) => sum + line.profitMinor, 0)).toBe(invoice.profitMinor);
    });

    it("rejects invalid invoice discounts and does not apply them to the preview", () => {
        const invoice = calculateInvoice(
            [{ unitPrice: 10, unitCost: 6, quantity: "1", discount: "0" }],
            "11",
            2,
        );

        expect(invoice.valid).toBe(false);
        expect(invoice.invoiceDiscountValid).toBe(false);
        expect(invoice.totalMinor).toBe(1000);
        expect(invoice.profitMinor).toBe(null);
    });

    it("does not report profit without a known cost and rejects a negative cost", () => {
        const unknownCost = calculateInvoice(
            [{ unitPrice: 10, quantity: "1", discount: "0" }],
            "",
            2,
        );
        const negativeCost = calculateInvoice(
            [{ unitPrice: 10, unitCost: -1, quantity: "1", discount: "0" }],
            "",
            2,
        );

        expect(unknownCost.valid).toBe(true);
        expect(unknownCost.profitMinor).toBe(null);
        expect(negativeCost.valid).toBe(false);
    });
});
