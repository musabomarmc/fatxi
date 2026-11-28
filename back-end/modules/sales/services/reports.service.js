import mongoose from "mongoose";
import { priceFromMinor } from "../../products/lib/money.js";
import { Customer, LedgerEntry, Payment, Sale, SaleReturn } from "../models.js";
import { toLedger, toPayment, toSale } from "./serializers.js";

/** Financial reads. Every total is computed from the stored records, in minor units, then converted. */

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const m = (v) => priceFromMinor(v ?? 0);
const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** Sales figures count only what was paid or registered as debt: never a pending amount. */
const PENDING = { $ifNull: ["$pendingAmount", 0] };
const SETTLED = { $subtract: [{ $subtract: ["$total", "$returnedAmount"] }, PENDING] };
const CREDIT = { $subtract: [{ $subtract: ["$total", PENDING] }, { $add: ["$paidAtSale", "$creditApplied"] }] };
const COMPLETED = { completedAt: { $ne: null } };
const paged = (items, total, page, limit) => ({ items, total, page, pages: Math.max(1, Math.ceil(total / limit)) });

/** Day range from "YYYY-MM-DD" strings (inclusive), in server local time. */
export function dateRange(from, to, field) {
    if (!from && !to) return {};
    const r = {};
    if (from) r.$gte = new Date(`${from}T00:00:00`);
    if (to) r.$lte = new Date(`${to}T23:59:59.999`);
    return { [field]: r };
}

/** Customer dashboard totals — match the customers' ledgers by construction. */
export async function customersSummary() {
    const today = startOfDay();
    const [c] = await Customer.aggregate([
        { $match: { isArchived: false, systemKey: null } }, // system records (Walking Customer) are not customers to count
        {
            $group: {
                _id: null,
                customers: { $sum: 1 },
                outstanding: { $sum: { $cond: [{ $gt: ["$balance", 0] }, "$balance", 0] } },
                storeCredit: { $sum: { $ifNull: ["$wallet", 0] } }, // customer wallets
                withDebt: { $sum: { $cond: [{ $gt: ["$balance", 0] }, 1, 0] } },
                fullyPaid: { $sum: { $cond: [{ $and: [{ $lte: ["$balance", 0] }, { $gt: ["$salesCount", 0] }] }, 1, 0] } },
            },
        },
    ]);
    const [collected] = await Payment.aggregate([{ $match: { reversedAt: null } }, { $group: { _id: null, all: { $sum: "$amount" }, today: { $sum: { $cond: [{ $gte: ["$paidAt", today] }, "$amount", 0] } } } }]);
    const [refunds] = await SaleReturn.aggregate([{ $match: { refundMethod: "cash" } }, { $group: { _id: null, all: { $sum: "$refundAmount" }, today: { $sum: { $cond: [{ $gte: ["$createdAt", today] }, "$refundAmount", 0] } } } }]);
    const [salesToday] = await Sale.aggregate([{ $match: { createdAt: { $gte: today }, ...COMPLETED } }, { $group: { _id: null, total: { $sum: SETTLED }, count: { $sum: 1 }, credit: { $sum: { $max: [0, CREDIT] } } } }]);
    const overdue = await Sale.aggregate([{ $match: { balanceDue: { $gt: 0 }, dueDate: { $ne: null, $lt: new Date() } } }, { $group: { _id: null, amount: { $sum: "$balanceDue" }, count: { $sum: 1 } } }]);
    return {
        customers: c?.customers ?? 0,
        totalOutstanding: m(c?.outstanding),
        totalStoreCredit: m(c?.storeCredit),
        customersWithDebt: c?.withDebt ?? 0,
        customersFullyPaid: c?.fullyPaid ?? 0,
        // Money actually kept: payments received minus cash refunded on returns.
        totalCollected: m((collected?.all ?? 0) - (refunds?.all ?? 0)),
        collectedToday: m((collected?.today ?? 0) - (refunds?.today ?? 0)),
        refundedToday: m(refunds?.today),
        salesToday: m(salesToday?.total),
        salesTodayCount: salesToday?.count ?? 0,
        creditGivenToday: m(salesToday?.credit),
        overdueAmount: m(overdue[0]?.amount),
        overdueInvoices: overdue[0]?.count ?? 0,
    };
}

/** Completed invoices with at least one product the customer hasn't taken yet. */
export const WAITING_COLLECTION = {
    completedAt: { $ne: null },
    stage: { $nin: ["cancelled", "pending"] },
    items: { $elemMatch: { removed: { $ne: true }, quantity: { $gt: 0 }, taken: { $ne: true } } },
};

/** filters: { from, to, customerId, receivedBy, method, includeReversed } */
export async function listPayments(f, { page = 1, limit = 25 } = {}) {
    const q = { ...dateRange(f.from, f.to, "paidAt") };
    if (f.customerId) q.customer = oid(f.customerId);
    if (f.receivedBy) q.receivedBy = oid(f.receivedBy);
    if (f.method) q.method = f.method;
    if (!f.includeReversed) q.reversedAt = null;
    const [rows, total, [sum]] = await Promise.all([
        Payment.find(q).sort({ paidAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        Payment.countDocuments(q),
        Payment.aggregate([{ $match: { ...q, reversedAt: null } }, { $group: { _id: "$method", amount: { $sum: "$amount" }, count: { $sum: 1 } } }, { $group: { _id: null, amount: { $sum: "$amount" }, count: { $sum: "$count" }, byMethod: { $push: { method: "$_id", amount: "$amount", count: "$count" } } } }]),
    ]);
    return {
        ...paged(rows.map(toPayment), total, page, limit),
        totals: { amount: m(sum?.amount), count: sum?.count ?? 0, byMethod: (sum?.byMethod ?? []).map((b) => ({ method: b.method, amount: m(b.amount), count: b.count })) },
    };
}

/** filters: { from, to, customerId, soldBy, status: all|unpaid|partial|paid|open|overdue, credit: bool } */
export async function listSales(f, { page = 1, limit = 25 } = {}) {
    const q = { ...dateRange(f.from, f.to, "createdAt") };
    if (f.customerId) q.customer = oid(f.customerId);
    if (f.soldBy) q.soldBy = oid(f.soldBy);
    if (["unpaid", "partial", "paid", "cancelled"].includes(f.status)) q.status = f.status;
    if (f.status === "pending") q.stage = "pending";
    if (f.status === "open") q.balanceDue = { $gt: 0 };
    if (f.status === "overdue") Object.assign(q, { balanceDue: { $gt: 0 }, dueDate: { $ne: null, $lt: new Date() } });
    if (f.credit) q.$expr = { $gt: [CREDIT, 0] }; // sold on credit
    if (f.search) q.invoiceNumber = { $regex: f.search.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "") };
    const base = { ...q };
    if (f.collection === "waiting") Object.assign(q, WAITING_COLLECTION);
    if (f.collection === "collected") Object.assign(q, { completedAt: { $ne: null }, stage: { $nin: ["cancelled", "pending"] }, items: { $not: WAITING_COLLECTION.items } });
    const sort = f.status === "overdue" ? { dueDate: 1, _id: 1 } : { createdAt: -1, _id: -1 };
    const [rows, total, [sum], waiting] = await Promise.all([
        Sale.find(q).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
        Sale.countDocuments(q),
        Sale.aggregate([{ $match: q }, { $group: { _id: null, total: { $sum: "$total" }, paid: { $sum: "$amountPaid" }, due: { $sum: "$balanceDue" }, count: { $sum: 1 } } }]),
        Sale.countDocuments({ ...base, ...WAITING_COLLECTION }),
    ]);
    return { ...paged(rows.map(toSale), total, page, limit), totals: { total: m(sum?.total), paid: m(sum?.paid), due: m(sum?.due), count: sum?.count ?? 0, waitingCollection: waiting } };
}

export async function topDebtors(limit = 10) {
    const rows = await Customer.find({ isArchived: false, balance: { $gt: 0 } }).sort({ balance: -1 }).limit(limit).lean();
    const oldest = await Sale.aggregate([{ $match: { customer: { $in: rows.map((r) => r._id) }, balanceDue: { $gt: 0 } } }, { $group: { _id: "$customer", oldest: { $min: "$createdAt" }, invoices: { $sum: 1 }, overdue: { $sum: { $cond: [{ $and: [{ $ne: ["$dueDate", null] }, { $lt: ["$dueDate", new Date()] }] }, 1, 0] } } } }]);
    const byId = new Map(oldest.map((o) => [String(o._id), o]));
    return rows.map((c) => ({ id: String(c._id), name: c.name, phone: c.phone, debt: m(c.balance), openInvoices: byId.get(String(c._id))?.invoices ?? 0, overdueInvoices: byId.get(String(c._id))?.overdue ?? 0, oldestOpenSince: byId.get(String(c._id))?.oldest ?? null, lastPaymentAt: c.lastPaymentAt }));
}

/** Account statement: opening balance, every entry in the period with running balance, closing balance. */
export async function statement(customerId, { from, to } = {}) {
    const customer = await Customer.findById(customerId).lean();
    const range = dateRange(from, to, "createdAt");
    const before = from ? await LedgerEntry.findOne({ customer: customer._id, createdAt: { $lt: new Date(`${from}T00:00:00`) } }).sort({ createdAt: -1, _id: -1 }).lean() : null;
    const entries = await LedgerEntry.find({ customer: customer._id, ...range }).sort({ createdAt: 1, _id: 1 }).lean();
    const opening = before?.balanceAfter ?? 0;
    const closing = entries.length ? entries.at(-1).balanceAfter : opening;
    const sum = (t) => entries.filter((e) => e.type === t).reduce((s, e) => s + Math.abs(e.amount), 0);
    return {
        from: from ?? null,
        to: to ?? null,
        openingBalance: m(opening),
        closingBalance: m(closing),
        totals: { sales: m(sum("SALE")), payments: m(sum("PAYMENT")), reversals: m(sum("PAYMENT_REVERSAL")) },
        entries: entries.map(toLedger),
    };
}

const TZ = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * Day by day for the last `days` days (today included): sales (net of returns on those sales),
 * money received (payments − cash refunds) and credit given (what wasn't paid at the till).
 */
export async function salesTrend(days = 30) {
    const start = startOfDay(new Date(Date.now() - (days - 1) * 86_400_000));
    const fmt = (field) => ({ $dateToString: { format: "%Y-%m-%d", date: field, timezone: TZ } });
    const [sales, paid, refunds] = await Promise.all([
        Sale.aggregate([{ $match: { createdAt: { $gte: start }, ...COMPLETED } }, { $group: { _id: fmt("$createdAt"), sales: { $sum: SETTLED }, credit: { $sum: { $max: [0, CREDIT] } }, count: { $sum: 1 } } }]),
        Payment.aggregate([{ $match: { createdAt: { $gte: start }, reversedAt: null } }, { $group: { _id: fmt("$createdAt"), total: { $sum: "$amount" } } }]),
        SaleReturn.aggregate([{ $match: { createdAt: { $gte: start }, refundMethod: "cash" } }, { $group: { _id: fmt("$createdAt"), total: { $sum: "$refundAmount" } } }]),
    ]);
    const s = new Map(sales.map((x) => [x._id, x]));
    const p = new Map(paid.map((x) => [x._id, x.total]));
    const r = new Map(refunds.map((x) => [x._id, x.total]));
    const out = [];
    for (let i = 0; i < days; i++) {
        const key = dayKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
        out.push({ day: key, sales: m(s.get(key)?.sales), received: m((p.get(key) ?? 0) - (r.get(key) ?? 0)), credit: m(s.get(key)?.credit), count: s.get(key)?.count ?? 0 });
    }
    return out;
}

/** What customers owe, by how late it is. */
export async function debtAging() {
    const now = new Date();
    const lateDays = { $divide: [{ $subtract: [now, "$dueDate"] }, 86_400_000] };
    const rows = await Sale.aggregate([
        { $match: { balanceDue: { $gt: 0 } } },
        {
            $group: {
                _id: {
                    $switch: {
                        branches: [
                            { case: { $or: [{ $eq: ["$dueDate", null] }, { $gte: ["$dueDate", now] }] }, then: "notDue" },
                            { case: { $lte: [lateDays, 30] }, then: "d30" },
                            { case: { $lte: [lateDays, 60] }, then: "d60" },
                            { case: { $lte: [lateDays, 90] }, then: "d90" },
                        ],
                        default: "d90plus",
                    },
                },
                amount: { $sum: "$balanceDue" },
                invoices: { $sum: 1 },
            },
        },
    ]);
    const by = new Map(rows.map((x) => [x._id, x]));
    return ["notDue", "d30", "d60", "d90", "d90plus"].map((bucket) => ({ bucket, amount: m(by.get(bucket)?.amount), invoices: by.get(bucket)?.invoices ?? 0 }));
}

/**
 * Who owes whom, as plain sentences with the documents behind each amount:
 *   owedToYou — customers with debt (their open invoices) and suppliers holding an advance;
 *   youOwe    — suppliers the store owes (their open purchases) and customers holding store credit.
 * Supplier figures come straight from the Purchases module's collections and only when the viewer
 * may see supplier debts (and the module is installed).
 */
export async function balancesReport({ suppliers = false } = {}) {
    const now = new Date();
    const overdue = (d) => Boolean(d && new Date(d) < now);
    const customers = await Customer.find({ isArchived: false, $or: [{ balance: { $ne: 0 } }, { wallet: { $gt: 0 } }] }).sort({ balance: -1 }).limit(500).lean();
    const debtors = customers.filter((c) => c.balance > 0);
    const open = await Sale.find({ customer: { $in: debtors.map((c) => c._id) }, balanceDue: { $gt: 0 } }).sort({ createdAt: 1 }).select("customer invoiceNumber balanceDue dueDate createdAt").lean();
    const invoicesOf = new Map();
    for (const s of open) {
        const k = String(s.customer);
        if (!invoicesOf.has(k)) invoicesOf.set(k, []);
        invoicesOf.get(k).push({ id: String(s._id), number: s.invoiceNumber, amount: m(s.balanceDue), dueDate: s.dueDate ?? null, overdue: overdue(s.dueDate), date: s.createdAt });
    }
    const owedToYou = debtors.map((c) => ({ kind: "customer", id: String(c._id), name: c.name, phone: c.phone ?? "", amount: m(c.balance), documents: invoicesOf.get(String(c._id)) ?? [] }));
    const youOwe = customers.filter((c) => (c.wallet ?? 0) > 0).map((c) => ({ kind: "customerCredit", id: String(c._id), name: c.name, phone: c.phone ?? "", amount: m(c.wallet), documents: [] }));

    const db = mongoose.connection.db;
    if (suppliers && (await db.listCollections({ name: "suppliers" }).hasNext())) {
        const sups = await db.collection("suppliers").find({ isArchived: { $ne: true }, balance: { $ne: 0 } }).sort({ balance: -1 }).limit(500).toArray();
        const owedTo = sups.filter((s) => s.balance > 0);
        const purchases = await db.collection("purchases").find({ supplier: { $in: owedTo.map((s) => s._id) }, balanceDue: { $gt: 0 } }).sort({ createdAt: 1 }).project({ supplier: 1, purchaseNumber: 1, balanceDue: 1, dueDate: 1, createdAt: 1 }).toArray();
        const docsOf = new Map();
        for (const p of purchases) {
            const k = String(p.supplier);
            if (!docsOf.has(k)) docsOf.set(k, []);
            docsOf.get(k).push({ id: String(p._id), number: p.purchaseNumber, amount: m(p.balanceDue), dueDate: p.dueDate ?? null, overdue: overdue(p.dueDate), date: p.createdAt });
        }
        youOwe.unshift(...owedTo.map((s) => ({ kind: "supplier", id: String(s._id), name: s.name, phone: s.phone ?? "", amount: m(s.balance), documents: docsOf.get(String(s._id)) ?? [] })));
        owedToYou.push(...sups.filter((s) => s.balance < 0).map((s) => ({ kind: "supplierAdvance", id: String(s._id), name: s.name, phone: s.phone ?? "", amount: m(-s.balance), documents: [] })));
    }
    const sum = (rows) => Math.round(rows.reduce((t, r) => t + r.amount * 100, 0)) / 100;
    return { owedToYou, youOwe, totals: { owedToYou: sum(owedToYou), youOwe: sum(youOwe) }, includesSuppliers: Boolean(suppliers) };
}
