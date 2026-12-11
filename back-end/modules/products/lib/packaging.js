// @ts-check
/**
 * Packaging conversion engine (pure — no database access).
 *
 * A product's packaging levels form one chain, ordered from the SMALLEST level (index 0, the
 * "base unit") to the largest. Every level above the base declares `conversionQuantity`: how many
 * units of the next smaller level it contains. The base unit is the only authoritative stock unit;
 * every other quantity is derived:
 *
 *   Piece (base) · Box = 12 Piece · Carton = 2 Box · Big Carton = 4 Carton
 *   → conversionToBaseUnit: Piece 1, Box 12, Carton 24, Big Carton 96
 */

export const MAX_LEVELS = 8;
export const MAX_CONVERSION = 100_000;
export const MAX_TO_BASE = 1_000_000_000;

/**
 * @typedef {{ _id?: any, levelName: string, conversionQuantity?: number }} LevelInput
 * @typedef {{ levelName: string, conversionQuantity: number, conversionToBaseUnit: number, levelOrder: number, levelQuantityName: string | null }} LevelDerived
 */

const key = (/** @type {string} */ s) => s.trim().toLowerCase();

/**
 * Validate a chain (smallest → largest) and derive conversions.
 * @template {LevelInput} T
 * @param {T[]} levels
 * @returns {{ levels: (T & LevelDerived)[], errors: Record<string, string> }}
 */
export function buildHierarchy(levels) {
    /** @type {Record<string, string>} */
    const errors = {};
    if (!Array.isArray(levels) || levels.length === 0) return { levels: [], errors: { levels: "Add at least one packaging level" } };
    if (levels.length > MAX_LEVELS) return { levels: [], errors: { levels: `Use at most ${MAX_LEVELS} packaging levels` } };

    const seen = new Map();
    let toBase = 1;
    const out = levels.map((level, i) => {
        const name = String(level.levelName ?? "").trim();
        if (!name) errors[`levels.${i}.levelName`] = "Name this packaging level";
        else if (seen.has(key(name))) errors[`levels.${i}.levelName`] = `"${name}" is used twice`;
        else seen.set(key(name), i);

        let conversionQuantity = 1;
        if (i > 0) {
            const q = Number(level.conversionQuantity);
            if (!Number.isInteger(q) || q < 2) errors[`levels.${i}.conversionQuantity`] = `Enter how many ${levels[i - 1]?.levelName || "units"} one ${name || "package"} contains (a whole number of at least 2)`;
            else if (q > MAX_CONVERSION) errors[`levels.${i}.conversionQuantity`] = `At most ${MAX_CONVERSION.toLocaleString("en-US")}`;
            else conversionQuantity = q;
            toBase *= conversionQuantity;
            if (toBase > MAX_TO_BASE) errors[`levels.${i}.conversionQuantity`] = "This packaging is too large (over one billion base units)";
        }
        return {
            ...level,
            levelName: name,
            conversionQuantity,
            conversionToBaseUnit: toBase,
            levelOrder: i,
            levelQuantityName: i > 0 ? String(levels[i - 1].levelName ?? "").trim() : null,
        };
    });
    return { levels: out, errors };
}

/**
 * Convert a quantity in a level to base units. Quantities are whole numbers of the chosen level:
 * partial packages are expressed in the base unit instead.
 * @param {number} quantity
 * @param {{ conversionToBaseUnit: number }} level
 */
export function toBaseUnits(quantity, level) {
    if (!Number.isInteger(quantity) || quantity <= 0) throw new RangeError("Quantity must be a positive whole number");
    const base = quantity * level.conversionToBaseUnit;
    if (!Number.isSafeInteger(base)) throw new RangeError("Quantity is too large");
    return base;
}

/**
 * Two views of a base-unit quantity:
 *  - `packed`: greedy split into the largest packages first (e.g. 463 → 4 Big Carton, 3 Carton, 0 Box, 7 Piece)
 *  - `equivalents`: the whole quantity expressed in each level (e.g. 463 Piece = 4 Big Carton + 79 Piece)
 * @param {number} baseQuantity
 * @param {{ _id?: any, levelName: string, conversionToBaseUnit: number }[]} levels smallest → largest
 */
export function breakdown(baseQuantity, levels) {
    const qty = Math.max(0, Math.trunc(baseQuantity));
    let rest = qty;
    const packed = [...levels].reverse().map((l) => {
        const count = Math.floor(rest / l.conversionToBaseUnit);
        rest -= count * l.conversionToBaseUnit;
        return { levelId: l._id ? String(l._id) : null, levelName: l.levelName, count };
    });
    const equivalents = levels.map((l) => ({
        levelId: l._id ? String(l._id) : null,
        levelName: l.levelName,
        whole: Math.floor(qty / l.conversionToBaseUnit),
        remainderBase: qty % l.conversionToBaseUnit,
        exact: qty / l.conversionToBaseUnit,
    }));
    return { baseQuantity: qty, packed, equivalents };
}

/**
 * Whole vs partial packaging: an operation entered in the base unit of a product that HAS larger
 * packaging breaks packages (partial). Whole numbers of a larger level are whole-package operations.
 * A product with a single level only ever has whole operations.
 * @param {{ levelOrder: number }} level
 * @param {number} levelCount
 * @returns {"whole" | "partial"}
 */
export const classifyOperation = (level, levelCount) => (level.levelOrder === 0 && levelCount > 1 ? "partial" : "whole");

/**
 * COST PRICES are system-controlled: only the BIGGEST packaging's cost is entered; every smaller
 * level is derived from it with its conversion to the base unit, with no rounding along the way:
 *   cost(level) = cost(biggest) × conversionToBaseUnit(level) ÷ conversionToBaseUnit(biggest)
 * Costs are in cost units (1/10,000 of the currency) and may be fractional for derived levels.
 * Selling prices are independent and never touched here.
 */

/**
 * The cost of the biggest level: the one given for it; otherwise scaled up from the biggest LOWER
 * level that has a cost (older data, or a new bigger packaging added on top).
 * @param {{ conversionToBaseUnit: number, costPrice?: number | null }[]} levels smallest → largest
 */
export function resolveTopCost(levels) {
    const top = levels[levels.length - 1];
    if (!top) return 0;
    if ((top.costPrice ?? 0) > 0) return Number(top.costPrice);
    for (let i = levels.length - 2; i >= 0; i--) {
        const l = levels[i];
        if ((l.costPrice ?? 0) > 0) return (Number(l.costPrice) * top.conversionToBaseUnit) / l.conversionToBaseUnit;
    }
    return 0;
}

/**
 * Every level's cost from the biggest level's cost.
 * @param {{ conversionToBaseUnit: number }[]} levels smallest → largest
 * @param {number} topCost cost units
 */
export function deriveCosts(levels, topCost) {
    const top = levels[levels.length - 1];
    return levels.map((l) => (topCost > 0 && top ? (topCost * l.conversionToBaseUnit) / top.conversionToBaseUnit : 0));
}
