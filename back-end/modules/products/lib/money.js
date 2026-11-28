// @ts-check
/**
 * Money and cost arithmetic with scaled integers (no floating-point drift, no extra dependency).
 *
 *  - Selling prices are stored in the currency's MINOR unit (e.g. cents): 1.30 → 130.
 *  - Costs are stored in COST UNITS = 1/10,000 of the major unit, because a cost per base unit
 *    is often a fraction of a cent (a 12-piece box at 1.00 = 0.083333… per piece): 2.5 → 25000.
 *  - Inventory value is the sum of cost units; average cost = round(value / quantity).
 *
 * Rounding is half away from zero at the stated scale.
 */

import { badRequest } from "../../../utils/AppError.js";

export const COST_SCALE = 10_000;
export const COST_DECIMALS = 4;

const currencyDecimals = () => {
    const d = Number(process.env.PRODUCTS_CURRENCY_DECIMALS ?? 2);
    return Number.isInteger(d) && d >= 0 && d <= 3 ? d : 2;
};
export const PRICE_DECIMALS = currencyDecimals();
export const PRICE_SCALE = 10 ** PRICE_DECIMALS;
export const CURRENCY = /^[A-Z]{3}$/.test(process.env.PRODUCTS_CURRENCY ?? "") ? /** @type {string} */ (process.env.PRODUCTS_CURRENCY) : "USD";

/** Round half away from zero. @param {number} x */
export const roundHalf = (x) => Math.sign(x) * Math.round(Math.abs(x));

/** Parse a decimal amount at a scale; rejects more decimals than the scale allows. @param {number|string} value @param {number} decimals */
export function toScaled(value, decimals) {
    const s = typeof value === "number" ? value.toFixed(Math.min(10, decimals + 4)) : String(value).trim();
    if (!/^\d+(\.\d+)?$/.test(s)) throw new RangeError("Enter a valid non-negative amount");
    const [int, frac = ""] = s.split(".");
    const significant = frac.replace(/0+$/, "");
    if (significant.length > decimals) throw new RangeError(`Use at most ${decimals} decimal places`);
    const scaled = Number(int) * 10 ** decimals + Number(significant.padEnd(decimals, "0") || 0);
    if (!Number.isSafeInteger(scaled)) throw new RangeError("Amount is too large");
    return scaled;
}

/** @param {number} scaled @param {number} decimals */
export const fromScaled = (scaled, decimals) => Number((scaled / 10 ** decimals).toFixed(decimals));

export const priceToMinor = (/** @type {number|string} */ v) => toScaled(v, PRICE_DECIMALS);

/**
 * A price typed into a form → minor units. An invalid value becomes a 400 error on that form field.
 * By default an empty value counts as 0; pass { emptyIsZero: false } when the amount is required.
 * @param {unknown} value @param {string} field @param {{ emptyIsZero?: boolean }} [options]
 */
export function priceInput(value, field, { emptyIsZero = true } = {}) {
    try {
        return priceToMinor(/** @type {number|string} */ (emptyIsZero ? (value ?? 0) : value));
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw badRequest(message, { fields: { [field]: message } });
    }
}
export const priceFromMinor = (/** @type {number} */ v) => fromScaled(v ?? 0, PRICE_DECIMALS);
export const costToUnits = (/** @type {number|string} */ v) => toScaled(v, COST_DECIMALS);
export const costFromUnits = (/** @type {number} */ v) => fromScaled(v ?? 0, COST_DECIMALS);
/** A (possibly fractional) cost in cost units as a currency amount, 6 decimals — derived level costs. */
export const costExact = (/** @type {number} */ v) => Number(((v ?? 0) / COST_SCALE).toFixed(6));

/**
 * Weighted average cost after adding stock.
 *   (existing value + new value) / (existing qty + new qty)
 * @param {{ quantity: number, value: number }} current   base units, cost units
 * @param {{ quantity: number, value: number }} incoming
 */
export function addAtCost(current, incoming) {
    const quantity = current.quantity + incoming.quantity;
    const value = Math.max(0, current.value) + incoming.value;
    return { quantity, value, averageCost: quantity > 0 ? roundHalf(value / quantity) : 0 };
}

/**
 * Remove stock at the current average cost. The average itself doesn't change (that's the point
 * of the method); the remaining value is reduced proportionally. Emptying stock zeroes the value
 * but keeps the last average cost for reference.
 * @param {{ quantity: number, value: number, averageCost: number }} current
 * @param {number} quantity base units removed
 */
export function removeAtAverage(current, quantity) {
    const remaining = current.quantity - quantity;
    if (remaining <= 0) return { quantity: remaining, value: 0, averageCost: current.averageCost, valueOut: Math.max(0, current.value) };
    // value × (removed ÷ on hand): exact share of the stock value, rounded once at the end.
    const valueOut = Math.min(current.value, roundHalf((current.value * quantity) / current.quantity));
    const value = current.value - valueOut;
    return { quantity: remaining, value, averageCost: roundHalf(value / remaining), valueOut };
}

/**
 * Remove stock at a specific known cost (e.g. reversing a receipt removes it at that batch's cost).
 * @param {{ quantity: number, value: number, averageCost: number }} current
 * @param {number} quantity
 * @param {number} unitCost cost units per base unit
 */
export function removeAtCost(current, quantity, unitCost) {
    const remaining = current.quantity - quantity;
    if (remaining <= 0) return { quantity: remaining, value: 0, averageCost: current.averageCost, valueOut: Math.max(0, current.value) };
    const valueOut = Math.min(current.value, roundHalf(unitCost * quantity));
    const value = current.value - valueOut;
    return { quantity: remaining, value, averageCost: roundHalf(value / remaining), valueOut };
}
