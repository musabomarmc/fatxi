import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { audit } from "../../services/audit.service.js";
import { deleteFile, saveImage } from "../../services/file.service.js";
import { storage } from "../../services/storage/index.js";
import { File } from "../../models/file.model.js";
import { AppError, badRequest, conflict, notFound } from "../../utils/AppError.js";
import { ALL_METHODS, PAYMENT_METHODS, RETIRED_METHODS } from "../../../shared/paymentMethods.js";
import { FINANCE_CATEGORY } from "../../../shared/financeCategories.js";
import { priceFromMinor, priceInput } from "../products/lib/money.js";
import { displayName, ensureCounter, inTransaction, nextSequence } from "../products/services/common.js";
import { profitReport } from "../reports/services.js";
import { FinanceEvent, FinanceTransaction } from "./models.js";
import { allMovements, inValue, outValue } from "./movements.js";

/**
 * Finance: balances, ledger, statements and reports, all computed from the records that moved the
 * money (see movements.js), plus the "other transactions" only this module records.
 *
 * Two different questions, never mixed:
 *   Money (cash basis) — what entered or left each account, and the balance it left. Transfers move
 *     money between the business's own accounts and are neither received nor paid.
 *   Profit (accrual)   — revenue, cost of goods and expenses (the same calculation as Profit & reports),
 *     plus other income / other expenses. Capital, loans, advances, refunds and transfers never reach it.
 */

const m = (v) => priceFromMinor(Math.round(v ?? 0));
const col = (name) => mongoose.connection.collection(name);
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const paged = (items, total, page, limit) => ({ items, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
const sum = (rows, f) => rows.reduce((t, r) => t + f(r), 0);

export const MOBILE_ACCOUNTS = ["evc_plus", "edahab", "merchant", "somnet", "mobile_money"];
export const BANK_ACCOUNTS = ["bank_transfer"];

/* ─── Periods ─────────────────────────────────────────────────────────────────────────────────── */

/** "2026-12-01" (whole day) or "2026-12-01T14:30" (that minute) → Date bounds; missing = open-ended. */
export function bounds({ from, to } = {}) {
    const start = from ? new Date(from.length === 10 ? `${from}T00:00:00` : from) : null;
    const end = to ? new Date(to.length === 10 ? `${to}T23:59:59.999` : `${to}:59.999`) : null;
    if ((start && isNaN(start)) || (end && isNaN(end))) throw badRequest("Use a valid date");
    if (start && end && start > end) throw badRequest("The start date is after the end date", { fields: { from: "After the end date" } });
    return { start, end };
}
const inRange = (l, { start, end }) => (!start || l.at >= start) && (!end || l.at <= end);

/* ─── Lines for the API ───────────────────────────────────────────────────────────────────────── */

export const toLine = (l, extra = {}) => ({
    key: l.key,
    source: l.source,
    id: l.id,
    number: l.number,
    at: l.at,
    group: l.group,
    type: l.type,
    class: l.class,
    category: l.category ?? null,
    account: l.account,
    counterAccount: l.counterAccount ?? null,
    direction: l.effect > 0 ? "in" : "out",
    amount: m(l.amount),
    moneyIn: m(l.effect > 0 ? l.amount : 0),
    moneyOut: m(l.effect < 0 ? l.amount : 0),
    party: l.party,
    reference: l.reference ?? "",
    description: l.description ?? "",
    recordedBy: l.recordedBy ?? "",
    document: l.document,
    related: l.related ?? [],
    reversal: Boolean(l.reversal),
    ...extra,
});

/** Accounts that exist: every current method, and retired ones that still have records. */
function accountsOf(lines) {
    const used = new Set(lines.map((l) => l.account));
    return [...PAYMENT_METHODS, ...RETIRED_METHODS.filter((a) => used.has(a)), ...[...used].filter((a) => a && !ALL_METHODS.includes(a))];
}

/** Balance of each account just before `start` and at `end`. */
function balances(lines, { start, end }) {
    const opening = new Map();
    const closing = new Map();
    for (const l of lines) {
        const v = l.effect * l.amount;
        if (start && l.at < start) opening.set(l.account, (opening.get(l.account) ?? 0) + v);
        if (!end || l.at <= end) closing.set(l.account, (closing.get(l.account) ?? 0) + v);
    }
    return { opening, closing };
}
const total = (map, accounts) => sum(accounts ?? [...map.keys()], (a) => map.get(a) ?? 0);

/* ─── Filters shared by ledger, money in / out and statements ─────────────────────────────────── */

function matches(l, f) {
    if (f.group && l.group !== f.group) return false;
    if (f.type && l.type !== f.type) return false;
    if (f.class && l.class !== f.class) return false;
    if (f.source && l.source !== f.source) return false;
    if (f.partyKind && l.party?.kind !== f.partyKind) return false;
    if (f.partyId && l.party?.id !== f.partyId) return false;
    if (f.recordedBy && !(l.recordedBy ?? "").toLowerCase().includes(f.recordedBy.toLowerCase())) return false;
    if (f.search) {
        const q = f.search.trim().toLowerCase();
        const hay = [l.number, l.reference, l.party?.name, l.description, ...(l.related ?? [])].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
    }
    return true;
}

/**
 * The ledger: every line in order with the balance it left. The running balance is the real balance of
 * the chosen account(s) — filters only hide lines, they never change the balance a line shows.
 */
export async function ledger(f = {}, { page = 1, limit = 50 } = {}) {
    const range = bounds(f);
    const all = (await allMovements()).filter((l) => !f.account || l.account === f.account);
    let running = 0;
    const rows = [];
    let opening = 0;
    let inMinor = 0;
    let outMinor = 0;
    for (const l of all) {
        if (range.start && l.at < range.start) {
            opening += l.effect * l.amount;
            running = opening;
            continue;
        }
        if (range.end && l.at > range.end) break;
        running += l.effect * l.amount;
        if (matches(l, f)) {
            rows.push(toLine(l, { balance: m(running) }));
            if (l.effect > 0) inMinor += l.amount;
            else outMinor += l.amount;
        }
    }
    const closing = running;
    const newestFirst = f.order === "desc";
    const ordered = newestFirst ? [...rows].reverse() : rows;
    return {
        account: f.account ?? null,
        from: f.from ?? null,
        to: f.to ?? null,
        openingBalance: m(opening),
        closingBalance: m(closing),
        totals: { moneyIn: m(inMinor), moneyOut: m(outMinor), count: rows.length },
        ...paged(ordered.slice((page - 1) * limit, page * limit), rows.length, page, limit),
    };
}

/** Money In or Money Out: the lines of that section (a reversal is a negative line), with totals by type and account. */
export async function moneyFlow(side, f = {}, { page = 1, limit = 50 } = {}) {
    const range = bounds(f);
    const value = side === "in" ? inValue : outValue;
    const rows = (await allMovements()).filter((l) => l.group === side && inRange(l, range) && (!f.account || l.account === f.account) && matches(l, f));
    const byType = new Map();
    const byAccount = new Map();
    for (const l of rows) {
        byType.set(l.type, (byType.get(l.type) ?? 0) + value(l));
        byAccount.set(l.account, (byAccount.get(l.account) ?? 0) + value(l));
    }
    const newestFirst = [...rows].reverse();
    return {
        side,
        amountTotal: m(sum(rows, value)),
        byType: [...byType].map(([type, v]) => ({ type, amount: m(v) })).sort((a, b) => b.amount - a.amount),
        byAccount: [...byAccount].map(([account, v]) => ({ account, amount: m(v) })).sort((a, b) => b.amount - a.amount),
        ...paged(newestFirst.slice((page - 1) * limit, page * limit).map((l) => toLine(l, { value: m(value(l)) })), rows.length, page, limit),
    };
}

/* ─── Profit (accrual) ────────────────────────────────────────────────────────────────────────── */

/** Profit & Loss: the Profit & reports figures, plus other income and other expenses from Finance. */
export async function profitAndLoss(f = {}, lines = null) {
    const range = bounds(f);
    const report = await profitReport({ from: range.start, to: range.end });
    const all = lines ?? (await allMovements());
    const inPeriod = all.filter((l) => l.source === "finance" && inRange(l, range));
    const group = (cls, value) => {
        const map = new Map();
        for (const l of inPeriod.filter((x) => x.class === cls)) map.set(l.type, (map.get(l.type) ?? 0) + value(l));
        return [...map].map(([type, v]) => ({ type, amount: m(v) })).filter((x) => x.amount !== 0);
    };
    const otherIncome = group("income", inValue);
    const otherExpenses = group("expense", outValue);
    const s = report.summary;
    const otherIn = sum(otherIncome, (x) => x.amount);
    const otherOut = sum(otherExpenses, (x) => x.amount);
    const r2 = (v) => Math.round(v * 100) / 100;
    return {
        from: f.from ?? null,
        to: f.to ?? null,
        salesCount: s.salesCount,
        grossSales: s.grossSales,
        discounts: s.discounts,
        returns: s.returns,
        revenue: s.revenue,
        costOfGoods: s.costOfGoods,
        grossProfit: s.grossProfit,
        expenses: s.expenses,
        expensesByCategory: report.expensesByCategory,
        operatingProfit: s.netProfit,
        otherIncome,
        otherExpenses,
        totalOtherIncome: r2(otherIn),
        totalOtherExpenses: r2(otherOut),
        netProfit: r2(s.netProfit + otherIn - otherOut),
    };
}

/* ─── Dashboard & period report ───────────────────────────────────────────────────────────────── */

async function partnershipTotals() {
    if (!env.modules.includes("partnerships")) return null;
    const [r] = await col("profit_distributions").aggregate([{ $match: { status: "final" } }, { $unwind: "$allocations" }, { $group: { _id: null, allocated: { $sum: "$allocations.amount" }, paid: { $sum: "$allocations.paid" } } }]).toArray();
    return { allocated: m(r?.allocated), paid: m(r?.paid), unpaid: m((r?.allocated ?? 0) - (r?.paid ?? 0)) };
}

async function outstanding() {
    const [c] = await col("customers").aggregate([{ $match: { balance: { $gt: 0 } } }, { $group: { _id: null, amount: { $sum: "$balance" }, count: { $sum: 1 } } }]).toArray();
    const [w] = await col("customers").aggregate([{ $match: { wallet: { $gt: 0 } } }, { $group: { _id: null, amount: { $sum: "$wallet" } } }]).toArray();
    const hasSuppliers = env.modules.includes("purchases");
    const [sup] = hasSuppliers ? await col("suppliers").aggregate([{ $match: { balance: { $gt: 0 } } }, { $group: { _id: null, amount: { $sum: "$balance" }, count: { $sum: 1 } } }]).toArray() : [];
    return { customers: { amount: m(c?.amount), count: c?.count ?? 0 }, customerCredit: m(w?.amount), suppliers: hasSuppliers ? { amount: m(sup?.amount), count: sup?.count ?? 0 } : null };
}

export async function dashboard(f = {}) {
    const range = bounds(f);
    const lines = await allMovements();
    const { opening, closing } = balances(lines, range);
    const period = lines.filter((l) => inRange(l, range));
    const accounts = accountsOf(lines).map((a) => ({ account: a, retired: RETIRED_METHODS.includes(a), opening: m(opening.get(a)), closing: m(closing.get(a)) }));
    const [pnl, owed, partners] = await Promise.all([profitAndLoss(f, lines), outstanding(), partnershipTotals()]);
    return {
        from: f.from ?? null,
        to: f.to ?? null,
        profit: { revenue: pnl.revenue, costOfGoods: pnl.costOfGoods, grossProfit: pnl.grossProfit, expenses: pnl.expenses, otherIncome: pnl.totalOtherIncome, otherExpenses: pnl.totalOtherExpenses, netProfit: pnl.netProfit },
        money: {
            openingBalance: m(total(opening)),
            closingBalance: m(total(closing)),
            received: m(sum(period, inValue)),
            paid: m(sum(period, outValue)),
            mobileMoney: m(total(closing, MOBILE_ACCOUNTS)),
            bank: m(total(closing, BANK_ACCOUNTS)),
            other: m(total(closing) - total(closing, [...MOBILE_ACCOUNTS, ...BANK_ACCOUNTS])),
        },
        accounts,
        owed,
        partners,
    };
}

/** A period's report: money (opening, received, paid, net movement, closing) and profit, per account too. */
export async function periodReport(f = {}) {
    const range = bounds(f);
    const lines = await allMovements();
    const { opening, closing } = balances(lines, range);
    const period = lines.filter((l) => inRange(l, range));
    const pnl = await profitAndLoss(f, lines);
    const received = sum(period, inValue);
    const paid = sum(period, outValue);
    const accounts = accountsOf(lines).map((a) => {
        const mine = period.filter((l) => l.account === a);
        return {
            account: a,
            opening: m(opening.get(a)),
            received: m(sum(mine, inValue)),
            paid: m(sum(mine, outValue)),
            transfers: m(sum(mine.filter((l) => l.group === "transfer"), (l) => l.effect * l.amount)),
            openingEntries: m(sum(mine.filter((l) => l.group === "opening"), (l) => l.effect * l.amount)),
            closing: m(closing.get(a)),
        };
    });
    return {
        from: f.from ?? null,
        to: f.to ?? null,
        openingBalance: m(total(opening)),
        received: m(received),
        paid: m(paid),
        netMovement: m(received - paid),
        openingEntries: m(sum(period.filter((l) => l.group === "opening"), (l) => l.effect * l.amount)),
        closingBalance: m(total(closing)),
        revenue: pnl.revenue,
        expenses: pnl.expenses,
        netProfit: pnl.netProfit,
        pnl,
        accounts,
    };
}

/* ─── One movement, in full ───────────────────────────────────────────────────────────────────── */

const SOURCE_COLLECTION = { payments: "payments", sale_returns: "sale_returns", customer_wallet: "customer_wallet", supplier_payments: "supplier_payments", purchase_returns: "purchase_returns", expenses: "expenses", partner_payments: "partner_payments", safekeeping: "safekeeping_transactions", finance: "finance_transactions" };

/** Every line of one record, the account balance before and after each, and the record itself. */
export async function movementDetail(source, id) {
    const name = SOURCE_COLLECTION[source];
    if (!name || !mongoose.isValidObjectId(id)) throw notFound("Transaction not found");
    const lines = await allMovements();
    const running = new Map();
    const mine = [];
    for (const l of lines) {
        const before = running.get(l.account) ?? 0;
        const after = before + l.effect * l.amount;
        running.set(l.account, after);
        if (l.source === source && l.id === String(id)) mine.push(toLine(l, { balanceBefore: m(before), balanceAfter: m(after) }));
    }
    if (!mine.length) throw notFound("Transaction not found");
    const doc = await col(name).findOne({ _id: oid(id) });
    const extra = { createdAt: doc?.createdAt ?? null, updatedAt: doc?.updatedAt ?? doc?.createdAt ?? null };
    if (source === "finance") {
        const events = await FinanceEvent.find({ transaction: doc._id }).sort({ createdAt: 1, _id: 1 }).lean();
        extra.transaction = toTransaction(doc);
        extra.history = events.map(toEvent);
    }
    return { source, id: String(id), number: mine[0].number, lines: mine, ...extra };
}

/* ─── Statements by customer, supplier, expense category, partner; sales ──────────────────────── */

/** Customers (or suppliers) with their opening balance, what happened in the period and the closing balance. */
async function accountParties(kind, f, { page = 1, limit = 50 }) {
    const range = bounds(f);
    const people = kind === "customer" ? "customers" : "suppliers";
    const ledgerCol = kind === "customer" ? "customer_ledger" : "supplier_ledger";
    const key = kind === "customer" ? "customer" : "supplier";
    const q = { ...(kind === "customer" ? { systemKey: null } : {}), ...(f.search ? { name: { $regex: f.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } } : {}) };
    const list = await col(people).find(q, { projection: { name: 1, phone: 1, balance: 1, isArchived: 1 } }).sort({ name: 1 }).toArray();
    const ids = list.map((p) => p._id);
    const openings = range.start ? await col(ledgerCol).aggregate([{ $match: { [key]: { $in: ids }, createdAt: { $lt: range.start } } }, { $sort: { createdAt: 1, _id: 1 } }, { $group: { _id: `$${key}`, balance: { $last: "$balanceAfter" } } }]).toArray() : [];
    const dates = { ...(range.start ? { $gte: range.start } : {}), ...(range.end ? { $lte: range.end } : {}) };
    const moves = await col(ledgerCol).aggregate([{ $match: { [key]: { $in: ids }, ...(range.start || range.end ? { createdAt: dates } : {}) } }, { $group: { _id: { p: `$${key}`, t: "$type" }, amount: { $sum: "$amount" }, n: { $sum: 1 } } }]).toArray();
    const open = new Map(openings.map((o) => [String(o._id), o.balance]));
    const by = new Map();
    for (const x of moves) {
        const k = String(x._id.p);
        if (!by.has(k)) by.set(k, {});
        by.get(k)[x._id.t] = (by.get(k)[x._id.t] ?? 0) + x.amount;
        by.get(k).n = (by.get(k).n ?? 0) + x.n;
    }
    const rows = list
        .map((p) => {
            const t = by.get(String(p._id)) ?? {};
            const opening = open.get(String(p._id)) ?? 0;
            const all = Object.entries(t).filter(([k]) => k !== "n").reduce((s2, [, v]) => s2 + v, 0);
            const main = kind === "customer" ? { sales: t.SALE ?? 0, payments: -((t.PAYMENT ?? 0) + (t.WALLET_PAYMENT ?? 0)), returns: -(t.RETURN ?? 0) } : { purchases: t.PURCHASE ?? 0, payments: -(t.PAYMENT ?? 0), returns: -(t.RETURN ?? 0) };
            const mainNet = (main.sales ?? main.purchases) - main.payments - main.returns;
            return { id: String(p._id), name: p.name, phone: p.phone ?? "", archived: Boolean(p.isArchived), opening, ...main, adjustments: all - mainNet, closing: opening + all, entries: t.n ?? 0, current: p.balance ?? 0 };
        })
        .filter((r) => f.all === "true" || r.entries > 0 || r.opening !== 0 || r.current !== 0);
    const money = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" && !["entries"].includes(k) ? m(v) : v]));
    const totals = rows.reduce((t, r) => {
        for (const k of ["opening", "sales", "purchases", "payments", "returns", "adjustments", "closing"]) if (r[k] !== undefined) t[k] = (t[k] ?? 0) + r[k];
        return t;
    }, {});
    return { kind, ...paged(rows.slice((page - 1) * limit, page * limit).map(money), rows.length, page, limit), totals: money(totals) };
}
export const customerStatements = (f, p) => accountParties("customer", f, p);
export const supplierStatements = (f, p) => accountParties("supplier", f, p);

/** Expenses of one category (or all), each with the running total; voids are negative lines. */
export async function expenseStatement(f = {}, { page = 1, limit = 100 } = {}) {
    const range = bounds(f);
    const lines = (await allMovements()).filter((l) => l.source === "expenses" && inRange(l, range) && (!f.category || l.category === f.category) && (!f.account || l.account === f.account) && matches(l, f));
    let running = 0;
    const rows = lines.map((l) => {
        running += outValue(l);
        return toLine(l, { value: m(outValue(l)), runningTotal: m(running) });
    });
    const byCategory = new Map();
    for (const l of lines) byCategory.set(l.category, (byCategory.get(l.category) ?? 0) + outValue(l));
    return {
        category: f.category ?? null,
        amountTotal: m(running),
        byCategory: [...byCategory].map(([category, v]) => ({ category, amount: m(v) })).sort((a, b) => b.amount - a.amount),
        ...paged(rows.slice((page - 1) * limit, page * limit), rows.length, page, limit),
    };
}

/** Every invoice in the period, how it was paid, and the net sales revenue. */
export async function salesStatement(f = {}, { page = 1, limit = 50 } = {}) {
    const range = bounds(f);
    const match = { completedAt: { $ne: null }, ...(range.start || range.end ? { createdAt: { ...(range.start ? { $gte: range.start } : {}), ...(range.end ? { $lte: range.end } : {}) } } : {}), ...(f.search ? { invoiceNumber: { $regex: f.search.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "") } } : {}) };
    const PENDING = { $ifNull: ["$pendingAmount", 0] };
    const CREDIT = { $max: [0, { $subtract: [{ $subtract: ["$total", PENDING] }, { $add: ["$paidAtSale", "$creditApplied"] }] }] };
    const NET = { $subtract: [{ $subtract: ["$total", "$returnedAmount"] }, PENDING] };
    const [rows, count, [t]] = await Promise.all([
        col("sales").find(match, { projection: { invoiceNumber: 1, customer: 1, customerName: 1, createdAt: 1, subtotal: 1, discount: 1, total: 1, returnedAmount: 1, paidAtSale: 1, creditApplied: 1, pendingAmount: 1, amountPaid: 1, balanceDue: 1, status: 1, soldByName: 1, walkIn: 1 } }).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
        col("sales").countDocuments(match),
        col("sales").aggregate([{ $match: match }, { $group: { _id: null, subtotal: { $sum: "$subtotal" }, discount: { $sum: "$discount" }, total: { $sum: "$total" }, returned: { $sum: "$returnedAmount" }, paidAtSale: { $sum: "$paidAtSale" }, wallet: { $sum: "$creditApplied" }, credit: { $sum: CREDIT }, net: { $sum: NET }, due: { $sum: "$balanceDue" }, count: { $sum: 1 } } }]).toArray(),
    ]);
    const lines = (await allMovements()).filter((l) => inRange(l, range));
    const credit = (s2) => Math.max(0, s2.total - (s2.pendingAmount ?? 0) - (s2.paidAtSale + (s2.creditApplied ?? 0)));
    return {
        totals: {
            invoices: t?.count ?? 0,
            grossSales: m(t?.subtotal),
            discounts: m(t?.discount),
            totalSales: m(t?.total),
            returns: m(t?.returned),
            paidAtSale: m(t?.paidAtSale),
            paidFromWallet: m(t?.wallet),
            creditSales: m(t?.credit),
            netRevenue: m(t?.net),
            stillOwed: m(t?.due),
            customerPayments: m(sum(lines.filter((l) => l.type === "customer_payment"), inValue)),
            refunds: m(sum(lines.filter((l) => l.type === "sale_refund"), outValue)),
        },
        ...paged(
            rows.map((s2) => ({ id: String(s2._id), number: s2.invoiceNumber, at: s2.createdAt, customer: { id: s2.customer ? String(s2.customer) : null, name: s2.customerName ?? "" }, subtotal: m(s2.subtotal), discount: m(s2.discount), total: m(s2.total), returned: m(s2.returnedAmount), paidAtSale: m(s2.paidAtSale), wallet: m(s2.creditApplied), credit: m(credit(s2)), net: m(s2.total - s2.returnedAmount - (s2.pendingAmount ?? 0)), due: m(s2.balanceDue), status: s2.status, soldBy: s2.soldByName ?? "" })),
            count,
            page,
            limit
        ),
    };
}

/** Each partner's month: net profit, reserve, distributable, share, allocated, taken, still pending. */
export async function partnerStatements(f = {}) {
    if (!env.modules.includes("partnerships")) return { enabled: false, partners: [], rows: [] };
    const month = (d) => (d ? d.slice(0, 7) : null);
    const q = { status: "final", ...(f.from || f.to ? { period: { ...(f.from ? { $gte: month(f.from) } : {}), ...(f.to ? { $lte: month(f.to) } : {}) } } : {}) };
    const [partners, dists] = await Promise.all([col("partners").find({}, { projection: { name: 1, shareBp: 1, investment: 1, isActive: 1, isOwner: 1 } }).sort({ isOwner: -1, name: 1 }).toArray(), col("profit_distributions").find(q).sort({ period: -1 }).toArray()]);
    const rows = [];
    for (const d of dists) for (const a of d.allocations ?? []) if (!f.partnerId || String(a.partner) === f.partnerId) rows.push({ distribution: { id: String(d._id), number: d.number }, period: d.period, partner: { id: String(a.partner), name: a.partnerName }, netProfit: m(d.figures?.netProfit), reserve: m(d.reserve?.amount), distributable: m(d.distributable), share: (a.shareBp ?? 0) / 100, allocated: m(a.amount), paid: m(a.paid), remaining: m(a.amount - a.paid) });
    const per = new Map();
    for (const r of rows) {
        const p = per.get(r.partner.id) ?? { allocated: 0, paid: 0, remaining: 0 };
        p.allocated += r.allocated;
        p.paid += r.paid;
        p.remaining += r.remaining;
        per.set(r.partner.id, p);
    }
    const r2 = (v) => Math.round(v * 100) / 100;
    return {
        enabled: true,
        partners: partners.map((p) => ({ id: String(p._id), name: p.name, share: (p.shareBp ?? 0) / 100, investment: m(p.investment), isActive: p.isActive !== false, isOwner: Boolean(p.isOwner), allocated: r2(per.get(String(p._id))?.allocated ?? 0), paid: r2(per.get(String(p._id))?.paid ?? 0), remaining: r2(per.get(String(p._id))?.remaining ?? 0) })),
        rows,
    };
}

/* ─── Other transactions ──────────────────────────────────────────────────────────────────────── */

const actor = (req) => ({ by: req.user._id, byName: displayName(req.user) });
const event = (req, t, kind, details, session) => FinanceEvent.create([{ transaction: t._id, number: t.number, kind, details, ...actor(req) }], { session });

export const toTransaction = (t) => ({
    id: String(t._id),
    number: t.number,
    category: t.category,
    direction: t.direction,
    class: FINANCE_CATEGORY[t.category]?.class ?? null,
    amount: m(t.amount),
    account: t.account,
    toAccount: t.toAccount ?? null,
    occurredAt: t.occurredAt,
    party: { kind: t.party?.kind ?? null, id: t.party?.id ? String(t.party.id) : null, name: t.party?.name ?? "", phone: t.party?.phone ?? "" },
    relatedDocument: t.relatedDocument ?? "",
    reference: t.reference ?? "",
    description: t.description ?? "",
    reason: t.reason ?? "",
    capitalLinked: Boolean(t.capitalEntry),
    attachments: (t.attachments ?? []).map((a) => ({ id: String(a.file), name: a.name ?? "", at: a.at, by: a.byName ?? "" })),
    status: t.status,
    createdBy: t.createdByName,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    voided: t.status === "voided",
    voidedAt: t.voidedAt ?? null,
    voidedBy: t.voidedByName ?? null,
    voidReason: t.voidReason ?? null,
});
const toEvent = (e) => ({ id: String(e._id), kind: e.kind, details: e.details ?? {}, by: e.byName, at: e.createdAt });

/** The partner a capital entry belongs to: the owner for owner categories, the chosen partner otherwise. */
async function partnerFor(cat, partyId) {
    if (!env.modules.includes("partnerships")) return null;
    if (cat.party === "owner") {
        const { ensureOwner } = await import("../partnerships/services.js");
        await ensureOwner(); // the owner partner exists from the first use of either module
        return col("partners").findOne({ isOwner: true });
    }
    if (cat.party === "partner") {
        if (!partyId || !mongoose.isValidObjectId(partyId)) throw badRequest("Choose the partner", { fields: { "party.id": "Required" } });
        const p = await col("partners").findOne({ _id: oid(partyId) });
        if (!p) throw badRequest("Choose the partner", { fields: { "party.id": "Unknown partner" } });
        return p;
    }
    return null;
}

async function resolveParty(cat, input) {
    const name = (input.party?.name ?? "").trim();
    const id = input.party?.id || null;
    switch (cat.party) {
        case "owner":
        case "partner": {
            const p = await partnerFor(cat, id);
            if (p) return { kind: "partner", id: p._id, name: p.name, phone: p.phone ?? "" };
            if (cat.party === "owner") return { kind: "owner", id: null, name: name || "Owner", phone: "" };
            if (!name) throw badRequest("Enter the partner's name", { fields: { "party.name": "Required" } });
            return { kind: "partner", id: null, name, phone: input.party?.phone ?? "" };
        }
        case "customer":
        case "supplier": {
            if (id) {
                if (!mongoose.isValidObjectId(id)) throw badRequest(`Choose the ${cat.party}`, { fields: { "party.id": "Unknown" } });
                const doc = await col(cat.party === "customer" ? "customers" : "suppliers").findOne({ _id: oid(id) });
                if (!doc) throw badRequest(`Choose the ${cat.party}`, { fields: { "party.id": "Unknown" } });
                return { kind: cat.party, id: doc._id, name: doc.name, phone: doc.phone ?? "" };
            }
            if (!name) throw badRequest(cat.party === "customer" ? "Choose the customer or enter their name" : "Choose the supplier or enter their name", { fields: { "party.name": "Required" } });
            return { kind: cat.party, id: null, name, phone: input.party?.phone ?? "" };
        }
        case "lender":
            if (!name) throw badRequest("Enter who lent the money", { fields: { "party.name": "Required" } });
            return { kind: "lender", id: null, name, phone: input.party?.phone ?? "" };
        case "any":
            return { kind: name ? "other" : null, id: null, name, phone: input.party?.phone ?? "" };
        default:
            return { kind: null, id: null, name: "", phone: "" };
    }
}

async function adjustPartnerCapital(req, partnerId, direction, amount, reason, date) {
    const { adjustCapital } = await import("../partnerships/services.js");
    return adjustCapital(req, String(partnerId), { direction, amount: m(amount), reason, date });
}

/**
 * Record an other transaction. Rules: amount > 0; a current account (and a different receiving account
 * for a transfer); a date that isn't in the future; who it concerns when the category needs it; one
 * opening balance per account; the same reference on the same account and amount only once.
 * Owner / partner capital and withdrawals also change that partner's money in Partners (unless turned off).
 */
export async function createTransaction(req, input) {
    const cat = FINANCE_CATEGORY[input.category];
    if (!cat) throw badRequest("Choose the kind of transaction", { fields: { category: "Required" } });
    const amount = priceInput(input.amount, "amount", { emptyIsZero: false });
    if (amount <= 0) throw badRequest("Enter the amount", { fields: { amount: "Must be more than 0" } });
    if (!PAYMENT_METHODS.includes(input.account)) throw badRequest("Choose the account", { fields: { account: "Required" } });
    let toAccount = null;
    if (cat.direction === "transfer") {
        if (!PAYMENT_METHODS.includes(input.toAccount)) throw badRequest("Choose the account the money goes to", { fields: { toAccount: "Required" } });
        if (input.toAccount === input.account) throw badRequest("Choose two different accounts", { fields: { toAccount: "Must be different" } });
        toAccount = input.toAccount;
    }
    const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
    if (isNaN(occurredAt)) throw badRequest("Use a valid date and time", { fields: { occurredAt: "Invalid" } });
    if (occurredAt.getTime() > Date.now() + 5 * 60_000) throw badRequest("The date can't be in the future", { fields: { occurredAt: "In the future" } });
    const description = (input.description ?? "").trim();
    if (description.length < 3) throw badRequest("Describe what this money was for", { fields: { description: "Required" } });
    const party = await resolveParty(cat, input);
    const reference = (input.reference ?? "").trim();

    if (input.idempotencyKey) {
        const again = await FinanceTransaction.findOne({ createdBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
        if (again) return again;
    }
    if (cat.id === "opening_balance" && (await FinanceTransaction.exists({ category: "opening_balance", account: input.account, status: "posted" }))) {
        throw new AppError(409, "OPENING_EXISTS", "This account already has an opening balance. Void it first (with a reason), then enter the right one.", { fields: { account: "Already has an opening balance" } });
    }
    if (reference && (await FinanceTransaction.exists({ reference, account: input.account, amount, status: "posted" }))) {
        throw new AppError(409, "DUPLICATE_TRANSACTION", `A transaction with reference ${reference} for this amount is already recorded on this account.`, { fields: { reference: "Already recorded" } });
    }

    // Capital: check the partner's money first, so a refused change records nothing.
    const linkCapital = cat.class === "equity" && party.kind === "partner" && party.id && input.updateCapital !== false;
    if (linkCapital) {
        const p = await col("partners").findOne({ _id: party.id });
        if (!p?.isActive) throw badRequest("Activate the partner before changing their money.");
        if (cat.direction === "out" && amount > p.investment) throw badRequest(`${p.name} only has ${m(p.investment)} in the business.`, { fields: { amount: `At most ${m(p.investment)}` } });
    }

    await ensureCounter("finance_transactions");
    const doc = await inTransaction(async (session) => {
        const seq = await nextSequence("finance_transactions", session);
        const [t] = await FinanceTransaction.create(
            [
                {
                    number: `FT-${String(seq).padStart(6, "0")}`,
                    category: cat.id,
                    direction: cat.direction,
                    amount,
                    account: input.account,
                    toAccount,
                    occurredAt,
                    party,
                    relatedDocument: (input.relatedDocument ?? "").trim(),
                    reference,
                    description,
                    reason: (input.reason ?? "").trim(),
                    createdBy: req.user._id,
                    createdByName: displayName(req.user),
                    idempotencyKey: input.idempotencyKey ?? null,
                },
            ],
            { session }
        );
        await event(req, t, "recorded", { category: cat.id, amount: m(amount), account: input.account, toAccount, party: party.name }, session);
        return t.toObject();
    });

    if (linkCapital) {
        try {
            const r = await adjustPartnerCapital(req, party.id, cat.direction === "in" ? "increase" : "decrease", amount, `${doc.number}: ${description}`, occurredAt.toISOString().slice(0, 10));
            await FinanceTransaction.updateOne({ _id: doc._id }, { $set: { capitalEntry: r.entry._id } });
            doc.capitalEntry = r.entry._id;
        } catch (err) {
            // Nothing half-done: the transaction is voided with the reason Partners gave.
            await voidTransaction(req, doc._id, `Partners refused the change: ${err.message}`, { skipCapital: true }).catch(() => {});
            throw err;
        }
    }
    await audit(req, "finance.transaction.create", { meta: { transaction: String(doc._id), number: doc.number, category: cat.id, amount: m(amount), account: input.account, toAccount } });
    return doc;
}

/** Void with a reason: the transaction stays, an opposite line is added now; a capital change is undone too. */
export async function voidTransaction(req, id, reason, { skipCapital = false } = {}) {
    const t = await FinanceTransaction.findById(id).lean();
    if (!t) throw notFound("Transaction not found");
    if (t.status === "voided") throw conflict("This transaction is already voided.");
    if (!reason || reason.trim().length < 3) throw badRequest("Explain why", { fields: { reason: "Required" } });
    // Claim the void first (atomic), so two voids at once can't both undo the partner's capital.
    const after = await FinanceTransaction.findOneAndUpdate({ _id: t._id, status: "posted" }, { $set: { status: "voided", voidedAt: new Date(), voidedBy: req.user._id, voidedByName: displayName(req.user), voidReason: reason.trim() } }, { returnDocument: "after" }).lean();
    if (!after) throw conflict("This transaction is already voided.");
    const undoCapital = Boolean(t.capitalEntry && !skipCapital);
    if (undoCapital) {
        const cat = FINANCE_CATEGORY[t.category];
        try {
            await adjustPartnerCapital(req, t.party.id, cat.direction === "in" ? "decrease" : "increase", t.amount, `Void ${t.number}: ${reason.trim()}`);
        } catch (err) {
            // Partners refused (e.g. the money was already withdrawn): the transaction stays posted.
            await FinanceTransaction.updateOne({ _id: t._id, status: "voided" }, { $set: { status: "posted", voidedAt: null, voidedBy: null, voidedByName: null, voidReason: null } });
            throw err;
        }
    }
    await event(req, t, "voided", { reason: reason.trim(), capitalUndone: undoCapital });
    await audit(req, "finance.transaction.void", { meta: { transaction: String(t._id), number: t.number, reason: reason.trim() } });
    return after;
}

export async function getTransaction(id) {
    if (!mongoose.isValidObjectId(id)) throw notFound("Transaction not found");
    const t = await FinanceTransaction.findById(id).lean();
    if (!t) throw notFound("Transaction not found");
    return t;
}

/** Other transactions, newest first. */
export async function listTransactions(f = {}, { page = 1, limit = 50 } = {}) {
    const range = bounds(f);
    const q = {
        ...(range.start || range.end ? { occurredAt: { ...(range.start ? { $gte: range.start } : {}), ...(range.end ? { $lte: range.end } : {}) } } : {}),
        ...(f.category ? { category: f.category } : {}),
        ...(f.direction ? { direction: f.direction } : {}),
        ...(f.account ? { $or: [{ account: f.account }, { toAccount: f.account }] } : {}),
        ...(f.status ? { status: f.status } : {}),
    };
    if (f.search) {
        const rx = { $regex: f.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
        q.$and = [{ $or: [{ number: rx }, { reference: rx }, { "party.name": rx }, { description: rx }, { relatedDocument: rx }] }];
    }
    const [rows, count] = await Promise.all([FinanceTransaction.find(q).sort({ occurredAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), FinanceTransaction.countDocuments(q)]);
    return paged(rows.map(toTransaction), count, page, limit);
}

/** The opening balance of every current account (null = not entered yet). */
export async function openingBalances() {
    const rows = await FinanceTransaction.find({ category: "opening_balance", status: "posted" }).lean();
    const by = new Map(rows.map((r) => [r.account, r]));
    return PAYMENT_METHODS.map((a) => ({ account: a, transaction: by.has(a) ? toTransaction(by.get(a)) : null }));
}

/* Supporting documents: photos of receipts / bank slips, read only through Finance. */
export async function addAttachment(req, id, file) {
    const t = await getTransaction(id);
    if ((t.attachments ?? []).length >= 5) throw badRequest("At most 5 documents per transaction");
    if (!file) throw badRequest("Choose a photo of the document", { fields: { file: "Required" } });
    const saved = await saveImage(file.buffer, { owner: req.user._id, purpose: "finance", width: 2000, height: 2000, fit: "inside" });
    const name = (file.originalname ?? "").slice(0, 120);
    try {
        await FinanceTransaction.updateOne({ _id: t._id }, { $push: { attachments: { file: saved._id, name, at: new Date(), byName: displayName(req.user) } } });
        await FinanceEvent.create([{ transaction: t._id, number: t.number, kind: "attachment", details: { name }, ...actor(req) }]);
    } catch (err) {
        await deleteFile(saved._id).catch(() => {});
        throw err;
    }
    await audit(req, "finance.transaction.attachment", { meta: { transaction: String(t._id), number: t.number } });
    return getTransaction(id);
}

export async function attachmentStream(id, fileId) {
    const t = await getTransaction(id);
    if (!(t.attachments ?? []).some((a) => String(a.file) === String(fileId))) throw notFound("Document not found");
    const file = await File.findById(fileId).lean();
    if (!file) throw notFound("Document not found");
    return { file, stream: storage.stream(file.key) };
}

/* ─── Statements of other transactions ────────────────────────────────────────────────────────── */

/**
 * kind → which lines, and which way a line moves the balance being followed:
 *   capital / loans / customer advances: +money in, −money out (what is owed back or put in)
 *   supplier advances: +money out, −money in (what the supplier owes the business)
 */
const STATEMENTS = {
    other_in: { test: (l) => l.source === "finance" && l.group === "in", sign: 1 },
    other_out: { test: (l) => l.source === "finance" && l.group === "out", sign: -1 },
    transfers: { test: (l) => l.source === "finance" && l.group === "transfer" && l.key.includes(":from"), sign: -1, noBalance: true },
    owner_capital: { test: (l) => ["owner_capital", "owner_withdrawal"].includes(l.type), sign: 1, byParty: true },
    partner_capital: { test: (l) => ["partner_capital", "partner_withdrawal"].includes(l.type), sign: 1, byParty: true },
    loans: { test: (l) => ["loan_received", "loan_repayment", "partner_loan", "partner_loan_repayment"].includes(l.type), sign: 1, byParty: true },
    customer_advances: { test: (l) => ["customer_advance", "customer_refund", "customer_deposit", "wallet_refund"].includes(l.type), sign: 1, byParty: true },
    supplier_advances: { test: (l) => ["supplier_advance", "supplier_refund"].includes(l.type), sign: -1, byParty: true },
};
export const STATEMENT_KINDS = Object.keys(STATEMENTS);

export async function otherStatement(kind, f = {}, { page = 1, limit = 100 } = {}) {
    const def = STATEMENTS[kind];
    if (!def) throw notFound("Statement not found");
    const range = bounds(f);
    const all = (await allMovements()).filter((l) => def.test(l) && (!f.account || l.account === f.account || l.counterAccount === f.account));
    const partyKey = (l) => (l.party?.id ? `id:${l.party.id}` : `name:${(l.party?.name ?? "").trim().toLowerCase()}`);
    let opening = 0;
    let running = 0;
    const rows = [];
    let totalMinor = 0;
    const parties = new Map();
    for (const l of all) {
        const v = def.sign * l.effect * l.amount;
        const k = partyKey(l);
        const p = parties.get(k) ?? { name: l.party?.name || "—", kind: l.party?.kind ?? null, id: l.party?.id ?? null, opening: 0, moneyIn: 0, moneyOut: 0, balance: 0 };
        if (range.start && l.at < range.start) {
            opening += v;
            p.opening += v;
            p.balance += v;
            parties.set(k, p);
            running = opening;
            continue;
        }
        if (range.end && l.at > range.end) continue;
        running += v;
        p.balance += v;
        if (l.effect > 0) p.moneyIn += l.amount;
        else p.moneyOut += l.amount;
        parties.set(k, p);
        if (matches(l, f)) {
            rows.push(toLine(l, { value: m(v), balance: def.noBalance ? null : m(running) }));
            totalMinor += def.noBalance ? l.amount : v;
        }
    }
    const newest = [...rows].reverse();
    return {
        kind,
        openingBalance: def.noBalance ? null : m(opening),
        closingBalance: def.noBalance ? null : m(running),
        amountTotal: m(totalMinor),
        parties: def.byParty ? [...parties.values()].map((p) => ({ ...p, opening: m(p.opening), moneyIn: m(p.moneyIn), moneyOut: m(p.moneyOut), balance: m(p.balance) })).sort((a, b) => b.balance - a.balance) : [],
        ...paged(newest.slice((page - 1) * limit, page * limit), rows.length, page, limit),
    };
}

/** People to choose from on the form (customers, suppliers, partners). */
export async function partyOptions(kind, search = "") {
    const rx = search ? { name: { $regex: search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } } : {};
    if (kind === "partner") {
        if (!env.modules.includes("partnerships")) return [];
        return (await col("partners").find({ isActive: true, ...rx }).sort({ isOwner: -1, name: 1 }).limit(100).toArray()).map((p) => ({ id: String(p._id), name: p.name, phone: p.phone ?? "", hint: p.isOwner ? "Owner" : "" }));
    }
    if (kind === "supplier" && !env.modules.includes("purchases")) return [];
    const name = kind === "customer" ? "customers" : "suppliers";
    return (await col(name).find({ isArchived: { $ne: true }, systemKey: null, ...rx }).sort({ name: 1 }).limit(50).toArray()).map((p) => ({ id: String(p._id), name: p.name, phone: p.phone ?? "" }));
}

export const sumLines = sum;
