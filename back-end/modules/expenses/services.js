import mongoose from "mongoose";
import { audit } from "../../services/audit.service.js";
import { AppError, badRequest, conflict, notFound } from "../../utils/AppError.js";
import { priceFromMinor, priceToMinor } from "../products/lib/money.js";
import { cleanName, normalizeName } from "../products/lib/names.js";
import { displayName, ensureCounter, inTransaction, nextSequence } from "../products/services/common.js";
import { CashEntry, CashSession, DEFAULT_CATEGORIES, Expense, ExpenseCategory } from "./models.js";

const m = (v) => priceFromMinor(v ?? 0);
const id = (v) => (v ? String(v._id ?? v) : null);
export const toMinor = (v, field) => {
    try {
        return priceToMinor(v ?? 0);
    } catch (err) {
        throw badRequest(err.message, { fields: { [field]: err.message } });
    }
};

/* ─── Categories ───────────────────────────────────────────────────────────────────────── */

/** The default categories are created the first time anyone looks at them. */
export async function listCategories({ includeArchived = false } = {}) {
    if (!(await ExpenseCategory.estimatedDocumentCount())) {
        await ExpenseCategory.bulkWrite(
            DEFAULT_CATEGORIES.map((name) => ({ updateOne: { filter: { normalizedName: normalizeName(name) }, update: { $setOnInsert: { name, normalizedName: normalizeName(name) } }, upsert: true } })),
            { ordered: false }
        ).catch((err) => {
            if (err?.code !== 11000) throw err;
        });
    }
    return ExpenseCategory.find(includeArchived ? {} : { isArchived: false }).sort({ name: 1 }).lean();
}

export async function saveCategory(req, { id: categoryId, name, isArchived }) {
    const clean = name !== undefined ? cleanName(name) : undefined;
    try {
        if (categoryId) {
            const c = await ExpenseCategory.findById(categoryId);
            if (!c) throw notFound("Category not found");
            if (clean !== undefined) Object.assign(c, { name: clean, normalizedName: normalizeName(clean) });
            if (isArchived !== undefined) c.isArchived = isArchived;
            await c.save();
            await audit(req, "expenses.category.update", { meta: { category: c.name, archived: c.isArchived } });
            return c.toObject();
        }
        const c = await ExpenseCategory.create({ name: clean, normalizedName: normalizeName(clean) });
        await audit(req, "expenses.category.create", { meta: { category: c.name } });
        return c.toObject();
    } catch (err) {
        if (err?.code === 11000) throw conflict("A category with this name already exists.");
        throw err;
    }
}

/* ─── Expenses ─────────────────────────────────────────────────────────────────────────── */

export async function createExpense(req, input) {
    if (input.idempotencyKey) {
        const prior = await Expense.findOne({ createdBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
        if (prior) return { expense: prior, replayed: true };
    }
    const amount = toMinor(input.amount, "amount");
    if (amount <= 0) throw badRequest("Enter the amount", { fields: { amount: "Must be more than 0" } });
    const category = await ExpenseCategory.findById(input.categoryId).lean();
    if (!category || category.isArchived) throw badRequest("Choose a category", { fields: { categoryId: "Choose a category" } });
    await ensureCounter("expense");
    try {
        const expense = await inTransaction(async (session) => {
            const expenseNumber = `EXP-${String(await nextSequence("expense", session)).padStart(6, "0")}`;
            const [e] = await Expense.create(
                [
                    {
                        expenseNumber,
                        category: category._id,
                        categoryName: category.name,
                        amount,
                        method: input.method,
                        spentAt: input.spentAt ? new Date(input.spentAt) : new Date(),
                        description: input.description ?? "",
                        payee: input.payee ?? "",
                        reference: input.reference ?? "",
                        createdBy: req.user._id,
                        createdByName: displayName(req.user),
                        idempotencyKey: input.idempotencyKey ?? null,
                    },
                ],
                { session }
            );
            return e.toObject();
        });
        await audit(req, "expenses.create", { meta: { expense: expense.expenseNumber, category: category.name, amount: m(amount) } });
        return { expense, replayed: false };
    } catch (err) {
        if (err?.code === 11000 && input.idempotencyKey) {
            const prior = await Expense.findOne({ createdBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
            if (prior) return { expense: prior, replayed: true };
        }
        throw err;
    }
}

export async function voidExpense(req, expenseId, reason) {
    const now = new Date();
    const e = await Expense.findOneAndUpdate({ _id: expenseId, voidedAt: null }, { $set: { voidedAt: now, voidedBy: req.user._id, voidedByName: displayName(req.user), voidReason: reason } }, { returnDocument: "after" }).lean();
    if (!e) {
        if (!(await Expense.exists({ _id: expenseId }))) throw notFound("Expense not found");
        throw conflict("This expense was already voided.");
    }
    await audit(req, "expenses.void", { meta: { expense: e.expenseNumber, reason } });
    return e;
}

export const toCategory = (c) => ({ id: id(c._id), name: c.name, isArchived: Boolean(c.isArchived) });
export const toExpense = (e) => ({
    id: id(e._id),
    expenseNumber: e.expenseNumber,
    category: { id: id(e.category), name: e.categoryName },
    amount: m(e.amount),
    method: e.method,
    spentAt: e.spentAt,
    description: e.description ?? "",
    payee: e.payee ?? "",
    reference: e.reference ?? "",
    createdBy: { id: id(e.createdBy), name: e.createdByName },
    createdAt: e.createdAt,
    voided: Boolean(e.voidedAt),
    voidedAt: e.voidedAt ?? null,
    voidedBy: e.voidedBy ? { id: id(e.voidedBy), name: e.voidedByName } : null,
    voidReason: e.voidReason ?? null,
});

/* ─── Cash flow ────────────────────────────────────────────────────────────────────────── */

const col = (name) => mongoose.connection.collection(name);
async function sum(name, match, field = "$amount") {
    const [r] = await col(name).aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: field }, count: { $sum: 1 } } }]).toArray();
    return { total: r?.total ?? 0, count: r?.count ?? 0 };
}

/**
 * Every cash movement between `from` and `to` (by when it was recorded). Works with whichever
 * modules are enabled — a missing collection simply counts as zero.
 * @returns minor units: { salesCash, debtCollected, paymentReversals, refunds, supplierPayments,
 *   supplierReversals, expenses, expenseVoids, cashIn, cashOut, net }
 */
export async function cashFlow(from, to, { sessionId = null } = {}) {
    const at = { $gte: from, $lte: to };
    const [salesCash, debtCollected, paymentReversals, refunds, supplierPayments, supplierReversals, expenses, expenseVoids, cashIn, cashOut, supplierRefunds, walletDeposits, walletRefunds, safekeepingIn, safekeepingOut] = await Promise.all([
        sum("payments", { method: "cash", source: "sale", createdAt: at }),
        sum("payments", { method: "cash", source: "payment", createdAt: at }),
        sum("payments", { method: "cash", reversedAt: at }),
        sum("sale_returns", { refundMethod: "cash", refundPaymentMethod: "cash", createdAt: at }, "$refundAmount"),
        sum("supplier_payments", { method: "cash", createdAt: at }),
        sum("supplier_payments", { method: "cash", reversedAt: at }),
        sum("expenses", { method: "cash", createdAt: at }),
        sum("expenses", { method: "cash", voidedAt: at }),
        sum("cash_entries", { direction: "in", ...(sessionId ? { session: sessionId } : { createdAt: at }) }),
        sum("cash_entries", { direction: "out", ...(sessionId ? { session: sessionId } : { createdAt: at }) }),
        sum("purchase_returns", { refundMethod: "cash", createdAt: at }, "$refundAmount"),
        sum("payments", { method: "cash", source: "deposit", createdAt: at }),
        sum("customer_wallet", { type: "REFUND", cashOut: { $gt: 0 }, createdAt: at }, "$cashOut"),
        // Safekeeping cash held for owners — in the drawer, but never business money.
        sum("safekeeping_transactions", { method: "cash", cashEffect: { $gt: 0 }, completedAt: at }, "$cashEffect"),
        sum("safekeeping_transactions", { method: "cash", cashEffect: { $lt: 0 }, completedAt: at }, { $multiply: ["$cashEffect", -1] }),
    ]);
    const b = {
        salesCash: salesCash.total,
        debtCollected: debtCollected.total,
        paymentReversals: paymentReversals.total,
        refunds: refunds.total,
        supplierPayments: supplierPayments.total,
        supplierReversals: supplierReversals.total,
        expenses: expenses.total,
        expenseVoids: expenseVoids.total,
        cashIn: cashIn.total,
        cashOut: cashOut.total,
        supplierRefunds: supplierRefunds.total, // cash given back by suppliers for returned goods
        walletDeposits: walletDeposits.total, // customers' advance payments (money in, not a sale)
        walletRefunds: walletRefunds.total, // unused wallet money given back in cash
        safekeepingIn: safekeepingIn.total, // safekeeping money received in cash (held for its owners)
        safekeepingOut: safekeepingOut.total, // safekeeping money paid out in cash (to owners or on their instruction)
    };
    b.net = b.salesCash + b.debtCollected - b.paymentReversals - b.refunds - b.supplierPayments + b.supplierReversals + b.supplierRefunds - b.expenses + b.expenseVoids + b.cashIn - b.cashOut + b.walletDeposits - b.walletRefunds + b.safekeepingIn - b.safekeepingOut;
    return b;
}
export const flowToMoney = (b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, m(v)]));

/* ─── Cash register ────────────────────────────────────────────────────────────────────── */

export const openSession = () => CashSession.findOne({ status: "open" }).lean();

export async function sessionView(s) {
    const flow = s.status === "closed" && s.breakdown ? s.breakdown : await cashFlow(s.openedAt, new Date(), { sessionId: s._id });
    const expected = s.status === "closed" ? s.expectedCash : s.openingFloat + flow.net;
    const entries = await CashEntry.find({ session: s._id }).sort({ createdAt: 1 }).lean();
    return {
        id: id(s._id),
        sessionNumber: s.sessionNumber,
        status: s.status,
        openingFloat: m(s.openingFloat),
        openedAt: s.openedAt,
        openedBy: { id: id(s.openedBy), name: s.openedByName },
        openingNotes: s.openingNotes ?? "",
        closedAt: s.closedAt,
        closedBy: s.closedBy ? { id: id(s.closedBy), name: s.closedByName } : null,
        closingNotes: s.closingNotes ?? "",
        breakdown: flowToMoney(flow),
        expectedCash: m(expected),
        countedCash: s.countedCash === null ? null : m(s.countedCash),
        difference: s.difference === null ? null : m(s.difference),
        entries: entries.map((e) => ({ id: id(e._id), direction: e.direction, amount: m(e.amount), reason: e.reason, actor: { id: id(e.actor), name: e.actorName }, createdAt: e.createdAt })),
    };
}
export const toSessionRow = (s) => ({
    id: id(s._id),
    sessionNumber: s.sessionNumber,
    status: s.status,
    openingFloat: m(s.openingFloat),
    openedAt: s.openedAt,
    openedBy: { id: id(s.openedBy), name: s.openedByName },
    closedAt: s.closedAt,
    closedBy: s.closedBy ? { id: id(s.closedBy), name: s.closedByName } : null,
    expectedCash: s.expectedCash === null ? null : m(s.expectedCash),
    countedCash: s.countedCash === null ? null : m(s.countedCash),
    difference: s.difference === null ? null : m(s.difference),
});

export async function openCashSession(req, { openingFloat, notes }) {
    const float = toMinor(openingFloat, "openingFloat");
    await ensureCounter("cash-session");
    try {
        const s = await inTransaction(async (session) => {
            if (await CashSession.exists({ status: "open" }).session(session)) throw new AppError(409, "SESSION_OPEN", "The cash drawer is already open.");
            const sessionNumber = `CSH-${String(await nextSequence("cash-session", session)).padStart(6, "0")}`;
            const [doc] = await CashSession.create([{ sessionNumber, status: "open", openingFloat: float, openedAt: new Date(), openedBy: req.user._id, openedByName: displayName(req.user), openingNotes: notes ?? "" }], { session });
            return doc.toObject();
        });
        await audit(req, "cash.open", { meta: { session: s.sessionNumber, float: m(float) } });
        return s;
    } catch (err) {
        if (err?.code === 11000) throw new AppError(409, "SESSION_OPEN", "The cash drawer is already open.");
        throw err;
    }
}

export async function addCashEntry(req, { direction, amount, reason }) {
    const s = await openSession();
    if (!s) throw new AppError(409, "NO_SESSION", "Open the cash drawer first.");
    const value = toMinor(amount, "amount");
    if (value <= 0) throw badRequest("Enter the amount", { fields: { amount: "Must be more than 0" } });
    const e = await CashEntry.create({ session: s._id, direction, amount: value, reason, actor: req.user._id, actorName: displayName(req.user) });
    await audit(req, direction === "in" ? "cash.in" : "cash.out", { meta: { session: s.sessionNumber, amount: m(value), reason } });
    return e;
}

export async function closeCashSession(req, { countedCash, notes }) {
    const counted = toMinor(countedCash, "countedCash");
    const s = await openSession();
    if (!s) throw new AppError(409, "NO_SESSION", "The cash drawer is not open.");
    const closedAt = new Date();
    const flow = await cashFlow(s.openedAt, closedAt, { sessionId: s._id });
    const expected = s.openingFloat + flow.net;
    const closed = await CashSession.findOneAndUpdate(
        { _id: s._id, status: "open" },
        { $set: { status: "closed", closedAt, closedBy: req.user._id, closedByName: displayName(req.user), countedCash: counted, expectedCash: expected, difference: counted - expected, breakdown: flow, closingNotes: notes ?? "" } },
        { returnDocument: "after" }
    ).lean();
    if (!closed) throw conflict("This cash session was already closed.");
    await audit(req, "cash.close", { meta: { session: closed.sessionNumber, expected: m(expected), counted: m(counted), difference: m(counted - expected) } });
    return closed;
}

/* ─── Daily report ─────────────────────────────────────────────────────────────────────── */

const dayBounds = (day) => {
    const from = new Date(`${day}T00:00:00`);
    return { from, to: new Date(from.getTime() + 86_400_000 - 1) };
};

export async function dailyReport(day) {
    const { from, to } = dayBounds(day);
    const at = { $gte: from, $lte: to };
    const [flow, sales, returns, byMethod, expByCategory, expByMethod, purchases, supplierPaid, sessions] = await Promise.all([
        cashFlow(from, to),
        sum("sales", { createdAt: at, completedAt: { $ne: null } }, { $subtract: ["$total", { $ifNull: ["$pendingAmount", 0] }] }),
        sum("sale_returns", { createdAt: at, kind: { $ne: "edit" } }), // edits already lowered the invoice total
        col("payments").aggregate([{ $match: { createdAt: at, reversedAt: null } }, { $group: { _id: "$method", total: { $sum: "$amount" } } }]).toArray(),
        col("expenses").aggregate([{ $match: { createdAt: at, voidedAt: null } }, { $group: { _id: "$categoryName", total: { $sum: "$amount" }, count: { $sum: 1 } } }, { $sort: { total: -1 } }]).toArray(),
        col("expenses").aggregate([{ $match: { createdAt: at, voidedAt: null } }, { $group: { _id: "$method", total: { $sum: "$amount" } } }]).toArray(),
        sum("purchases", { createdAt: at }, "$total"),
        sum("supplier_payments", { createdAt: at, reversedAt: null }),
        CashSession.find({ openedAt: { $lte: to }, $or: [{ closedAt: null }, { closedAt: { $gte: from } }] }).sort({ openedAt: 1 }).lean(),
    ]);
    const expensesTotal = expByCategory.reduce((s, x) => s + x.total, 0);
    return {
        day,
        sales: { total: m(sales.total), count: sales.count, returns: m(returns.total), net: m(sales.total - returns.total) },
        moneyReceived: Object.fromEntries(byMethod.map((x) => [x._id, m(x.total)])),
        expenses: { total: m(expensesTotal), byCategory: expByCategory.map((x) => ({ category: x._id, total: m(x.total), count: x.count })), byMethod: Object.fromEntries(expByMethod.map((x) => [x._id, m(x.total)])) },
        purchases: { total: m(purchases.total), count: purchases.count, paidToSuppliers: m(supplierPaid.total) },
        cash: flowToMoney(flow),
        sessions: sessions.map(toSessionRow),
    };
}

/** Expenses totals for a period, by category (used by the expenses page and profit reports). */
export async function expensesSummary(from, to) {
    const match = { voidedAt: null, ...(from || to ? { spentAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {}) };
    const rows = await Expense.aggregate([{ $match: match }, { $group: { _id: "$categoryName", total: { $sum: "$amount" }, count: { $sum: 1 } } }, { $sort: { total: -1 } }]);
    const total = rows.reduce((s, r) => s + r.total, 0);
    return { total: m(total), count: rows.reduce((s, r) => s + r.count, 0), byCategory: rows.map((r) => ({ category: r._id, total: m(r.total), count: r.count })) };
}
