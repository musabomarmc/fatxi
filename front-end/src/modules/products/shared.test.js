import { describe, expect, test } from "vitest";
import { levelRowsFrom, levelsPayload, newLevelRow, operationKind, packedText } from "./shared.js";

const product = {
    levels: [
        { id: "p", levelName: "Piece", levelOrder: 0, conversionQuantity: 1, conversionToBaseUnit: 1, barcode: null, wholesalePrice: 1.3 },
        { id: "b", levelName: "Box", levelOrder: 1, conversionQuantity: 12, conversionToBaseUnit: 12, barcode: "B1", wholesalePrice: 14 },
    ],
};

describe("products module helpers", () => {
    test("base-unit operations on multi-level products are partial; packages are whole", () => {
        expect(operationKind(product, "p")).toBe("partial");
        expect(operationKind(product, "b")).toBe("whole");
        expect(operationKind({ levels: [product.levels[0]] }, "p")).toBe("whole");
    });

    test("packed stock text skips empty levels", () => {
        expect(packedText({ packed: [{ levelName: "Box", count: 3 }, { levelName: "Piece", count: 0 }] })).toBe("3 Box");
        expect(packedText({ packed: [{ levelName: "Box", count: 0 }] })).toBe("Empty");
    });

    test("editor rows round-trip to the API payload (no conversion on the base level)", () => {
        const rows = [...levelRowsFrom(product.levels), newLevelRow({ levelName: "Carton", conversionQuantity: "2" })];
        const payload = levelsPayload(rows);
        expect(payload[0]).toEqual({ id: "p", levelName: "Piece", barcode: null, wholesalePrice: "1.3" });
        expect(payload[1].conversionQuantity).toBe(12);
        expect(payload[2]).toMatchObject({ levelName: "Carton", conversionQuantity: 2 });
        expect(payload[2].id).toBeUndefined();
    });
});
