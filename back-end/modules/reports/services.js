import mongoose from "mongoose";
import { priceFromMinor } from "../products/lib/money.js";
import { costUnitsToMinor } from "../sales/services/sales.service.js";

/**
 * Profit & business reports. Read-only aggregations over the other modules' collections.
 *
 * Basis: sales made in the period, NET of anything later returned from them.
 *   revenue        = Σ (sale.total − sale.returnedAmount)
 *   cost of goods  = Σ (sale.costOfGoods − sale.returnedCost)   (weighted average cost at the time of sale;
 *                    damaged goods taken back without restocking stay a cost)
 *   gross profit   = revenue − cost of goods
 *   net profit     = gross profit − expenses (by expense date, voided ones excluded)
 */

const m = (v) => priceFromMinor(Math.round(v ?? 0));
const col = (name) => mongoose.connection.collection(name);
export const TIMEZONE = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const margin = (profit, revenue) => (revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0);

const between = (from, to) => (from || to ? { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } : null);
// Only invoices that were completed (paid and/or registered as debt) count; an amount still pending
// (a new invoice, or the difference after an edit) is not revenue yet.
const periodMatch = (from, to) => ({ completedAt: { $ne: null }, ...(between(from, to) ? { createdAt: between(from, to) } : {}) });
const PENDING = { $ifNull: ["$pendingAmount", 0] };
const NET_REVENUE = { $subtract: [{ $subtract: ["$total", "$returnedAmount"] }, PENDING] };
const NET_COST = { $subtract: [{ $subtract: ["$costOfGoods", "$returnedCost"] }, { $ifNull: ["$pendingCost", 0] }] };

async function expensesTotal(from, to) {
    const match = { voidedAt: null, ...(between(from, to) ? { spentAt: between(from, to) } : {}) };
    const [r] = await col("expenses").aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: "$amount" } } }]).toArray();
    const byCategory = await col("expenses").aggregate([{ $match: match }, { $group: { _id: "$categoryName", total: { $sum: "$amount" } } }, { $sort: { total: -1 } }]).toArray();
    return { total: r?.total ?? 0, byCategory: byCategory.map((c) => ({ category: c._id, total: m(c.total) })) };
}

const money = (r) => {
    const revenue = r?.revenue ?? 0;
    const cost = r?.cost ?? 0;
    return { revenue: m(revenue), cost: m(cost), grossProfit: m(revenue - cost), margin: margin(revenue - cost, revenue) };
};

/** One period: summary, per day, per product, per employee, per channel, and expenses. */
export async function profitReport({ from, to }) {
    const match = periodMatch(from, to);
    const sales = col("sales");
    const [[totals], byDay, byProductRaw, byEmployee, byChannel, expenses] = await Promise.all([
        sales.aggregate([{ $match: match }, { $group: { _id: null, revenue: { $sum: NET_REVENUE }, cost: { $sum: NET_COST }, gross: { $sum: { $subtract: ["$total", PENDING] } }, returns: { $sum: "$returnedAmount" }, discounts: { $sum: "$discount" }, count: { $sum: 1 } } }]).toArray(),
        sales
            .aggregate([
                { $match: match },
                { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: TIMEZONE } }, revenue: { $sum: NET_REVENUE }, cost: { $sum: NET_COST }, count: { $sum: 1 } } },
                { $sort: { _id: 1 } },
            ])
            .toArray(),
        sales
            .aggregate([
                { $match: match },
                { $unwind: "$items" },
                {
                    $project: {
                        product: "$items.product",
                        productName: "$items.productName",
                        // Share of the invoice discount, and only what was not returned.
                        net: { $cond: [{ $gt: ["$items.quantity", 0] }, { $divide: [{ $subtract: ["$items.quantity", "$items.returnedQuantity"] }, "$items.quantity"] }, 0] },
                        share: { $cond: [{ $gt: ["$subtotal", 0] }, { $divide: [{ $subtract: ["$total", PENDING] }, "$subtotal"] }, 0] },
                        lineTotal: "$items.lineTotal",
                        cost: "$items.cost",
                        baseUnits: { $multiply: [{ $subtract: ["$items.quantity", "$items.returnedQuantity"] }, "$items.conversionToBaseUnit"] },
                    },
                },
                { $group: { _id: "$product", productName: { $last: "$productName" }, revenue: { $sum: { $multiply: ["$lineTotal", "$share", "$net"] } }, cost: { $sum: { $multiply: ["$cost", "$net"] } }, baseUnits: { $sum: "$baseUnits" } } },
                { $sort: { revenue: -1 } },
                { $limit: 500 },
            ])
            .toArray(),
        sales.aggregate([{ $match: match }, { $group: { _id: "$soldBy", name: { $last: "$soldByName" }, revenue: { $sum: NET_REVENUE }, cost: { $sum: NET_COST }, count: { $sum: 1 } } }, { $sort: { revenue: -1 } }]).toArray(),
        sales.aggregate([{ $match: match }, { $group: { _id: "$channel", revenue: { $sum: NET_REVENUE }, cost: { $sum: NET_COST }, count: { $sum: 1 } } }]).toArray(),
        expensesTotal(from, to),
    ]);
    // Profit by unit: each packaging level sold (e.g. Carton vs Piece), at the cost recorded on each sale.
    const byUnitRaw = await sales
        .aggregate([
            { $match: match },
            { $unwind: "$items" },
            { $match: { "items.removed": { $ne: true } } },
            {
                $project: {
                    product: "$items.product",
                    productName: "$items.productName",
                    levelName: "$items.levelName",
                    sold: { $subtract: ["$items.quantity", "$items.returnedQuantity"] },
                    net: { $cond: [{ $gt: ["$items.quantity", 0] }, { $divide: [{ $subtract: ["$items.quantity", "$items.returnedQuantity"] }, "$items.quantity"] }, 0] },
                    share: { $cond: [{ $gt: ["$subtotal", 0] }, { $divide: [{ $subtract: ["$total", PENDING] }, "$subtotal"] }, 0] },
                    lineTotal: "$items.lineTotal",
                    cost: "$items.cost",
                },
            },
            { $group: { _id: { product: "$product", level: "$levelName" }, productName: { $last: "$productName" }, quantity: { $sum: "$sold" }, revenue: { $sum: { $multiply: ["$lineTotal", "$share", "$net"] } }, cost: { $sum: { $multiply: ["$cost", "$net"] } } } },
            { $match: { quantity: { $gt: 0 } } },
            { $sort: { revenue: -1 } },
            { $limit: 1000 },
        ])
        .toArray();
    const products = await col("products")
        .find({ _id: { $in: byProductRaw.map((p) => p._id) } }, { projection: { levels: 1 } })
        .toArray();
    const baseUnit = new Map(products.map((p) => [String(p._id), [...(p.levels ?? [])].sort((a, b) => a.levelOrder - b.levelOrder)[0]?.levelName ?? ""]));
    const revenue = totals?.revenue ?? 0;
    const cost = totals?.cost ?? 0;
    const gross = revenue - cost;
    return {
        summary: {
            salesCount: totals?.count ?? 0,
            grossSales: m(totals?.gross),
            discounts: m(totals?.discounts),
            returns: m(totals?.returns),
            revenue: m(revenue),
            costOfGoods: m(cost),
            grossProfit: m(gross),
            grossMargin: margin(gross, revenue),
            expenses: m(expenses.total),
            netProfit: m(gross - expenses.total),
            netMargin: margin(gross - expenses.total, revenue),
        },
        byDay: byDay.map((d) => ({ day: d._id, count: d.count, ...money(d) })),
        byUnit: byUnitRaw.map((u) => ({ id: `${u._id.product}:${u._id.level}`, productName: u.productName, unit: u._id.level, quantity: u.quantity, ...money(u), profitPerUnit: u.quantity ? m((u.revenue - u.cost) / u.quantity) : 0 })),
        byProduct: byProductRaw.map((p) => ({ id: String(p._id), productName: p.productName, quantity: p.baseUnits, unit: baseUnit.get(String(p._id)) ?? "", ...money(p) })),
        byEmployee: byEmployee.map((e) => ({ id: String(e._id), name: e.name, count: e.count, ...money(e) })),
        byChannel: Object.fromEntries(byChannel.map((c) => [c._id, { count: c.count, ...money(c) }])),
        expensesByCategory: expenses.byCategory,
    };
}

/** The last N months, one row each: revenue, cost of goods, gross profit, expenses, net profit. */
export async function monthlySummary(months = 12) {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);
    const fmt = { $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: TIMEZONE } };
    const [sales, expenses, purchases] = await Promise.all([
        col("sales").aggregate([{ $match: { createdAt: { $gte: start }, completedAt: { $ne: null } } }, { $group: { _id: fmt, revenue: { $sum: NET_REVENUE }, cost: { $sum: NET_COST }, count: { $sum: 1 } } }]).toArray(),
        col("expenses").aggregate([{ $match: { voidedAt: null, spentAt: { $gte: start } } }, { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$spentAt", timezone: TIMEZONE } }, total: { $sum: "$amount" } } }]).toArray(),
        col("purchases").aggregate([{ $match: { createdAt: { $gte: start } } }, { $group: { _id: fmt, total: { $sum: "$total" } } }]).toArray(),
    ]);
    const s = new Map(sales.map((x) => [x._id, x]));
    const e = new Map(expenses.map((x) => [x._id, x.total]));
    const p = new Map(purchases.map((x) => [x._id, x.total]));
    const rows = [];
    for (let i = 0; i < months; i++) {
        const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const r = s.get(key);
        const gross = (r?.revenue ?? 0) - (r?.cost ?? 0);
        const exp = e.get(key) ?? 0;
        rows.push({ month: key, salesCount: r?.count ?? 0, revenue: m(r?.revenue), costOfGoods: m(r?.cost), grossProfit: m(gross), expenses: m(exp), netProfit: m(gross - exp), purchases: m(p.get(key)), netMargin: margin(gross - exp, r?.revenue ?? 0) });
    }
    return rows;
}

/** Stock on hand: cost value, selling value, and products that sell slowly. */
export async function stockReport({ days = 30 } = {}) {
    const since = new Date(Date.now() - days * 86_400_000);
    const [balances, sold] = await Promise.all([
        col("inventory_balances")
            .aggregate([
                { $group: { _id: "$product", quantity: { $sum: "$quantity" }, value: { $sum: "$value" } } },
                { $lookup: { from: "products", localField: "_id", foreignField: "_id", as: "p", pipeline: [{ $project: { productName: 1, levels: 1, isArchived: 1, minimumStockQuantity: 1, createdAt: 1 } }] } },
                { $unwind: "$p" },
                { $match: { "p.isArchived": { $ne: true } } },
            ])
            .toArray(),
        col("sales")
            .aggregate([
                { $match: { createdAt: { $gte: since }, completedAt: { $ne: null } } },
                { $unwind: "$items" },
                { $group: { _id: "$items.product", baseUnits: { $sum: { $multiply: [{ $subtract: ["$items.quantity", "$items.returnedQuantity"] }, "$items.conversionToBaseUnit"] } }, lastSale: { $max: "$createdAt" } } },
            ])
            .toArray(),
    ]);
    const soldBy = new Map(sold.map((x) => [String(x._id), x]));
    let costValue = 0;
    let saleValue = 0;
    let inStock = 0;
    let outOfStock = 0;
    let lowStock = 0;
    const rows = balances.map((b) => {
        const levels = [...(b.p.levels ?? [])].sort((a, c) => a.levelOrder - c.levelOrder);
        const base = levels[0];
        const value = costUnitsToMinor(b.value);
        const sale = (base?.wholesalePrice ?? 0) * b.quantity;
        costValue += value;
        saleValue += sale;
        if (b.quantity > 0) inStock += 1;
        else outOfStock += 1;
        if (b.quantity > 0 && b.p.minimumStockQuantity > 0 && b.quantity <= b.p.minimumStockQuantity) lowStock += 1;
        const s = soldBy.get(String(b._id));
        return { id: String(b._id), productName: b.p.productName, unit: base?.levelName ?? "", quantity: b.quantity, costValue: m(value), saleValue: m(sale), soldInPeriod: s?.baseUnits ?? 0, lastSale: s?.lastSale ?? null, daysOfStock: s?.baseUnits ? Math.round((b.quantity / s.baseUnits) * days) : null };
    });
    const slowSellers = rows
        .filter((r) => r.quantity > 0)
        .sort((a, b) => a.soldInPeriod - b.soldInPeriod || b.costValue - a.costValue)
        .slice(0, 20);
    const topValue = [...rows].sort((a, b) => b.costValue - a.costValue).slice(0, 20);
    return { days, summary: { products: rows.length, inStock, outOfStock, lowStock, costValue: m(costValue), saleValue: m(saleValue), potentialProfit: m(saleValue - costValue) }, slowSellers, topValue };
}
