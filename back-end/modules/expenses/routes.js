import mongoose from "mongoose";
import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../../middleware/auth.js";
import { fields, validate } from "../../middleware/validate.js";
import { notFound } from "../../utils/AppError.js";
import { allow } from "../products/services/authz.js";
import { escapeRegex, ok } from "../products/services/common.js";
import { priceFromMinor } from "../products/lib/money.js";
import { CashSession, EXPENSE_METHODS, Expense } from "./models.js";
import {
    addCashEntry,
    closeCashSession,
    createExpense,
    dailyReport,
    expensesSummary,
    listCategories,
    openCashSession,
    openSession,
    saveCategory,
    sessionView,
    toCategory,
    toExpense,
    toSessionRow,
    voidExpense,
} from "./services.js";

/** /api/expenses and /api/cash — sign-in required, permissions re-checked server-side. */

const pageQuery = { page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(5).max(200).default(25) };
const idParam = z.object({ id: fields.objectId });
const optionalId = fields.objectId.optional().or(z.literal("").transform(() => undefined));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().or(z.literal("").transform(() => undefined));
const amount = z.union([z.number().nonnegative().finite(), z.string().trim().regex(/^\d+(\.\d+)?$/, "Enter a valid amount")]);
const text = (max) => z.string().trim().max(max);
const reason = z.string().trim().min(3, "Explain why").max(300);
const range = (from, to) => (from || to ? { ...(from ? { $gte: new Date(`${from}T00:00:00`) } : {}), ...(to ? { $lte: new Date(`${to}T23:59:59.999`) } : {}) } : null);
export const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* ─── Expenses ─────────────────────────────────────────────────────────────────────────── */

export const expensesRouter = Router();
expensesRouter.use(requireAuth);

expensesRouter.get("/categories", allow("expenses:view"), validate({ query: z.object({ includeArchived: z.enum(["true", "false"]).default("false") }) }), async (req, res) => {
    ok(res, { items: (await listCategories({ includeArchived: req.valid.query.includeArchived === "true" })).map(toCategory) });
});
expensesRouter.post("/categories", allow("expenses:categories"), validate({ body: z.object({ name: z.string().trim().min(2, "Enter a name").max(60) }) }), async (req, res) => {
    ok(res, { category: toCategory(await saveCategory(req, req.valid.body)) }, 201);
});
expensesRouter.patch(
    "/categories/:id",
    allow("expenses:categories"),
    validate({ params: idParam, body: z.object({ name: z.string().trim().min(2).max(60).optional(), isArchived: z.boolean().optional() }) }),
    async (req, res) => {
        ok(res, { category: toCategory(await saveCategory(req, { id: req.valid.params.id, ...req.valid.body })) });
    }
);

expensesRouter.get(
    "/",
    allow("expenses:view"),
    validate({
        query: z.object({
            ...pageQuery,
            from: day,
            to: day,
            categoryId: optionalId,
            method: z.enum([...EXPENSE_METHODS, ""]).default(""),
            includeVoided: z.enum(["true", "false"]).default("true"),
            search: text(60).default(""),
        }),
    }),
    async (req, res) => {
        const { page, limit, from, to, categoryId, method, includeVoided, search } = req.valid.query;
        const q = {};
        const r = range(from, to);
        if (r) q.spentAt = r;
        if (categoryId) q.category = categoryId;
        if (method) q.method = method;
        if (includeVoided !== "true") q.voidedAt = null;
        if (search) {
            const rx = { $regex: escapeRegex(search), $options: "i" };
            q.$or = [{ expenseNumber: rx }, { description: rx }, { payee: rx }, { categoryName: rx }];
        }
        const match = { ...q, voidedAt: null, ...(categoryId ? { category: new mongoose.Types.ObjectId(categoryId) } : {}) };
        const [items, total, [sum]] = await Promise.all([
            Expense.find(q).sort({ spentAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            Expense.countDocuments(q),
            Expense.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: "$amount" } } }]),
        ]);
        ok(res, { items: items.map(toExpense), total, page, pages: Math.max(1, Math.ceil(total / limit)), totals: { amount: priceFromMinor(sum?.total ?? 0) } });
    }
);

expensesRouter.get("/summary", allow("expenses:view"), validate({ query: z.object({ from: day, to: day }) }), async (req, res) => {
    const r = range(req.valid.query.from, req.valid.query.to);
    ok(res, await expensesSummary(r?.$gte, r?.$lte));
});

expensesRouter.post(
    "/",
    allow("expenses:create"),
    validate({
        body: z.object({
            categoryId: fields.objectId,
            amount,
            method: z.enum(EXPENSE_METHODS).default("cash"),
            spentAt: day,
            description: text(300).default(""),
            payee: text(120).default(""),
            reference: text(80).default(""),
            idempotencyKey: z.string().trim().regex(/^[\w-]{8,80}$/).optional(),
        }),
    }),
    async (req, res) => {
        const b = req.valid.body;
        const body = { ...b, spentAt: b.spentAt && b.spentAt !== today() ? `${b.spentAt}T12:00:00` : undefined };
        const { expense, replayed } = await createExpense(req, body);
        ok(res, { expense: toExpense(expense), replayed }, replayed ? 200 : 201);
    }
);

expensesRouter.get("/:id", allow("expenses:view"), validate({ params: idParam }), async (req, res) => {
    const e = await Expense.findById(req.valid.params.id).lean();
    if (!e) throw notFound("Expense not found");
    ok(res, { expense: toExpense(e) });
});

expensesRouter.post("/:id/void", allow("expenses:void"), validate({ params: idParam, body: z.object({ reason }) }), async (req, res) => {
    ok(res, { expense: toExpense(await voidExpense(req, req.valid.params.id, req.valid.body.reason)) });
});

/* ─── Cash register ────────────────────────────────────────────────────────────────────── */

export const cashRouter = Router();
cashRouter.use(requireAuth);

/** The drawer right now: open session with live expected cash, or null. */
cashRouter.get("/current", allow("cash:register"), async (req, res) => {
    const s = await openSession();
    ok(res, { session: s ? await sessionView(s) : null });
});

cashRouter.post("/open", allow("cash:register"), validate({ body: z.object({ openingFloat: amount, notes: text(300).default("") }) }), async (req, res) => {
    const s = await openCashSession(req, req.valid.body);
    ok(res, { session: await sessionView(s) }, 201);
});

cashRouter.post(
    "/entries",
    allow("cash:register"),
    validate({ body: z.object({ direction: z.enum(["in", "out"]), amount, reason: z.string().trim().min(3, "Explain why").max(200) }) }),
    async (req, res) => {
        await addCashEntry(req, req.valid.body);
        ok(res, { session: await sessionView(await openSession()) }, 201);
    }
);

cashRouter.post("/close", allow("cash:register"), validate({ body: z.object({ countedCash: amount, notes: text(300).default("") }) }), async (req, res) => {
    const s = await closeCashSession(req, req.valid.body);
    ok(res, { session: await sessionView(s) });
});

cashRouter.get("/sessions", allow("cash:view"), validate({ query: z.object({ ...pageQuery, from: day, to: day }) }), async (req, res) => {
    const { page, limit, from, to } = req.valid.query;
    const r = range(from, to);
    const q = r ? { openedAt: r } : {};
    const [items, total] = await Promise.all([CashSession.find(q).sort({ openedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), CashSession.countDocuments(q)]);
    ok(res, { items: items.map(toSessionRow), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

cashRouter.get("/sessions/:id", allow("cash:view"), validate({ params: idParam }), async (req, res) => {
    const s = await CashSession.findById(req.valid.params.id).lean();
    if (!s) throw notFound("Cash session not found");
    ok(res, { session: await sessionView(s) });
});

cashRouter.get("/daily", allow("cash:view"), validate({ query: z.object({ day }) }), async (req, res) => ok(res, await dailyReport(req.valid.query.day ?? today())));
