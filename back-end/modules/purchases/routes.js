import { Router } from "express";
import { z } from "zod";
import { can } from "../../config/permissions.js";
import { requireAuth, requireRecentAuth } from "../../middleware/auth.js";
import { fields, validate } from "../../middleware/validate.js";
import { AppError, notFound } from "../../utils/AppError.js";
import { audit } from "../../services/audit.service.js";
import { allow, assertCan } from "../products/services/authz.js";
import { priceFromMinor } from "../products/lib/money.js";
import { escapeRegex, ok } from "../products/services/common.js";
import { Purchase, PurchaseReturn, Supplier, SupplierLedger, SupplierPayment } from "./models.js";
import { guardSystemSupplier, unknownSupplier } from "./system.js";
import { InventoryMovement } from "../products/models/inventory.model.js";
import { createPurchaseReturn, setReceived, toPurchaseReturn } from "./services.js";
import { SUPPLIER_PAYMENT_METHODS } from "./permissions.js";
import {
    createPurchase,
    createSupplier,
    findSimilarSuppliers,
    paySupplier,
    reverseSupplierPayment,
    suppliersSummary,
    toPurchase,
    toSupplier,
    toSupplierLedger,
    toSupplierPayment,
    updateSupplier,
} from "./services.js";

/** /api/suppliers, /api/purchases, /api/supplier-payments — sign-in required, permissions re-checked server-side. */

const pageQuery = { page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(5).max(200).default(25) };
const idParam = z.object({ id: fields.objectId });
const optionalId = fields.objectId.optional().or(z.literal("").transform(() => undefined));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().or(z.literal("").transform(() => undefined));
const amount = z.union([z.number().nonnegative().finite(), z.string().trim().regex(/^\d+(\.\d+)?$/, "Enter a valid amount")]);
const idempotencyKey = z.string().trim().regex(/^[\w-]{8,80}$/).optional();
const text = (max) => z.string().trim().max(max);
const seesMoney = (req) => can(req.user, "suppliers:debts");
const anyOf = (...perms) => async (req, res, next) => {
    try {
        if (!perms.some((p) => can(req.user, p))) await assertCan(req, [perms[0]], { action: `${req.method} ${req.baseUrl}${req.route?.path ?? ""}` });
        next();
    } catch (err) {
        next(err);
    }
};
const range = (from, to) => (from || to ? { ...(from ? { $gte: new Date(`${from}T00:00:00`) } : {}), ...(to ? { $lte: new Date(`${to}T23:59:59.999`) } : {}) } : null);

/* ─── Suppliers ────────────────────────────────────────────────────────────────────────── */

export const suppliersRouter = Router();
suppliersRouter.use(requireAuth);

const supplierBody = {
    name: z.string().trim().min(2, "Enter the supplier's name").max(120),
    phone: z.string().trim().max(30).regex(/^[+()\d\s-]*$/, "Use digits, spaces, + ( ) -").default(""),
    address: text(300).default(""),
    notes: text(1000).default(""),
};

suppliersRouter.get(
    "/",
    allow("suppliers:view"),
    validate({ query: z.object({ ...pageQuery, search: text(100).default(""), status: z.enum(["all", "owed", "advance"]).default("all"), sort: z.enum(["name", "owed", "recent"]).default("recent"), includeArchived: z.enum(["true", "false"]).default("false") }) }),
    async (req, res) => {
        const { page, limit, search, status, sort, includeArchived } = req.valid.query;
        const money = seesMoney(req);
        if ((status !== "all" || sort === "owed") && !money) await assertCan(req, ["suppliers:debts"], { action: "suppliers.list.money" });
        const q = { ...(includeArchived === "true" ? {} : { isArchived: false }) };
        if (search) {
            const digits = search.replace(/\D/g, "");
            q.$or = [{ name: { $regex: escapeRegex(search), $options: "i" } }, ...(digits.length >= 3 ? [{ phoneDigits: { $regex: escapeRegex(digits) } }] : [])];
        }
        if (status === "owed") q.balance = { $gt: 0 };
        if (status === "advance") q.balance = { $lt: 0 };
        const sorts = { name: { normalizedName: 1 }, owed: { balance: -1 }, recent: { lastPurchaseAt: -1, createdAt: -1 } };
        const [items, total] = await Promise.all([Supplier.find(q).sort({ ...sorts[sort], _id: 1 }).skip((page - 1) * limit).limit(limit).lean(), Supplier.countDocuments(q)]);
        ok(res, { items: items.map((s) => toSupplier(s, { withMoney: money })), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
    }
);

/** The permanent Unknown Supplier (created on first use if it doesn't exist yet). */
suppliersRouter.get("/unknown", allow("suppliers:view"), async (req, res) => {
    ok(res, { supplier: toSupplier(await unknownSupplier(req.user), { withMoney: can(req.user, "suppliers:debts") }) });
});

suppliersRouter.get("/summary", allow("suppliers:debts"), async (req, res) => ok(res, await suppliersSummary()));

suppliersRouter.get(
    "/duplicate-check",
    allow("suppliers:view"),
    validate({ query: z.object({ name: text(120).default(""), phone: text(30).default(""), excludeId: optionalId }) }),
    async (req, res) => ok(res, { similar: await findSimilarSuppliers(req.valid.query, { excludeId: req.valid.query.excludeId }) })
);

suppliersRouter.post("/", allow("suppliers:create"), validate({ body: z.object({ ...supplierBody, confirmDuplicate: z.boolean().default(false) }) }), async (req, res) => {
    const s = await createSupplier(req, req.valid.body);
    ok(res, { supplier: toSupplier(s.toObject(), { withMoney: seesMoney(req) }) }, 201);
});

suppliersRouter.get("/:id", allow("suppliers:view"), validate({ params: idParam }), async (req, res) => {
    const s = await Supplier.findById(req.valid.params.id).lean();
    if (!s) throw notFound("Supplier not found");
    ok(res, { supplier: toSupplier(s, { withMoney: seesMoney(req) }) });
});

suppliersRouter.patch(
    "/:id",
    allow("suppliers:edit"),
    validate({ params: idParam, body: z.object({ name: supplierBody.name.optional(), phone: supplierBody.phone.optional(), address: text(300).optional(), notes: text(1000).optional() }) }),
    async (req, res) => {
        const s = await updateSupplier(req, req.valid.params.id, req.valid.body);
        ok(res, { supplier: toSupplier(s.toObject(), { withMoney: seesMoney(req) }) });
    }
);

suppliersRouter.post("/:id/archive", allow("suppliers:edit"), validate({ params: idParam, body: z.object({ archived: z.boolean() }) }), async (req, res) => {
    const s = await Supplier.findById(req.valid.params.id);
    if (!s) throw notFound("Supplier not found");
    if (req.valid.body.archived) guardSystemSupplier(s, "archive");
    if (req.valid.body.archived && s.balance !== 0) throw new AppError(409, "BALANCE_NOT_ZERO", "Only suppliers with nothing owed and no advance can be archived.");
    s.isArchived = req.valid.body.archived;
    await s.save();
    await audit(req, req.valid.body.archived ? "suppliers.archive" : "suppliers.restore", { meta: { supplier: String(s._id) } });
    ok(res, { supplier: toSupplier(s.toObject(), { withMoney: seesMoney(req) }) });
});

suppliersRouter.get("/:id/payments", allow("suppliers:debts"), validate({ params: idParam, query: z.object(pageQuery) }), async (req, res) => {
    const { page, limit } = req.valid.query;
    const q = { supplier: req.valid.params.id };
    const [items, total] = await Promise.all([SupplierPayment.find(q).sort({ paidAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), SupplierPayment.countDocuments(q)]);
    ok(res, { items: items.map(toSupplierPayment), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

suppliersRouter.get("/:id/statement", allow("suppliers:debts"), validate({ params: idParam, query: z.object({ from: day, to: day }) }), async (req, res) => {
    const s = await Supplier.findById(req.valid.params.id).lean();
    if (!s) throw notFound("Supplier not found");
    const { from, to } = req.valid.query;
    const r = range(from, to);
    let opening = 0;
    if (r?.$gte) {
        const [o] = await SupplierLedger.aggregate([{ $match: { supplier: s._id, createdAt: { $lt: r.$gte } } }, { $group: { _id: null, sum: { $sum: "$amount" } } }]);
        opening = o?.sum ?? 0;
    }
    const entries = await SupplierLedger.find({ supplier: s._id, ...(r ? { createdAt: r } : {}) }).sort({ createdAt: 1, _id: 1 }).limit(5000).lean();
    const closing = entries.length ? entries[entries.length - 1].balanceAfter : opening;
    ok(res, { supplier: toSupplier(s, { withMoney: true }), statement: { openingBalance: priceFromMinor(opening), closingBalance: priceFromMinor(closing), entries: entries.map(toSupplierLedger) } });
});

/* ─── Purchases ────────────────────────────────────────────────────────────────────────── */

export const purchasesRouter = Router();
purchasesRouter.use(requireAuth);

purchasesRouter.post(
    "/",
    allow("purchases:create", "suppliers:view"),
    validate({
        body: z.object({
            supplierId: fields.objectId,
            items: z
                .array(z.object({ productId: fields.objectId, levelId: fields.objectId, quantity: z.coerce.number().int("Use a whole number").positive().max(10_000_000), unitCost: amount, expiresAt: day }))
                .min(1, "Add at least one product")
                .max(200),
            discount: amount.optional(),
            amountPaid: amount,
            paymentMethod: z.enum(SUPPLIER_PAYMENT_METHODS).default("cash"),
            paymentReference: text(80).default(""),
            supplierInvoice: text(60).default(""),
            // Unknown Supplier only: a name/phone kept on this purchase (no supplier record is created).
            contact: z.object({ name: z.string().trim().max(120).default(""), phone: z.string().trim().max(30).regex(/^[+()\d\s-]*$/, "Use digits, spaces, + ( ) -").default("") }).optional(),
            dueDate: day,
            notes: text(500).default(""),
            idempotencyKey,
        }),
    }),
    async (req, res) => {
        const { purchase, payment, replayed } = await createPurchase(req, req.valid.body);
        ok(res, { purchase: toPurchase(purchase), payment: payment ? toSupplierPayment(payment) : null, replayed: Boolean(replayed) }, replayed ? 200 : 201);
    }
);

purchasesRouter.get(
    "/",
    anyOf("purchases:view", "suppliers:debts"),
    validate({ query: z.object({ ...pageQuery, from: day, to: day, supplierId: optionalId, status: z.enum(["all", "open", "unpaid", "partial", "paid", "overdue"]).default("all"), search: text(60).default("") }) }),
    async (req, res) => {
        const { page, limit, from, to, supplierId, status, search } = req.valid.query;
        const q = {};
        const r = range(from, to);
        if (r) q.createdAt = r;
        if (supplierId) q.supplier = supplierId;
        if (status === "open") q.balanceDue = { $gt: 0 };
        else if (status === "overdue") Object.assign(q, { balanceDue: { $gt: 0 }, dueDate: { $ne: null, $lt: new Date() } });
        else if (status !== "all") q.status = status;
        if (search) q.$or = [{ purchaseNumber: { $regex: escapeRegex(search), $options: "i" } }, { supplierInvoice: { $regex: escapeRegex(search), $options: "i" } }, { supplierName: { $regex: escapeRegex(search), $options: "i" } }, { contactName: { $regex: escapeRegex(search), $options: "i" } }];
        const [items, total, [sum]] = await Promise.all([
            Purchase.find(q).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            Purchase.countDocuments(q),
            Purchase.aggregate([{ $match: q }, { $group: { _id: null, total: { $sum: "$total" }, due: { $sum: "$balanceDue" } } }]),
        ]);
                ok(res, { items: items.map(toPurchase), total, page, pages: Math.max(1, Math.ceil(total / limit)), totals: { amount: priceFromMinor(sum?.total ?? 0), due: priceFromMinor(sum?.due ?? 0) } });
    }
);

/** Tick a line as received (goods checked in), or back to not confirmed. */
purchasesRouter.put(
    "/:id/items/:index/received",
    allow("purchases:create"),
    validate({ params: z.object({ id: fields.objectId, index: z.coerce.number().int().min(0).max(399) }), body: z.object({ received: z.boolean() }) }),
    async (req, res) => {
        ok(res, { item: await setReceived(req, req.valid.params.id, req.valid.params.index, req.valid.body.received) });
    }
);

purchasesRouter.get("/:id", anyOf("purchases:view", "suppliers:debts"), validate({ params: idParam }), async (req, res) => {
    const p = await Purchase.findById(req.valid.params.id).lean();
    if (!p) throw notFound("Purchase not found");
    const [payments, returns, movements] = await Promise.all([
        SupplierPayment.find({ "allocations.purchase": p._id }).sort({ paidAt: 1 }).lean(),
        PurchaseReturn.find({ purchase: p._id }).sort({ createdAt: 1 }).lean(),
        InventoryMovement.find({ _id: { $in: p.items.map((i) => i.movement).filter(Boolean) } }).lean(),
    ]);
    // What each line did to the product's stock: quantity and value before/after, and the new average.
    const byId = new Map(movements.map((mv) => [String(mv._id), mv]));
    const cost = (v) => (v === null || v === undefined ? null : Number((v / 10_000).toFixed(6)));
    const purchase = toPurchase(p);
    purchase.items = purchase.items.map((it) => {
        const mv = it.movement ? byId.get(it.movement) : null;
        return mv
            ? { ...it, stock: { previousQuantity: mv.previousQuantity, newQuantity: mv.newQuantity, previousValue: cost(mv.previousValue), newValue: cost(mv.newValue), averageCostAfter: cost(mv.averageCostAfter), averagePerUnitAfter: mv.newQuantity > 0 && mv.newValue !== null && mv.newValue !== undefined ? cost((mv.newValue / mv.newQuantity) * it.conversionToBaseUnit) : cost(mv.averageCostAfter * it.conversionToBaseUnit) } }
            : it;
    });
    ok(res, { purchase, payments: payments.map(toSupplierPayment), returns: returns.map(toPurchaseReturn) });
});

/** Return goods to the supplier, or cancel the purchase (cancel: true). */
purchasesRouter.post(
    "/:id/returns",
    allow("purchases:return"),
    validate({
        params: idParam,
        body: z.object({
            cancel: z.boolean().default(false),
            items: z.array(z.object({ itemIndex: z.number().int().min(0).max(199), quantity: z.coerce.number().int().min(0).max(10_000_000) })).max(200).default([]),
            refundMethod: z.enum(["credit", "cash"]).default("credit"),
            reason: z.string().trim().min(3, "Explain why").max(300),
            idempotencyKey,
        }),
    }),
    async (req, res) => {
        const { purchaseReturn, replayed } = await createPurchaseReturn(req, req.valid.params.id, req.valid.body);
        ok(res, { purchaseReturn: toPurchaseReturn(purchaseReturn), replayed: Boolean(replayed) }, replayed ? 200 : 201);
    }
);

/* ─── Supplier payments ────────────────────────────────────────────────────────────────── */

export const supplierPaymentsRouter = Router();
supplierPaymentsRouter.use(requireAuth);

supplierPaymentsRouter.post(
    "/",
    allow("suppliers:pay"),
    validate({
        body: z.object({
            supplierId: fields.objectId,
            amount,
            method: z.enum(SUPPLIER_PAYMENT_METHODS),
            paidAt: day,
            reference: text(80).default(""),
            notes: text(500).default(""),
            allocations: z.array(z.object({ purchaseId: fields.objectId, amount })).max(200).default([]),
            idempotencyKey,
        }),
    }),
    async (req, res) => {
        const body = { ...req.valid.body, paidAt: req.valid.body.paidAt && req.valid.body.paidAt !== new Date().toISOString().slice(0, 10) ? `${req.valid.body.paidAt}T12:00:00` : undefined };
        const { payment, replayed } = await paySupplier(req, body);
        ok(res, { payment: toSupplierPayment(payment), replayed: Boolean(replayed) }, replayed ? 200 : 201);
    }
);

supplierPaymentsRouter.get(
    "/",
    anyOf("suppliers:debts", "suppliers:pay"),
    validate({ query: z.object({ ...pageQuery, from: day, to: day, supplierId: optionalId }) }),
    async (req, res) => {
        const { page, limit, from, to, supplierId } = req.valid.query;
        const q = {};
        const r = range(from, to);
        if (r) q.paidAt = r;
        if (supplierId) q.supplier = supplierId;
        const [items, total] = await Promise.all([SupplierPayment.find(q).sort({ paidAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), SupplierPayment.countDocuments(q)]);
        ok(res, { items: items.map(toSupplierPayment), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
    }
);

supplierPaymentsRouter.get("/reconcile", allow("suppliers:debts"), async (req, res) => {
    const sums = await SupplierLedger.aggregate([{ $group: { _id: "$supplier", sum: { $sum: "$amount" } } }]);
    const byId = new Map(sums.map((s) => [String(s._id), s.sum]));
    const suppliers = await Supplier.find({}).select("name balance").lean();
    const mismatches = suppliers.filter((s) => (byId.get(String(s._id)) ?? 0) !== s.balance).map((s) => ({ id: String(s._id), name: s.name }));
    ok(res, { suppliers: suppliers.length, mismatches });
});

supplierPaymentsRouter.get("/:id", anyOf("suppliers:debts", "suppliers:pay"), validate({ params: idParam }), async (req, res) => {
    const p = await SupplierPayment.findById(req.valid.params.id).lean();
    if (!p) throw notFound("Payment not found");
    const s = await Supplier.findById(p.supplier).lean();
    ok(res, { payment: toSupplierPayment(p), supplier: s ? toSupplier(s, { withMoney: true }) : null });
});

supplierPaymentsRouter.post("/:id/reverse", allow("suppliers:reverse"), requireRecentAuth, validate({ params: idParam, body: z.object({ reason: z.string().trim().min(3, "Explain why").max(300) }) }), async (req, res) => {
    const p = await reverseSupplierPayment(req, req.valid.params.id, req.valid.body.reason);
    ok(res, { payment: toSupplierPayment(p) });
});
