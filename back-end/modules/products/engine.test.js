// Pure-logic tests for the Products module engines (no database).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { breakdown, buildHierarchy, classifyOperation, toBaseUnits } from "./lib/packaging.js";
import { addAtCost, costFromUnits, costToUnits, priceToMinor, removeAtAverage, toScaled } from "./lib/money.js";
import { allocateFefo } from "./lib/allocation.js";
import { normalizeName, similarity } from "./lib/names.js";

const chain = () => buildHierarchy([{ levelName: "Piece" }, { levelName: "Box", conversionQuantity: 12 }, { levelName: "Carton", conversionQuantity: 2 }, { levelName: "Big Carton", conversionQuantity: 4 }]);

describe("packaging conversion engine", () => {
    test("derives every relationship from next-smaller conversions", () => {
        const { levels, errors } = chain();
        assert.deepEqual(errors, {});
        const to = Object.fromEntries(levels.map((l) => [l.levelName, l.conversionToBaseUnit]));
        assert.deepEqual(to, { Piece: 1, Box: 12, Carton: 24, "Big Carton": 96 });
        assert.equal(to["Big Carton"] / to.Carton, 4);
        assert.equal(to["Big Carton"] / to.Box, 8);
        assert.equal(to.Carton / to.Box, 2);
        assert.equal(levels[1].levelQuantityName, "Piece");
    });

    test("1 Big Carton = 96, 5 Big Cartons = 480; -5 pieces = 475; -1 box = 463", () => {
        const { levels } = chain();
        const [piece, box, , big] = levels;
        assert.equal(toBaseUnits(1, big), 96);
        let stock = toBaseUnits(5, big);
        assert.equal(stock, 480);
        stock -= toBaseUnits(5, piece);
        assert.equal(stock, 475);
        stock -= toBaseUnits(1, box);
        assert.equal(stock, 463);
        const { packed, equivalents } = breakdown(stock, levels);
        assert.deepEqual(packed.map((p) => [p.levelName, p.count]), [["Big Carton", 4], ["Carton", 3], ["Box", 0], ["Piece", 7]]);
        assert.deepEqual(equivalents.find((e) => e.levelName === "Box"), { levelId: null, levelName: "Box", whole: 38, remainderBase: 7, exact: 463 / 12 });
    });

    test("partial box: removing 5 of 12 pieces leaves 7 and the total stays consistent", () => {
        const { levels } = chain();
        const [piece, box] = levels;
        let stock = toBaseUnits(1, box);
        // Opening the box changes nothing: stock is counted in pieces either way.
        assert.equal(stock, 12);
        stock -= toBaseUnits(5, piece);
        assert.equal(stock, 7);
        assert.deepEqual(breakdown(stock, levels).packed.at(-1), { levelId: null, levelName: "Piece", count: 7 });
        assert.equal(classifyOperation(piece, levels.length), "partial");
        assert.equal(classifyOperation(box, levels.length), "whole");
        assert.equal(classifyOperation(levels[0], 1), "whole", "single-level products only have whole operations");
    });

    test("rejects invalid hierarchies", () => {
        assert.ok(buildHierarchy([]).errors.levels);
        assert.ok(buildHierarchy([{ levelName: "Piece" }, { levelName: "Box", conversionQuantity: 0 }]).errors["levels.1.conversionQuantity"]);
        assert.ok(buildHierarchy([{ levelName: "Piece" }, { levelName: "Box", conversionQuantity: 1 }]).errors["levels.1.conversionQuantity"]);
        assert.ok(buildHierarchy([{ levelName: "Piece" }, { levelName: "Box", conversionQuantity: 2.5 }]).errors["levels.1.conversionQuantity"]);
        assert.ok(buildHierarchy([{ levelName: "Piece" }, { levelName: "piece", conversionQuantity: 2 }]).errors["levels.1.levelName"]);
        assert.ok(buildHierarchy([{ levelName: "" }]).errors["levels.0.levelName"]);
        assert.throws(() => toBaseUnits(1.5, { conversionToBaseUnit: 12 }));
        assert.throws(() => toBaseUnits(0, { conversionToBaseUnit: 12 }));
    });
});

describe("money and weighted average cost", () => {
    test("(100 × 2 + 100 × 3) / 200 = 2.50", () => {
        const first = addAtCost({ quantity: 0, value: 0 }, { quantity: 100, value: costToUnits(2) * 100 });
        const second = addAtCost(first, { quantity: 100, value: costToUnits(3) * 100 });
        assert.equal(second.quantity, 200);
        assert.equal(costFromUnits(second.averageCost), 2.5);
    });

    test("removals keep the average; emptying keeps the last average with zero value", () => {
        const s = addAtCost({ quantity: 0, value: 0 }, { quantity: 200, value: costToUnits(2.5) * 200 });
        const r = removeAtAverage(s, 50);
        assert.equal(r.quantity, 150);
        assert.equal(costFromUnits(r.averageCost), 2.5);
        const empty = removeAtAverage(r, 150);
        assert.equal(empty.value, 0);
        assert.equal(costFromUnits(empty.averageCost), 2.5);
    });

    test("scaled parsing rejects extra decimals and bad input", () => {
        assert.equal(priceToMinor("1.30"), 130);
        assert.equal(priceToMinor(1.3), 130);
        assert.equal(toScaled("0.0833", 4), 833);
        assert.throws(() => priceToMinor("1.305"));
        assert.throws(() => priceToMinor("-1"));
        assert.throws(() => priceToMinor("abc"));
    });
});

describe("FEFO allocation", () => {
    const now = new Date("2027-02-01T00:00:00Z");
    const batches = [
        { _id: "b3", remainingQuantity: 150, expiresAt: new Date("2027-06-20T23:59:59Z"), receivedAt: new Date("2026-12-03") },
        { _id: "b1", remainingQuantity: 100, expiresAt: new Date("2027-01-15T23:59:59Z"), receivedAt: new Date("2026-12-01") },
        { _id: "b2", remainingQuantity: 200, expiresAt: new Date("2027-03-10T23:59:59Z"), receivedAt: new Date("2026-12-02") },
        { _id: "bn", remainingQuantity: 50, expiresAt: null, receivedAt: new Date("2026-11-01") },
    ];

    test("takes the soonest-expiring unexpired batch first, skips expired, no-expiry last", () => {
        const r = allocateFefo(batches, 250, { now });
        assert.deepEqual(r.allocations.map((a) => [a.batch._id, a.quantity]), [["b2", 200], ["b3", 50]]);
        assert.equal(r.shortfall, 0);
        assert.equal(r.available, 400);
    });

    test("reports a shortfall instead of going negative", () => {
        const r = allocateFefo(batches, 1000, { now });
        assert.equal(r.shortfall, 600);
    });

    test("expired write-offs draw only from expired batches", () => {
        const r = allocateFefo(batches, 100, { now, onlyExpired: true });
        assert.deepEqual(r.allocations.map((a) => a.batch._id), ["b1"]);
    });
});

describe("duplicate names", () => {
    test("normalizes case, spacing, punctuation and accents", () => {
        assert.equal(normalizeName("  Coca-Cola   330ML "), "coca cola 330ml");
        assert.equal(normalizeName("Café Noir"), "cafe noir");
    });
    test("scores near-duplicates high and different products low", () => {
        assert.ok(similarity("coca cola 330ml", "cocacola 330ml") >= 0.8);
        assert.ok(similarity("rice basmati 5kg", "basmati rice 5kg") >= 0.8);
        assert.ok(similarity("coca cola 330ml", "sugar 1kg") < 0.5);
    });
});
