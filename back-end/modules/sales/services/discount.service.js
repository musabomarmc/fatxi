import mongoose from "mongoose";
import { COST_SCALE, PRICE_SCALE, priceFromMinor } from "../../products/lib/money.js";
import { badRequest, notFound } from "../../../utils/AppError.js";
import { Customer } from "../models.js";

/**
 * CUSTOMER DISCOUNT — a percentage of the PROFIT MARGIN, never of the selling price.
 *
 *   margin per unit   = selling price of the packaging − its current average cost (system-controlled)
 *   discount per unit = margin per unit × customer's percent, rounded to the currency's smallest unit
 *   line discount     = discount per unit × quantity
 *
 * A unit with no margin (sold at or below cost) or with no known cost yet gets no discount, so a customer
 * discount can never turn a sale into a loss. All amounts are minor units (integers).
 */
export function discountPerUnit(level, percent) {
    const p = Math.min(Math.max(Number(percent) || 0, 0), 100);
    if (!p || !level) return 0;
    const cost = ((level.costPrice ?? 0) * PRICE_SCALE) / COST_SCALE; // cost units → minor units, exact
    if (!(cost > 0)) return 0; // cost unknown: the margin can't be worked out
    const margin = (level.wholesalePrice ?? 0) - cost;
    if (margin <= 0) return 0;
    return Math.round((margin * p) / 100);
}

/** The customer's discount percent (0 = none). The system walk-in customer never has one. */
export const discountPercentOf = (customer) => (customer && !customer.systemKey ? Number(customer.discountPercent) || 0 : 0);

/**
 * What the sale screen fills in: the discount per unit of each product/packaging for one customer.
 * @param {{ customerId: string, items: { productId: string, levelId: string, quantity?: number }[] }} input
 */
export async function previewCustomerDiscount({ customerId, items }) {
    const customer = await Customer.findById(customerId).select("discountPercent systemKey").lean();
    if (!customer) throw notFound("Customer not found");
    const percent = discountPercentOf(customer);
    const ids = [...new Set(items.map((i) => String(i.productId)))].filter((v) => mongoose.isValidObjectId(v));
    const products = percent && ids.length ? await mongoose.connection.collection("products").find({ _id: { $in: ids.map((v) => new mongoose.Types.ObjectId(v)) } }, { projection: { levels: 1 } }).toArray() : [];
    const byId = new Map(products.map((p) => [String(p._id), p]));
    return {
        percent,
        items: items.map((i) => {
            const level = byId.get(String(i.productId))?.levels?.find((l) => String(l._id) === String(i.levelId));
            const perUnit = level ? discountPerUnit(level, percent) : 0;
            return {
                productId: String(i.productId),
                levelId: String(i.levelId),
                perUnit: priceFromMinor(perUnit),
                amount: priceFromMinor(perUnit * Math.max(1, Math.trunc(Number(i.quantity) || 1))),
            };
        }),
    };
}

/** Validate a percent typed by an admin: 0–100, at most two decimals. */
export function cleanPercent(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 100) throw badRequest("Enter a percentage from 0 to 100", { fields: { percent: "0 to 100" } });
    return Math.round(n * 100) / 100;
}
