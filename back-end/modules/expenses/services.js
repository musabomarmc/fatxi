import mongoose from "mongoose";
import { audit } from "../../services/audit.service.js";
import { badRequest, conflict, notFound } from "../../utils/AppError.js";
import { priceFromMinor, priceInput } from "../products/lib/money.js";
import { cleanName, normalizeName } from "../products/lib/names.js";
import { displayName, ensureCounter, inTransaction, nextSequence } from "../products/services/common.js";
import { DEFAULT_CATEGORIES, Expense, ExpenseCategory } from "./models.js";

const m = (v) => priceFromMinor(v ?? 0);
const id = (v) => (v ? String(v._id ?? v) : null);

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
    const amount = priceInput(input.amount, "amount");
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

/* ─── Totals ───────────────────────────────────────────────────────────────────────────── */

const col = (name) => mongoose.connection.collection(name);
async function sum(name, match, field = "$amount") {
    const [r] = await col(name).aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: field }, count: { $sum: 1 } } }]).toArray();
    return { total: r?.total ?? 0, count: r?.count ?? 0 };
}

/* ─── Daily report ─────────────────────────────────────────────────────────────────────── */

const dayBounds = (day) => {
    const from = new Date(`${day}T00:00:00`);
    return { from, to: new Date(from.getTime() + 86_400_000 - 1) };
};

export async function dailyReport(day) {
    const { from, to } = dayBounds(day);
    const at = { $gte: from, $lte: to };
    const [sales, returns, byMethod, expByCategory, expByMethod, purchases, supplierPaid] = await Promise.all([
        sum("sales", { createdAt: at, completedAt: { $ne: null } }, { $subtract: ["$total", { $ifNull: ["$pendingAmount", 0] }] }),
        sum("sale_returns", { createdAt: at, kind: { $ne: "edit" } }), // edits already lowered the invoice total
        col("payments").aggregate([{ $match: { createdAt: at, reversedAt: null } }, { $group: { _id: "$method", total: { $sum: "$amount" } } }]).toArray(),
        col("expenses").aggregate([{ $match: { createdAt: at, voidedAt: null } }, { $group: { _id: "$categoryName", total: { $sum: "$amount" }, count: { $sum: 1 } } }, { $sort: { total: -1 } }]).toArray(),
        col("expenses").aggregate([{ $match: { createdAt: at, voidedAt: null } }, { $group: { _id: "$method", total: { $sum: "$amount" } } }]).toArray(),
        sum("purchases", { createdAt: at }, "$total"),
        sum("supplier_payments", { createdAt: at, reversedAt: null }),
    ]);
    const expensesTotal = expByCategory.reduce((s, x) => s + x.total, 0);
    return {
        day,
        sales: { total: m(sales.total), count: sales.count, returns: m(returns.total), net: m(sales.total - returns.total) },
        moneyReceived: Object.fromEntries(byMethod.map((x) => [x._id, m(x.total)])),
        receivedTotal: m(byMethod.reduce((s, x) => s + x.total, 0)),
        expenses: { total: m(expensesTotal), byCategory: expByCategory.map((x) => ({ category: x._id, total: m(x.total), count: x.count })), byMethod: Object.fromEntries(expByMethod.map((x) => [x._id, m(x.total)])) },
        purchases: { total: m(purchases.total), count: purchases.count, paidToSuppliers: m(supplierPaid.total) },
    };
}

/** Expenses totals for a period, by category (used by the expenses page and profit reports). */
export async function expensesSummary(from, to) {
    const match = { voidedAt: null, ...(from || to ? { spentAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {}) };
    const rows = await Expense.aggregate([{ $match: match }, { $group: { _id: "$categoryName", total: { $sum: "$amount" }, count: { $sum: 1 } } }, { $sort: { total: -1 } }]);
    const total = rows.reduce((s, r) => s + r.total, 0);
    return { total: m(total), count: rows.reduce((s, r) => s + r.count, 0), byCategory: rows.map((r) => ({ category: r._id, total: m(r.total), count: r.count })) };
}
