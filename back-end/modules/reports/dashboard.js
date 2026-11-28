import mongoose from "mongoose";
import { priceFromMinor } from "../products/lib/money.js";
import { breakdown } from "../products/lib/packaging.js";
import { costUnitsToMinor } from "../sales/services/sales.service.js";
import { auditLabel } from "../../core/registry.js";
import { TIMEZONE } from "./services.js";

/**
 * Business-intelligence dashboard: one read over the stored records for a date range, compared with
 * another range. Every figure comes from the database; nothing is estimated or made up.
 *
 * Definitions (all money in minor units until the end, then converted):
 *   sales (invoiced) = Σ (total − pending)                         completed invoices created in the range
 *   revenue          = Σ (total − returned − pending)              … net of returns
 *   cost of goods    = Σ (costOfGoods − returnedCost − pendingCost) weighted average cost at the time of sale
 *   gross profit     = revenue − cost of goods;  net profit = gross profit − expenses (by expense date, not voided)
 *   money in         = customer payments + customer advances (wallet deposits) + refunds from suppliers
 *   money out        = supplier payments + expenses + refunds to customers (returns and wallet refunds)
 *   Reversed payments and voided expenses are left out entirely (they never happened), so nothing counts twice.
 *   Customer wallets are money the store holds for customers — a liability, never revenue.
 *   Balances at a past moment (debts, inventory value) = today's balance minus every ledger change since.
 *
 * Sections are only computed for what the viewer may see (`access`).
 */

const DAY = 86_400_000;
const col = (name) => mongoose.connection.collection(name);
const m = (v) => priceFromMinor(Math.round(v ?? 0));
const pct = (now, before) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);
const margin = (profit, revenue) => (revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0);
const at = (from, to) => ({ $gte: from, $lte: to });

const PENDING = { $ifNull: ["$pendingAmount", 0] };
const GROSS = { $subtract: ["$total", PENDING] };
const NET = { $subtract: [{ $subtract: ["$total", "$returnedAmount"] }, PENDING] };
const COST = { $subtract: [{ $subtract: ["$costOfGoods", "$returnedCost"] }, { $ifNull: ["$pendingCost", 0] }] };
const CREDIT = { $max: [0, { $subtract: [GROSS, { $add: ["$paidAtSale", "$creditApplied"] }] }] };
const done = (from, to) => ({ completedAt: { $ne: null }, createdAt: at(from, to) });
/** Each line's share of the invoice (after the invoice discount and pending part), only what was not returned. */
const LINE = {
    net: { $cond: [{ $gt: ["$items.quantity", 0] }, { $divide: [{ $subtract: ["$items.quantity", "$items.returnedQuantity"] }, "$items.quantity"] }, 0] },
    share: { $cond: [{ $gt: ["$subtotal", 0] }, { $divide: [GROSS, "$subtotal"] }, 0] },
};

/* ─── Time buckets ───────────────────────────────────────────────────────────────────────────── */

/** Bucket size for a range: hours for one day, days up to two months, weeks up to ~6 months, then months. */
export function unitFor(from, to) {
    const days = Math.round((to - from) / DAY);
    return days <= 1 ? "hour" : days <= 62 ? "day" : days <= 190 ? "week" : "month";
}
const trunc = (field, unit) => ({ $dateTrunc: { date: field, unit, timezone: TIMEZONE, ...(unit === "week" ? { startOfWeek: "saturday" } : {}) } });

/** Bucket start dates (server local time, matching $dateTrunc in the same time zone). */
export function buckets(from, to, unit) {
    const out = [];
    let d;
    if (unit === "hour") d = new Date(from.getFullYear(), from.getMonth(), from.getDate(), from.getHours());
    else if (unit === "day") d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    else if (unit === "week") d = new Date(from.getFullYear(), from.getMonth(), from.getDate() - ((from.getDay() + 1) % 7)); // weeks start on Saturday
    else d = new Date(from.getFullYear(), from.getMonth(), 1);
    while (d <= to && out.length < 400) {
        out.push(d);
        d = unit === "hour" ? new Date(d.getTime() + 3_600_000) : unit === "day" ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) : unit === "week" ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7) : new Date(d.getFullYear(), d.getMonth() + 1, 1);
    }
    return out;
}
const keyed = (rows) => new Map(rows.map((r) => [new Date(r._id).getTime(), r]));
async function bucketed(name, match, dateField, unit, group) {
    return keyed(await col(name).aggregate([{ $match: match }, { $group: { _id: trunc(`$${dateField}`, unit), ...group } }]).toArray());
}
async function total(name, match, field = "$amount") {
    const [r] = await col(name).aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: field }, count: { $sum: 1 } } }]).toArray();
    return { total: r?.total ?? 0, count: r?.count ?? 0 };
}

/* ─── Period totals (used for the range, the comparison range and the fixed comparisons) ───── */

async function salesTotals(from, to) {
    const [s] = await col("sales")
        .aggregate([{ $match: done(from, to) }, { $group: { _id: null, gross: { $sum: GROSS }, revenue: { $sum: NET }, cost: { $sum: COST }, count: { $sum: 1 }, returns: { $sum: "$returnedAmount" }, discounts: { $sum: "$discount" }, credit: { $sum: CREDIT } } }])
        .toArray();
    return { gross: s?.gross ?? 0, revenue: s?.revenue ?? 0, cost: s?.cost ?? 0, count: s?.count ?? 0, returns: s?.returns ?? 0, discounts: s?.discounts ?? 0, credit: s?.credit ?? 0 };
}
const expensesIn = (from, to) => total("expenses", { voidedAt: null, spentAt: at(from, to) });
const purchasesIn = (from, to) => total("purchases", { createdAt: at(from, to) }, { $subtract: ["$total", { $ifNull: ["$returnedAmount", 0] }] });

async function moneyFlow(from, to) {
    const [customerPayments, advances, supplierRefunds, supplierPayments, expenses, saleRefunds, walletRefunds] = await Promise.all([
        total("payments", { reversedAt: null, source: { $in: ["sale", "payment"] }, createdAt: at(from, to) }),
        total("payments", { reversedAt: null, source: "deposit", createdAt: at(from, to) }),
        total("purchase_returns", { refundMethod: "cash", createdAt: at(from, to) }, "$refundAmount"),
        total("supplier_payments", { reversedAt: null, createdAt: at(from, to) }),
        expensesIn(from, to),
        total("sale_returns", { refundMethod: "cash", createdAt: at(from, to) }, "$refundAmount"),
        total("customer_wallet", { type: "REFUND", cashOut: { $gt: 0 }, createdAt: at(from, to) }, "$cashOut"),
    ]);
    const moneyIn = customerPayments.total + advances.total + supplierRefunds.total;
    const moneyOut = supplierPayments.total + expenses.total + saleRefunds.total + walletRefunds.total;
    return { customerPayments: customerPayments.total, advances: advances.total, supplierRefunds: supplierRefunds.total, supplierPayments: supplierPayments.total, expenses: expenses.total, saleRefunds: saleRefunds.total, walletRefunds: walletRefunds.total, moneyIn, moneyOut, net: moneyIn - moneyOut };
}

async function periodTotals(from, to, access) {
    const [s, e, p, f] = await Promise.all([salesTotals(from, to), access.profit ? expensesIn(from, to) : null, access.suppliers ? purchasesIn(from, to) : null, access.cash ? moneyFlow(from, to) : null]);
    return {
        sales: m(s.gross),
        revenue: m(s.revenue),
        count: s.count,
        ...(access.profit ? { grossProfit: m(s.revenue - s.cost), expenses: m(e.total), netProfit: m(s.revenue - s.cost - e.total) } : {}),
        ...(access.suppliers ? { purchases: m(p.total) } : {}),
        ...(access.cash ? { moneyIn: m(f.moneyIn), moneyOut: m(f.moneyOut) } : {}),
    };
}

/** Today / week / month / year so far, each against the same stretch of the period before. */
function fixedRanges(now = new Date()) {
    const end = now;
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const since = end - day; // how far into today we are
    const weekStart = new Date(day.getFullYear(), day.getMonth(), day.getDate() - ((day.getDay() + 1) % 7));
    const monthStart = new Date(day.getFullYear(), day.getMonth(), 1);
    const prevMonthStart = new Date(day.getFullYear(), day.getMonth() - 1, 1);
    const prevMonthDays = new Date(day.getFullYear(), day.getMonth(), 0).getDate();
    const yearStart = new Date(day.getFullYear(), 0, 1);
    const lastYear = new Date(day.getFullYear() - 1, day.getMonth(), Math.min(day.getDate(), new Date(day.getFullYear() - 1, day.getMonth() + 1, 0).getDate()));
    return {
        day: [day, end, new Date(day.getTime() - DAY), new Date(day.getTime() - DAY + since)],
        week: [weekStart, end, new Date(weekStart.getTime() - 7 * DAY), new Date(end.getTime() - 7 * DAY)],
        month: [monthStart, end, prevMonthStart, new Date(prevMonthStart.getFullYear(), prevMonthStart.getMonth(), Math.min(day.getDate(), prevMonthDays), 23, 59, 59, 999)],
        year: [yearStart, end, new Date(day.getFullYear() - 1, 0, 1), new Date(lastYear.getTime() + since)],
    };
}

/* ─── The dashboard ──────────────────────────────────────────────────────────────────────────── */

/**
 * @param {{ from: Date, to: Date, cfrom: Date, cto: Date, access: Record<string, boolean>, isAdmin: boolean, now?: Date }} o
 */
export async function dashboard({ from, to, cfrom, cto, access, isAdmin, now = new Date() }) {
    const unit = unitFor(from, to);
    const keys = buckets(from, to, unit);
    const ckeys = buckets(cfrom, cto, unit);
    const settings = (await col("product_settings").findOne({})) ?? {};
    const warnDays = settings.expiryWarningDays ?? 30;
    const archived = (await col("products").find({ isArchived: true }, { projection: { _id: 1 } }).toArray()).map((p) => p._id);
    const live = { product: { $nin: archived } };

    const out = { range: { from, to, compareFrom: cfrom, compareTo: cto, unit, buckets: keys.map((k) => k.toISOString()), compareBuckets: ckeys.map((k) => k.toISOString()) }, access };

    /* Range and comparison totals */
    const [cur, prev, salesNow, salesPrev] = await Promise.all([periodTotals(from, to, access), periodTotals(cfrom, cto, access), salesTotals(from, to), salesTotals(cfrom, cto)]);
    const fixed = fixedRanges(now);
    const comparisons = Object.fromEntries(
        await Promise.all(Object.entries(fixed).map(async ([k, [a, b, c, d]]) => [k, { current: await periodTotals(a, b, access), previous: await periodTotals(c, d, access) }]))
    );

    /* Series for the range and the comparison range */
    const series = async (f, t, ks) => {
        const [sales, exp, pur, pin, pout, sret, wref, prt] = await Promise.all([
            bucketed("sales", done(f, t), "createdAt", unit, { gross: { $sum: GROSS }, revenue: { $sum: NET }, cost: { $sum: COST }, count: { $sum: 1 } }),
            access.profit || access.cash ? bucketed("expenses", { voidedAt: null, spentAt: at(f, t) }, "spentAt", unit, { total: { $sum: "$amount" } }) : new Map(),
            access.suppliers ? bucketed("purchases", { createdAt: at(f, t) }, "createdAt", unit, { total: { $sum: { $subtract: ["$total", { $ifNull: ["$returnedAmount", 0] }] } }, count: { $sum: 1 } }) : new Map(),
            access.cash ? bucketed("payments", { reversedAt: null, createdAt: at(f, t) }, "createdAt", unit, { total: { $sum: "$amount" } }) : new Map(),
            access.cash ? bucketed("supplier_payments", { reversedAt: null, createdAt: at(f, t) }, "createdAt", unit, { total: { $sum: "$amount" } }) : new Map(),
            access.cash ? bucketed("sale_returns", { refundMethod: "cash", createdAt: at(f, t) }, "createdAt", unit, { total: { $sum: "$refundAmount" } }) : new Map(),
            access.cash ? bucketed("customer_wallet", { type: "REFUND", cashOut: { $gt: 0 }, createdAt: at(f, t) }, "createdAt", unit, { total: { $sum: "$cashOut" } }) : new Map(),
            access.cash ? bucketed("purchase_returns", { refundMethod: "cash", createdAt: at(f, t) }, "createdAt", unit, { total: { $sum: "$refundAmount" } }) : new Map(),
        ]);
        return ks.map((k) => {
            const t0 = k.getTime();
            const s = sales.get(t0);
            const e = exp.get(t0)?.total ?? 0;
            const row = { sales: m(s?.gross), revenue: m(s?.revenue), count: s?.count ?? 0 };
            if (access.profit) Object.assign(row, { cost: m(s?.cost), grossProfit: m((s?.revenue ?? 0) - (s?.cost ?? 0)), expenses: m(e), netProfit: m((s?.revenue ?? 0) - (s?.cost ?? 0) - e) });
            if (access.suppliers) Object.assign(row, { purchases: m(pur.get(t0)?.total), purchaseCount: pur.get(t0)?.count ?? 0 });
            if (access.cash) {
                const i = (pin.get(t0)?.total ?? 0) + (prt.get(t0)?.total ?? 0);
                const o = (pout.get(t0)?.total ?? 0) + e + (sret.get(t0)?.total ?? 0) + (wref.get(t0)?.total ?? 0);
                Object.assign(row, { moneyIn: m(i), moneyOut: m(o), net: m(i - o) });
            }
            return row;
        });
    };
    const [rows, crows] = await Promise.all([series(from, to, keys), series(cfrom, cto, ckeys)]);
    out.series = rows;
    out.compareSeries = crows;

    /* Balances over time (debts, inventory value, counts): today's figure minus every change since. */
    const runningBack = async (name, match, dateField, field, currentTotal) => {
        const after = (d) => total(name, { ...match, [dateField]: { $gt: d } }, field).then((r) => r.total);
        const changes = await bucketed(name, { ...match, [dateField]: at(from, to) }, dateField, unit, { total: { $sum: field } });
        const end = currentTotal - (await after(to));
        // Walk backwards from the end of the range: value at the end of each bucket.
        const values = new Array(keys.length);
        let v = end;
        for (let i = keys.length - 1; i >= 0; i--) {
            values[i] = v;
            v -= changes.get(keys[i].getTime())?.total ?? 0;
        }
        return { start: v, end, values };
    };

    /* KPI overview */
    const kpi = (value, previous, spark, extra = {}) => ({ value, previous, change: pct(value, previous), spark, ...extra });
    const k = {};
    if (access.sales) {
        k.sales = kpi(cur.sales, prev.sales, rows.map((r) => r.sales));
        k.revenue = kpi(cur.revenue, prev.revenue, rows.map((r) => r.revenue));
        k.salesCount = kpi(cur.count, prev.count, rows.map((r) => r.count));
        const [pend] = await col("sales").aggregate([{ $match: { stage: "pending" } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: PENDING } } }]).toArray();
        k.pendingInvoices = kpi(pend?.count ?? 0, null, null, { amount: m(pend?.amount) });
    }
    if (access.profit) {
        k.profit = kpi(cur.netProfit, prev.netProfit, rows.map((r) => r.netProfit), { grossProfit: cur.grossProfit });
        k.expenses = kpi(cur.expenses, prev.expenses, rows.map((r) => r.expenses));
    }
    if (access.suppliers) k.purchases = kpi(cur.purchases, prev.purchases, rows.map((r) => r.purchases));
    let customerDebtNow = 0;
    if (access.customers) {
        const [c] = await col("customers").aggregate([{ $group: { _id: null, net: { $sum: "$balance" }, owed: { $sum: { $cond: [{ $gt: ["$balance", 0] }, "$balance", 0] } } } }]).toArray();
        customerDebtNow = c?.owed ?? 0;
        const d = await runningBack("customer_ledger", {}, "createdAt", "$amount", c?.net ?? 0);
        const shift = (c?.owed ?? 0) - (c?.net ?? 0); // customers in credit (rare) are not debt
        k.customerDebt = kpi(m(d.end + shift), m(d.start + shift), d.values.map((v) => m(v + shift)));
        const people = { isArchived: { $ne: true }, systemKey: null };
        const [nowCount, startCount, newBy] = await Promise.all([
            col("customers").countDocuments({ ...people, createdAt: { $lte: to } }),
            col("customers").countDocuments({ ...people, createdAt: { $lt: from } }),
            bucketed("customers", { ...people, createdAt: at(from, to) }, "createdAt", unit, { n: { $sum: 1 } }),
        ]);
        let run = startCount;
        k.customers = kpi(nowCount, startCount, keys.map((x) => (run += newBy.get(x.getTime())?.n ?? 0)));
    }
    if (access.suppliers) {
        const [s] = await col("suppliers").aggregate([{ $group: { _id: null, net: { $sum: "$balance" }, owed: { $sum: { $cond: [{ $gt: ["$balance", 0] }, "$balance", 0] } } } }]).toArray();
        const d = await runningBack("supplier_ledger", {}, "createdAt", "$amount", s?.net ?? 0);
        const shift = (s?.owed ?? 0) - (s?.net ?? 0);
        k.supplierDebt = kpi(m(d.end + shift), m(d.start + shift), d.values.map((v) => m(v + shift)));
    }
    let inv = null;
    if (access.valuation) {
        const [b] = await col("inventory_balances").aggregate([{ $match: live }, { $group: { _id: null, value: { $sum: "$value" } } }]).toArray();
        inv = await runningBack("inventory_movements", live, "createdAt", "$valueChange", b?.value ?? 0);
        k.inventoryValue = kpi(m(costUnitsToMinor(inv.end)), m(costUnitsToMinor(inv.start)), inv.values.map((v) => m(costUnitsToMinor(v))));
    }
    if (access.stock || access.sales) {
        const live2 = { isArchived: { $ne: true } };
        const [nowCount, startCount, newBy] = await Promise.all([
            col("products").countDocuments({ ...live2, createdAt: { $lte: to } }),
            col("products").countDocuments({ ...live2, createdAt: { $lt: from } }),
            bucketed("products", { ...live2, createdAt: at(from, to) }, "createdAt", unit, { n: { $sum: 1 } }),
        ]);
        let run = startCount;
        k.products = kpi(nowCount, startCount, keys.map((x) => (run += newBy.get(x.getTime())?.n ?? 0)));
    }
    out.kpis = k;
    out.comparisons = comparisons;

    /* Sales analytics */
    if (access.sales) {
        const match = done(from, to);
        const [byMethod, byCategory, topProducts, topCustomers, frequent, byWeekday, cancelled] = await Promise.all([
            access.cash || access.customers
                ? col("payments").aggregate([{ $match: { reversedAt: null, createdAt: at(from, to) } }, { $group: { _id: "$method", total: { $sum: "$amount" }, count: { $sum: 1 } } }, { $sort: { total: -1 } }]).toArray()
                : [],
            col("sales")
                .aggregate([
                    { $match: match },
                    { $unwind: "$items" },
                    { $project: { product: "$items.product", revenue: { $multiply: ["$items.lineTotal", LINE.share, LINE.net] }, cost: { $multiply: ["$items.cost", LINE.net] } } },
                    { $lookup: { from: "products", localField: "product", foreignField: "_id", as: "p", pipeline: [{ $project: { category: 1 } }] } },
                    { $group: { _id: { $first: "$p.category" }, revenue: { $sum: "$revenue" }, cost: { $sum: "$cost" } } },
                    { $lookup: { from: "product_categories", localField: "_id", foreignField: "_id", as: "c", pipeline: [{ $project: { name: 1 } }] } },
                    { $sort: { revenue: -1 } },
                ])
                .toArray(),
            col("sales")
                .aggregate([
                    { $match: match },
                    { $unwind: "$items" },
                    { $match: { "items.removed": { $ne: true } } },
                    {
                        $group: {
                            _id: "$items.product",
                            productName: { $last: "$items.productName" },
                            revenue: { $sum: { $multiply: ["$items.lineTotal", LINE.share, LINE.net] } },
                            cost: { $sum: { $multiply: ["$items.cost", LINE.net] } },
                            baseUnits: { $sum: { $multiply: [{ $subtract: ["$items.quantity", "$items.returnedQuantity"] }, "$items.conversionToBaseUnit"] } },
                            invoices: { $sum: 1 },
                        },
                    },
                    { $sort: { revenue: -1 } },
                    { $limit: 200 },
                ])
                .toArray(),
            col("sales")
                .aggregate([{ $match: { ...match, customer: { $ne: null }, walkIn: { $ne: true } } }, { $group: { _id: "$customer", name: { $last: "$customerName" }, revenue: { $sum: NET }, count: { $sum: 1 } } }, { $sort: { revenue: -1 } }, { $limit: 8 }])
                .toArray(),
            col("sales")
                .aggregate([{ $match: { ...match, customer: { $ne: null }, walkIn: { $ne: true } } }, { $group: { _id: "$customer", name: { $last: "$customerName" }, revenue: { $sum: NET }, count: { $sum: 1 } } }, { $sort: { count: -1, revenue: -1 } }, { $limit: 8 }])
                .toArray(),
            col("sales").aggregate([{ $match: match }, { $group: { _id: { $dayOfWeek: { date: "$createdAt", timezone: TIMEZONE } }, revenue: { $sum: NET }, count: { $sum: 1 } } }]).toArray(),
            col("sales").countDocuments({ stage: "cancelled", createdAt: at(from, to) }),
        ]);
        const levels = new Map(
            (await col("products").find({ _id: { $in: topProducts.map((p) => p._id) } }, { projection: { levels: 1 } }).toArray()).map((p) => [String(p._id), [...(p.levels ?? [])].sort((a, b) => a.levelOrder - b.levelOrder)])
        );
        const packed = (id, base) => {
            const ls = levels.get(String(id)) ?? [];
            if (!ls.length) return String(base);
            const parts = breakdown(base, ls).packed.filter((x) => x.count > 0).map((x) => `${x.count} ${x.levelName}`);
            return parts.length ? parts.join(" · ") : `0 ${ls[0].levelName}`;
        };
        const wd = new Map(byWeekday.map((w) => [w._id, w]));
        out.salesAnalytics = {
            completed: salesNow.count,
            cancelled,
            averageOrder: m(salesNow.count ? salesNow.revenue / salesNow.count : 0),
            averageOrderPrevious: m(salesPrev.count ? salesPrev.revenue / salesPrev.count : 0),
            returns: m(salesNow.returns),
            discounts: m(salesNow.discounts),
            growth: pct(salesNow.revenue, salesPrev.revenue),
            byPaymentMethod: byMethod.map((x) => ({ method: x._id, total: m(x.total), count: x.count })),
            byCategory: byCategory.map((c) => ({ id: c._id ? String(c._id) : null, name: c.c?.[0]?.name ?? null, revenue: m(c.revenue), ...(access.profit ? { profit: m(c.revenue - c.cost) } : {}) })),
            topProducts: topProducts.slice(0, 8).map((p) => ({ id: String(p._id), productName: p.productName, revenue: m(p.revenue), ...(access.profit ? { profit: m(p.revenue - p.cost), margin: margin(p.revenue - p.cost, p.revenue) } : {}), quantity: packed(p._id, p.baseUnits), invoices: p.invoices })),
            topCustomers: topCustomers.map((c) => ({ id: String(c._id), name: c.name, revenue: m(c.revenue), count: c.count })),
            frequentCustomers: frequent.map((c) => ({ id: String(c._id), name: c.name, revenue: m(c.revenue), count: c.count })),
            // Saturday first, like the store's week (MongoDB: 1 = Sunday … 7 = Saturday).
            byWeekday: [7, 1, 2, 3, 4, 5, 6].map((d) => ({ day: d % 7, revenue: m(wd.get(d)?.revenue), count: wd.get(d)?.count ?? 0 })),
        };
        if (access.profit) {
            const byProfit = [...topProducts].sort((a, b) => b.revenue - b.cost - (a.revenue - a.cost));
            out.salesAnalytics.mostProfitable = byProfit.slice(0, 5).map((p) => ({ id: String(p._id), productName: p.productName, profit: m(p.revenue - p.cost), margin: margin(p.revenue - p.cost, p.revenue) }));
        }
    }

    /* Financial performance */
    if (access.profit) {
        const [e, ePrev] = await Promise.all([
            col("expenses").aggregate([{ $match: { voidedAt: null, spentAt: at(from, to) } }, { $group: { _id: "$categoryName", total: { $sum: "$amount" } } }, { $sort: { total: -1 } }]).toArray(),
            expensesIn(cfrom, cto),
        ]);
        const gross = salesNow.revenue - salesNow.cost;
        const grossPrev = salesPrev.revenue - salesPrev.cost;
        const exp = e.reduce((a, x) => a + x.total, 0);
        out.finance = {
            revenue: m(salesNow.revenue),
            costOfGoods: m(salesNow.cost),
            grossProfit: m(gross),
            expenses: m(exp),
            netProfit: m(gross - exp),
            grossMargin: margin(gross, salesNow.revenue),
            netMargin: margin(gross - exp, salesNow.revenue),
            previous: { revenue: m(salesPrev.revenue), costOfGoods: m(salesPrev.cost), grossProfit: m(grossPrev), expenses: m(ePrev.total), netProfit: m(grossPrev - ePrev.total), netMargin: margin(grossPrev - ePrev.total, salesPrev.revenue) },
            expensesByCategory: e.map((x) => ({ category: x._id, total: m(x.total) })),
        };
    }

    /* Cash flow */
    if (access.cash) {
        const [f, fPrev, wallets] = await Promise.all([moneyFlow(from, to), moneyFlow(cfrom, cto), col("customers").aggregate([{ $group: { _id: null, total: { $sum: { $ifNull: ["$wallet", 0] } }, holders: { $sum: { $cond: [{ $gt: ["$wallet", 0] }, 1, 0] } } } }]).toArray()]);
        out.cash = {
            ...Object.fromEntries(Object.entries(f).map(([key, v]) => [key, m(v)])),
            previous: { moneyIn: m(fPrev.moneyIn), moneyOut: m(fPrev.moneyOut), net: m(fPrev.net) },
            walletBalances: m(wallets[0]?.total),
            walletHolders: wallets[0]?.holders ?? 0,
            receivables: m(customerDebtNow),
        };
    }

    /* Customers */
    if (access.customers) {
        const people = { isArchived: { $ne: true }, systemKey: null };
        const [counts, active, overdue, aging, paid] = await Promise.all([
            col("customers")
                .aggregate([
                    { $match: people },
                    { $group: { _id: null, total: { $sum: 1 }, withDebt: { $sum: { $cond: [{ $gt: ["$balance", 0] }, 1, 0] } }, withWallet: { $sum: { $cond: [{ $gt: ["$wallet", 0] }, 1, 0] } }, newOnes: { $sum: { $cond: [{ $and: [{ $gte: ["$createdAt", from] }, { $lte: ["$createdAt", to] }] }, 1, 0] } } } },
                ])
                .toArray(),
            col("sales").distinct("customer", { ...done(from, to), customer: { $ne: null }, walkIn: { $ne: true } }),
            col("sales").aggregate([{ $match: { balanceDue: { $gt: 0 }, dueDate: { $ne: null, $lt: now } } }, { $group: { _id: "$customer", amount: { $sum: "$balanceDue" } } }]).toArray(),
            col("sales")
                .aggregate([
                    { $match: { balanceDue: { $gt: 0 } } },
                    {
                        $group: {
                            _id: {
                                $switch: {
                                    branches: [
                                        { case: { $or: [{ $eq: ["$dueDate", null] }, { $gte: ["$dueDate", now] }] }, then: "notDue" },
                                        { case: { $lte: [{ $divide: [{ $subtract: [now, "$dueDate"] }, DAY] }, 30] }, then: "d30" },
                                        { case: { $lte: [{ $divide: [{ $subtract: [now, "$dueDate"] }, DAY] }, 60] }, then: "d60" },
                                    ],
                                    default: "d60plus",
                                },
                            },
                            amount: { $sum: "$balanceDue" },
                            invoices: { $sum: 1 },
                        },
                    },
                ])
                .toArray(),
            total("payments", { reversedAt: null, source: "payment", createdAt: at(from, to) }),
        ]);
        const c = counts[0] ?? {};
        const ag = new Map(aging.map((a) => [a._id, a]));
        out.customers = {
            total: c.total ?? 0,
            active: active.length,
            new: c.newOnes ?? 0,
            withDebt: c.withDebt ?? 0,
            overdue: overdue.length,
            overdueAmount: m(overdue.reduce((a, x) => a + x.amount, 0)),
            withWallet: c.withWallet ?? 0,
            debtAging: ["notDue", "d30", "d60", "d60plus"].map((b) => ({ bucket: b, amount: m(ag.get(b)?.amount), invoices: ag.get(b)?.invoices ?? 0 })),
            // Payment performance: credit given in the range against debt payments collected in it.
            creditGiven: m(salesNow.credit),
            debtCollected: m(paid.total),
            collectionRate: salesNow.credit > 0 ? Math.round((paid.total / salesNow.credit) * 100) : null,
        };
    }

    /* Suppliers and purchases */
    if (access.suppliers) {
        const [count, byStatus, top, overdue] = await Promise.all([
            col("suppliers").countDocuments({ isArchived: { $ne: true }, systemKey: null }),
            col("purchases").aggregate([{ $match: { createdAt: at(from, to) } }, { $group: { _id: { $cond: [{ $gt: ["$balanceDue", 0] }, "open", "paid"] }, count: { $sum: 1 }, total: { $sum: "$total" } } }]).toArray(),
            col("purchases")
                .aggregate([{ $match: { createdAt: at(from, to) } }, { $group: { _id: "$supplier", name: { $last: "$supplierName" }, total: { $sum: { $subtract: ["$total", { $ifNull: ["$returnedAmount", 0] }] } }, due: { $sum: "$balanceDue" }, count: { $sum: 1 } } }, { $sort: { total: -1 } }, { $limit: 6 }])
                .toArray(),
            col("purchases").aggregate([{ $match: { balanceDue: { $gt: 0 }, dueDate: { $ne: null, $lt: now } } }, { $group: { _id: null, amount: { $sum: "$balanceDue" }, count: { $sum: 1 } } }]).toArray(),
        ]);
        const st = new Map(byStatus.map((x) => [x._id, x]));
        out.suppliers = {
            total: count,
            purchases: (st.get("open")?.count ?? 0) + (st.get("paid")?.count ?? 0),
            purchaseValue: cur.purchases,
            previousValue: prev.purchases,
            paidPurchases: st.get("paid")?.count ?? 0,
            openPurchases: st.get("open")?.count ?? 0,
            owed: k.supplierDebt?.value ?? 0,
            overdue: overdue[0]?.count ?? 0,
            overdueAmount: m(overdue[0]?.amount),
            topSuppliers: top.map((s) => ({ id: String(s._id), name: s.name, total: m(s.total), due: m(s.due), count: s.count })),
        };
    }

    /* Inventory */
    if (access.stock) {
        const since = new Date(Math.max(from.getTime(), now.getTime() - 365 * DAY));
        const days = Math.max(1, Math.round((Math.min(to.getTime(), now.getTime()) - since.getTime()) / DAY));
        const [balances, sold, moves, expiring, expired] = await Promise.all([
            col("inventory_balances")
                .aggregate([
                    { $match: live },
                    { $group: { _id: "$product", quantity: { $sum: "$quantity" }, value: { $sum: "$value" } } },
                    { $lookup: { from: "products", localField: "_id", foreignField: "_id", as: "p", pipeline: [{ $project: { productName: 1, levels: 1, minimumStockQuantity: 1, category: 1 } }] } },
                    { $unwind: "$p" },
                    { $lookup: { from: "product_categories", localField: "p.category", foreignField: "_id", as: "c", pipeline: [{ $project: { name: 1 } }] } },
                ])
                .toArray(),
            col("sales")
                .aggregate([{ $match: done(since, to) }, { $unwind: "$items" }, { $group: { _id: "$items.product", baseUnits: { $sum: { $multiply: [{ $subtract: ["$items.quantity", "$items.returnedQuantity"] }, "$items.conversionToBaseUnit"] } } } }])
                .toArray(),
            bucketed("inventory_movements", { ...live, createdAt: at(from, to), direction: { $ne: 0 } }, "createdAt", unit, {
                inValue: { $sum: { $cond: [{ $gt: ["$valueChange", 0] }, "$valueChange", 0] } },
                outValue: { $sum: { $cond: [{ $lt: ["$valueChange", 0] }, { $multiply: ["$valueChange", -1] }, 0] } },
                inCount: { $sum: { $cond: [{ $eq: ["$direction", 1] }, 1, 0] } },
                outCount: { $sum: { $cond: [{ $eq: ["$direction", -1] }, 1, 0] } },
            }),
            col("inventory_batches").countDocuments({ remainingQuantity: { $gt: 0 }, expiresAt: { $gt: now, $lte: new Date(now.getTime() + warnDays * DAY) } }),
            col("inventory_batches").countDocuments({ remainingQuantity: { $gt: 0 }, expiresAt: { $ne: null, $lte: now } }),
        ]);
        const soldBy = new Map(sold.map((s) => [String(s._id), s.baseUnits]));
        const packedOf = (b, q) => {
            const ls = [...(b.p.levels ?? [])].sort((a, c) => a.levelOrder - c.levelOrder);
            if (!ls.length) return String(q);
            const parts = breakdown(q, ls).packed.filter((x) => x.count > 0).map((x) => `${x.count} ${x.levelName}`);
            return parts.length ? parts.join(" · ") : `0 ${ls[0].levelName}`;
        };
        const items = balances.map((b) => {
            const s = soldBy.get(String(b._id)) ?? 0;
            const perDay = s / days;
            return {
                id: String(b._id),
                productName: b.p.productName,
                category: b.c?.[0]?.name ?? null,
                quantity: b.quantity,
                stock: packedOf(b, b.quantity),
                min: b.p.minimumStockQuantity ?? 0,
                status: b.quantity <= 0 ? "out" : b.p.minimumStockQuantity > 0 && b.quantity <= b.p.minimumStockQuantity ? "low" : "ok",
                value: costUnitsToMinor(b.value),
                sold: packedOf(b, s),
                soldBase: s,
                daysLeft: perDay > 0 ? Math.round(b.quantity / perDay) : null,
            };
        });
        const byCat = new Map();
        for (const i of items) {
            const key = i.category ?? "";
            const c = byCat.get(key) ?? { name: i.category, products: 0, value: 0 };
            c.products += 1;
            c.value += i.value;
            byCat.set(key, c);
        }
        const pick = (i) => ({ id: i.id, productName: i.productName, stock: i.stock, status: i.status, sold: i.sold, daysLeft: i.daysLeft, ...(access.valuation ? { value: m(i.value) } : {}) });
        out.inventory = {
            products: items.length,
            totalBaseUnits: items.reduce((a, i) => a + i.quantity, 0),
            inStock: items.filter((i) => i.quantity > 0).length,
            low: items.filter((i) => i.status === "low").length,
            out: items.filter((i) => i.status === "out").length,
            expiring,
            expired,
            expiryWarningDays: warnDays,
            ...(access.valuation && inv ? { value: m(costUnitsToMinor(inv.end)), valueStart: m(costUnitsToMinor(inv.start)) } : {}),
            byCategory: [...byCat.values()].sort((a, b) => b.value - a.value || b.products - a.products).map((c) => ({ name: c.name, products: c.products, ...(access.valuation ? { value: m(c.value) } : {}) })),
            movement: keys.map((x) => {
                const r = moves.get(x.getTime());
                return { inCount: r?.inCount ?? 0, outCount: r?.outCount ?? 0, ...(access.valuation ? { inValue: m(costUnitsToMinor(r?.inValue ?? 0)), outValue: m(costUnitsToMinor(r?.outValue ?? 0)) } : {}) };
            }),
            needRestock: items
                .filter((i) => i.status !== "ok")
                .sort((a, b) => (a.status === b.status ? (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) : a.status === "out" ? -1 : 1))
                .slice(0, 8)
                .map(pick),
            fastMoving: items
                .filter((i) => i.soldBase > 0)
                .sort((a, b) => b.soldBase / Math.max(1, b.quantity) - a.soldBase / Math.max(1, a.quantity))
                .slice(0, 6)
                .map(pick),
            slowMoving: items
                .filter((i) => i.quantity > 0)
                .sort((a, b) => a.soldBase / Math.max(1, a.quantity) - b.soldBase / Math.max(1, b.quantity) || b.value - a.value)
                .slice(0, 6)
                .map(pick),
        };
    }

    /* Safekeeping funds: money held for other people — shown apart, never revenue or debt. */
    if (access.safekeeping) {
        const [[o], [u]] = await Promise.all([
            col("safekeeping_owners").aggregate([{ $match: { isArchived: { $ne: true } } }, { $group: { _id: null, owed: { $sum: "$owed" }, used: { $sum: "$used" }, withdrawals: { $sum: "$totals.withdrawals" }, transfers: { $sum: "$totals.transfers" }, owners: { $sum: { $cond: [{ $gt: ["$owed", 0] }, 1, 0] } } } }]).toArray(),
            col("safekeeping_transactions").aggregate([{ $match: { type: "BUSINESS_USE", status: "completed", outstanding: { $gt: 0 } } }, { $group: { _id: null, n: { $sum: 1 } } }]).toArray(),
        ]);
        out.safekeeping = { liability: m(o?.owed), held: m((o?.owed ?? 0) - (o?.used ?? 0)), used: m(o?.used), openUses: u?.n ?? 0, withdrawals: m(o?.withdrawals), transfers: m(o?.transfers), owners: o?.owners ?? 0 };
    }

    out.insights = insights(out, { from, to });
    out.alerts = await alerts(out, { access, now });
    out.activity = await activity({ access, isAdmin });
    return out;
}

/* ─── Smart insights: plain statements, each backed by the figures above ─────────────────────── */

function insights(d, { from, to }) {
    const list = [];
    const add = (id, tone, params = {}) => list.push({ id, tone, params });
    const k = d.kpis;
    if (k.revenue && k.revenue.previous > 0 && k.revenue.change !== null && Math.abs(k.revenue.change) >= 1) add(k.revenue.change > 0 ? "salesUp" : "salesDown", k.revenue.change > 0 ? "success" : "warning", { pct: Math.abs(k.revenue.change) });
    if (k.revenue && k.revenue.value > 0 && !k.revenue.previous) add("firstSales", "info", { amount: k.revenue.value });
    if (d.salesAnalytics?.mostProfitable?.[0]?.profit > 0) add("topProfit", "success", { name: d.salesAnalytics.mostProfitable[0].productName, amount: d.salesAnalytics.mostProfitable[0].profit });
    else if (d.salesAnalytics?.topProducts?.[0]) add("topSeller", "success", { name: d.salesAnalytics.topProducts[0].productName, amount: d.salesAnalytics.topProducts[0].revenue });
    if (d.inventory?.low || d.inventory?.out) add("restock", d.inventory.out ? "danger" : "warning", { low: d.inventory.low, out: d.inventory.out });
    if (k.customerDebt && k.customerDebt.change !== null && k.customerDebt.value !== k.customerDebt.previous) add(k.customerDebt.value > k.customerDebt.previous ? "debtUp" : "debtDown", k.customerDebt.value > k.customerDebt.previous ? "warning" : "success", { from: k.customerDebt.previous, to: k.customerDebt.value });
    if (k.expenses && k.expenses.previous > 0 && k.expenses.change !== null && Math.abs(k.expenses.change) >= 10) add(k.expenses.change > 0 ? "expensesUp" : "expensesDown", k.expenses.change > 0 ? "warning" : "success", { pct: Math.abs(k.expenses.change) });
    const wd = d.salesAnalytics?.byWeekday;
    const days = Math.round((to - from) / DAY);
    if (wd && days >= 13 && d.salesAnalytics.completed >= 5) {
        const best = [...wd].sort((a, b) => b.revenue - a.revenue)[0];
        if (best.revenue > 0) add("bestDay", "info", { day: best.day, amount: best.revenue });
    }
    if (d.customers?.overdue) add("overdue", "danger", { count: d.customers.overdue, amount: d.customers.overdueAmount });
    if (d.finance && d.finance.revenue > 0 && d.finance.previous.revenue > 0 && Math.abs(d.finance.netMargin - d.finance.previous.netMargin) >= 2) add(d.finance.netMargin > d.finance.previous.netMargin ? "marginUp" : "marginDown", d.finance.netMargin > d.finance.previous.netMargin ? "success" : "warning", { now: d.finance.netMargin, before: d.finance.previous.netMargin });
    if (d.finance && d.finance.revenue > 0 && d.finance.netProfit < 0) add("loss", "danger", { amount: -d.finance.netProfit });
    if (d.cash && (d.cash.moneyIn > 0 || d.cash.moneyOut > 0)) add(d.cash.net >= 0 ? "cashPositive" : "cashNegative", d.cash.net >= 0 ? "success" : "warning", { amount: Math.abs(d.cash.net) });
    if (d.suppliers?.overdue) add("supplierOverdue", "warning", { count: d.suppliers.overdue, amount: d.suppliers.overdueAmount });
    if (d.salesAnalytics?.topCustomers?.[0]) add("topCustomer", "info", { name: d.salesAnalytics.topCustomers[0].name, amount: d.salesAnalytics.topCustomers[0].revenue });
    if (d.customers?.collectionRate !== null && d.customers?.collectionRate !== undefined && d.customers.creditGiven > 0) add("collection", d.customers.collectionRate >= 80 ? "success" : "warning", { pct: d.customers.collectionRate });
    return list.slice(0, 10);
}

/* ─── Alerts: what needs attention now ───────────────────────────────────────────────────────── */

async function alerts(d, { access, now }) {
    const list = [];
    const add = (id, severity, params, to) => list.push({ id, severity, params, to });
    if (d.inventory?.out) add("out", "danger", { count: d.inventory.out }, "/inventory/low-stock?status=out");
    if (d.inventory?.low) add("low", "warning", { count: d.inventory.low }, "/inventory/low-stock");
    if (d.inventory?.expired) add("expired", "danger", { count: d.inventory.expired }, "/inventory/expiring?status=expired");
    if (d.inventory?.expiring) add("expiring", "warning", { count: d.inventory.expiring, days: d.inventory.expiryWarningDays }, "/inventory/expiring");
    if (d.customers?.overdue) add("customerOverdue", "danger", { count: d.customers.overdue, amount: d.customers.overdueAmount }, "/customers?status=overdue");
    if (access.customers) {
        const soon = await col("payment_agreements")
            .aggregate([
                { $match: { status: "active", dueDate: { $gte: new Date(now.getFullYear(), now.getMonth(), now.getDate()), $lte: new Date(now.getTime() + 7 * DAY) } } },
                { $sort: { dueDate: 1 } },
                { $limit: 3 },
                { $lookup: { from: "customers", localField: "customer", foreignField: "_id", as: "c", pipeline: [{ $project: { name: 1 } }] } },
            ])
            .toArray();
        for (const a of soon) add("upcoming", "info", { name: a.c?.[0]?.name ?? "", date: a.dueDate, amount: a.expectedAmount == null ? null : m(a.expectedAmount) }, `/customers/${a.customer}`);
    }
    if (d.suppliers?.overdue) add("supplierOverdue", "warning", { count: d.suppliers.overdue, amount: d.suppliers.overdueAmount }, "/suppliers?status=owed");
    if (d.kpis.pendingInvoices?.value) add("pending", "info", { count: d.kpis.pendingInvoices.value, amount: d.kpis.pendingInvoices.amount }, "/sales?status=pending");
    // Goods sold but not yet taken by the customer (payment and collection are separate).
    if (access.sales) {
        const waiting = { completedAt: { $ne: null }, stage: { $nin: ["cancelled", "pending"] }, items: { $elemMatch: { removed: { $ne: true }, quantity: { $gt: 0 }, taken: { $ne: true } } } };
        const [all, paid] = await Promise.all([col("sales").countDocuments(waiting), col("sales").countDocuments({ ...waiting, status: "paid" })]);
        if (all) add("awaitingCollection", "info", { count: all, paid }, "/sales?collection=waiting");
    }
    // Unusual changes: big swings against the comparison period.
    const big = (kpi) => kpi && kpi.previous > 0 && kpi.change !== null && Math.abs(kpi.change) >= 40;
    if (big(d.kpis.revenue)) add("revenueSwing", d.kpis.revenue.change < 0 ? "warning" : "info", { pct: d.kpis.revenue.change }, "/finance");
    if (big(d.kpis.expenses)) add("expensesSwing", d.kpis.expenses.change > 0 ? "warning" : "info", { pct: d.kpis.expenses.change }, "/expenses");
    return list;
}

/* ─── Recent business activity ───────────────────────────────────────────────────────────────── */

async function activity({ access, isAdmin }) {
    const L = 8;
    const recent = (name, match, projection) => col(name).find(match, { projection }).sort({ createdAt: -1 }).limit(L).toArray();
    const sources = await Promise.all([
        access.sales
            ? recent("sales", {}, { invoiceNumber: 1, customerName: 1, contactName: 1, total: 1, status: 1, stage: 1, createdAt: 1, soldByName: 1 }).then((r) =>
                  r.map((s) => ({ kind: "sale", at: s.createdAt, title: s.invoiceNumber, who: s.contactName || s.customerName, amount: m(s.total), status: s.stage === "pending" ? "pending" : s.status, by: s.soldByName, to: `/sales/${s._id}` }))
              )
            : [],
        access.cash || access.customers
            ? recent("payments", {}, { receiptNumber: 1, customerName: 1, amount: 1, method: 1, source: 1, reversedAt: 1, createdAt: 1, receivedByName: 1 }).then((r) =>
                  r.map((p) => ({ kind: p.source === "deposit" ? "deposit" : p.source === "payment" ? "debtPayment" : "payment", at: p.createdAt, title: p.receiptNumber, who: p.customerName, amount: m(p.amount), method: p.method, status: p.reversedAt ? "reversed" : "ok", by: p.receivedByName, to: `/payments/${p._id}` }))
              )
            : [],
        access.purchases
            ? recent("purchases", {}, { purchaseNumber: 1, supplierName: 1, contactName: 1, total: 1, status: 1, createdAt: 1, createdByName: 1 }).then((r) =>
                  r.map((p) => ({ kind: "purchase", at: p.createdAt, title: p.purchaseNumber, who: p.contactName || p.supplierName, amount: m(p.total), status: p.status, by: p.createdByName, to: `/purchases/${p._id}` }))
              )
            : [],
        access.suppliers
            ? recent("supplier_payments", {}, { paymentNumber: 1, supplierName: 1, supplier: 1, amount: 1, reversedAt: 1, createdAt: 1, paidByName: 1 }).then((r) =>
                  r.map((p) => ({ kind: "supplierPayment", at: p.createdAt, title: p.paymentNumber, who: p.supplierName, amount: m(p.amount), status: p.reversedAt ? "reversed" : "ok", by: p.paidByName, to: `/suppliers/${p.supplier}` }))
              )
            : [],
        access.movements
            ? recent("inventory_movements", { type: { $in: ["STOCK_RECEIPT", "STOCK_RETURN", "STOCK_REMOVAL", "STOCK_ADJUSTMENT_IN", "STOCK_ADJUSTMENT_OUT"] } }, { productName: 1, product: 1, type: 1, quantity: 1, level: 1, direction: 1, createdAt: 1, actorName: 1 }).then((r) =>
                  r.map((x) => ({ kind: x.type === "STOCK_RECEIPT" || x.type === "STOCK_RETURN" ? "stockIn" : "stockAdjust", type: x.type, at: x.createdAt, title: x.productName, who: `${x.direction < 0 ? "−" : "+"}${x.quantity} ${x.level?.levelName ?? ""}`.trim(), status: x.direction < 0 ? "out" : "in", by: x.actorName, to: `/products/${x.product}` }))
              )
            : [],
        access.customersList
            ? recent("customers", { systemKey: null }, { name: 1, phone: 1, createdAt: 1, createdByName: 1 }).then((r) => r.map((c) => ({ kind: "customer", at: c.createdAt, title: c.name, who: c.phone, by: c.createdByName, to: `/customers/${c._id}` })))
            : [],
        access.products ? recent("products", {}, { productName: 1, createdAt: 1, isArchived: 1 }).then((r) => r.map((p) => ({ kind: "product", at: p.createdAt, title: p.productName, status: p.isArchived ? "deleted" : "ok", to: p.isArchived ? "/products/recycle-bin" : `/products/${p._id}` }))) : [],
        access.expenses ? recent("expenses", {}, { expenseNumber: 1, categoryName: 1, amount: 1, voidedAt: 1, createdAt: 1, createdByName: 1 }).then((r) => r.map((e) => ({ kind: "expense", at: e.createdAt, title: e.expenseNumber, who: e.categoryName, amount: m(e.amount), status: e.voidedAt ? "voided" : "ok", by: e.createdByName, to: "/expenses" }))) : [],
        isAdmin
            ? col("audit_logs")
                  .find({ action: { $regex: /^(admin\.|staff\.|customers\.login|customers\.rules|wallet\.adjust|sales\.cancel|payments\.reverse|product\.purge)/ } }, { projection: { action: 1, success: 1, createdAt: 1, meta: 1 } })
                  .sort({ createdAt: -1 })
                  .limit(L)
                  .toArray()
                  .then((r) => r.map((a) => ({ kind: "admin", at: a.createdAt, title: auditLabel(a.action), status: a.success === false ? "failed" : "ok", to: "/admin/audit" })))
            : [],
    ]);
    return sources
        .flat()
        .sort((a, b) => new Date(b.at) - new Date(a.at))
        .slice(0, 16)
        .map((x, i) => ({ id: `${x.kind}-${i}-${new Date(x.at).getTime()}`, ...x }));
}
