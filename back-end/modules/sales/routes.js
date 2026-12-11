/**
 * HTTP routes of the Sales module: customers, sales/invoices, payments, finance reports, a signed-in
 * customer's own account (/my), order requests and customer permissions. Routes only validate input
 * and check permissions; the rules live in ./services/.
 */
import { Router } from "express";
import { z } from "zod";
import { can } from "../../config/permissions.js";
import { requireAuth, requireRecentAuth } from "../../middleware/auth.js";
import { fields, idParam, optionalId, paginationQuery, validate } from "../../middleware/validate.js";
import { AppError, notFound } from "../../utils/AppError.js";
import { audit } from "../../services/audit.service.js";
import { allow, assertCan } from "../products/services/authz.js";
import { ok } from "../products/services/common.js";
import { ALL_METHODS, DEFAULT_METHOD, PAYMENT_METHODS } from "../../../shared/paymentMethods.js";
import { Customer, LedgerEntry, Payment, Sale, SaleReturn, SalesSettings } from "./models.js";
import { guardSystemCustomer, walkingCustomer } from "./services/system.js";
import { adjustWallet, depositToWallet, payFromWallet, refundFromWallet, toWalletTx, walletOf } from "./services/wallet.service.js";
import { createCustomer, customerQuery, findSimilarCustomers, resetCustomerPassword, setCustomerLogin, updateCustomer } from "./services/customers.service.js";
import { User } from "../../models/user.model.js";
import { reversePayment, receivePayment } from "./services/payments.service.js";
import { createReturn, toReturn } from "./services/returns.service.js";
import { balancesReport, customersSummary, debtAging, listPayments, listSales, salesTrend, statement, topDebtors } from "./services/reports.service.js";
import { addNote, financialOverview, setDiscount, setDueDate, updateRules } from "./services/rules.service.js";
import { previewCustomerDiscount } from "./services/discount.service.js";
import { cancelAgreement, listAgreements, setAgreement, toAgreement } from "./services/agreements.service.js";
import { approveOrder, cancelMyOrder, catalog, createOrder, rejectOrder, toOrder } from "./services/orders.service.js";
import { portalOverview, setCustomerPortal, updateStorePortal } from "./services/portal.service.js";
import { PORTAL_KEYS } from "./portal.js";
import { OrderRequest } from "./models.js";
import { CUSTOMER_STATUSES, CustomerActivity, CustomerNote, NOTE_KINDS } from "./models.js";
import { cancelPendingSale, completeSale, createSale, editSale, getSalesSettings, setTaken, setAllTaken } from "./services/sales.service.js";
import { toCustomer, toPayment, toSale } from "./services/serializers.js";

/**
 * /api/customers, /api/sales, /api/payments, /api/finance — every route requires sign-in and checks
 * the employee's CURRENT permissions on the server. The operator is always req.user.
 */

const pageQuery = paginationQuery();
/** An id, or nothing (null / "" / missing) — e.g. a walk-in sale without a customer. */
const idOrNone = z.union([fields.objectId, z.literal(""), z.null()]).optional().transform((v) => v || undefined);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().or(z.literal("").transform(() => undefined));
const amount = z.union([z.number().nonnegative().finite(), z.string().trim().regex(/^\d+(\.\d+)?$/, "Enter a valid amount")]);
const idempotencyKey = z.string().trim().regex(/^[\w-]{8,80}$/).optional();
const text = (max) => z.string().trim().max(max);
/** A promise to pay: next date (optional, today or later), expected amount (optional), notes. */
const agreementBody = z.object({ dueDate: day.nullable(), expectedAmount: z.union([amount, z.literal(""), z.null()]).optional(), notes: text(1000).default("") });
/** Go past a customer's restriction (needs customers:override) — the reason is recorded. */
const override = z.object({ reason: z.string().trim().min(3, "Explain why").max(300) }).optional();

/** Allow when the user has ANY of the permissions (records a denied attempt otherwise). */
const anyOf = (...perms) => async (req, res, next) => {
    try {
        if (!perms.some((p) => can(req.user, p))) await assertCan(req, [perms[0]], { action: `${req.method} ${req.baseUrl}${req.route?.path ?? ""}` });
        next();
    } catch (err) {
        next(err);
    }
};
const seesMoney = (req) => can(req.user, "customers:debts");

/* ─── Customers ────────────────────────────────────────────────────────────────────────── */

export const customersRouter = Router();
customersRouter.use(requireAuth);

const customerBody = {
    name: z.string().trim().min(2, "Enter the customer's name").max(120),
    phone: z.string().trim().max(30).regex(/^[+()\d\s-]*$/, "Use digits, spaces, + ( ) -").default(""),
    address: text(300).default(""),
    notes: text(1000).default(""),
};

customersRouter.get(
    "/",
    allow("customers:view"),
    validate({ query: z.object({ ...pageQuery, search: text(100).default(""), status: z.enum(["all", "debt", "overdue", "paid", "credit"]).default("all"), sort: z.enum(["name", "debt", "recent", "paid", "created"]).default("recent"), includeArchived: z.enum(["true", "false"]).default("false") }) }),
    async (req, res) => {
        const { page, limit, search, status, sort, includeArchived } = req.valid.query;
        const money = seesMoney(req);
        if ((status !== "all" || ["debt", "paid"].includes(sort)) && !money) await assertCan(req, ["customers:debts"], { action: "customers.list.money" });
        const q = customerQuery({ search, status, includeArchived: includeArchived === "true" });
        // Overdue = an unpaid balance on an invoice past its due date (same rule as the dashboard).
        if (status === "overdue") q._id = { $in: await Sale.distinct("customer", { balanceDue: { $gt: 0 }, dueDate: { $ne: null, $lt: new Date() }, customer: { $ne: null } }) };
        const sorts = { name: { normalizedName: 1 }, debt: { balance: -1 }, recent: { lastPurchaseAt: -1, createdAt: -1 }, paid: { totalPaid: -1 }, created: { createdAt: -1 } };
        const [items, total] = await Promise.all([Customer.find(q).sort({ ...sorts[sort], _id: 1 }).skip((page - 1) * limit).limit(limit).lean(), Customer.countDocuments(q)]);
        ok(res, { items: items.map((c) => toCustomer(c, { withMoney: money })), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
    }
);

/** The permanent Walking Customer (created on first use if it doesn't exist yet). */
customersRouter.get("/walking", allow("customers:view"), async (req, res) => {
    ok(res, { customer: toCustomer(await walkingCustomer(req.user), { withMoney: seesMoney(req) }) });
});

customersRouter.get("/summary", allow("customers:debts"), async (req, res) => ok(res, await customersSummary()));

customersRouter.get(
    "/duplicate-check",
    allow("customers:view"),
    validate({ query: z.object({ name: text(120).default(""), phone: text(30).default(""), excludeId: optionalId }) }),
    async (req, res) => ok(res, { similar: await findSimilarCustomers(req.valid.query, { excludeId: req.valid.query.excludeId }) })
);

const loginEmail = z.string().trim().toLowerCase().max(200).email("Enter a valid email").optional().or(z.literal("").transform(() => undefined));

customersRouter.post("/", allow("customers:create"), validate({ body: z.object({ ...customerBody, confirmDuplicate: z.boolean().default(false), canSignIn: z.boolean().default(false), email: loginEmail }) }), async (req, res) => {
    const { canSignIn, email } = req.valid.body;
    // Check the sign-in email first, so a failure never leaves a half-made customer.
    if (canSignIn) {
        if (!email) throw new AppError(400, "VALIDATION_ERROR", "Enter the customer's email to let them sign in", { fields: { email: "Required to sign in" } });
        if (await User.exists({ email })) throw new AppError(409, "EMAIL_TAKEN", "Another account already uses this email.", { fields: { email: "Already used by another account" } });
    }
    let c = await createCustomer(req, req.valid.body);
    if (canSignIn) c = await setCustomerLogin(req, c._id, { enabled: true, email });
    ok(res, { customer: toCustomer(c.toObject(), { withMoney: seesMoney(req) }) }, 201);
});

/** Turn the customer's sign-in on (with an email) or off. Off = they can no longer sign in. */
customersRouter.post("/:id/login", allow("customers:edit"), validate({ params: idParam, body: z.object({ enabled: z.boolean(), email: loginEmail }) }), async (req, res) => {
    const c = await setCustomerLogin(req, req.valid.params.id, req.valid.body);
    ok(res, { customer: toCustomer(c.toObject(), { withMoney: seesMoney(req) }) });
});

/** Back to the starting customer password; they must choose their own at the next sign-in. */
customersRouter.post("/:id/login/reset", allow("customers:edit"), validate({ params: idParam }), async (req, res) => {
    await resetCustomerPassword(req, req.valid.params.id);
    ok(res, { reset: true });
});

customersRouter.get("/:id", allow("customers:view"), validate({ params: idParam }), async (req, res) => {
    const c = await Customer.findById(req.valid.params.id).lean();
    if (!c) throw notFound("Customer not found");
    ok(res, { customer: toCustomer(c, { withMoney: seesMoney(req) }) });
});

customersRouter.patch(
    "/:id",
    allow("customers:edit"),
    validate({ params: idParam, body: z.object({ name: customerBody.name.optional(), phone: customerBody.phone.optional(), address: text(300).optional(), notes: text(1000).optional(), confirmDuplicate: z.boolean().default(false) }) }),
    async (req, res) => {
        const c = await updateCustomer(req, req.valid.params.id, req.valid.body);
        ok(res, { customer: toCustomer(c.toObject(), { withMoney: seesMoney(req) }) });
    }
);

customersRouter.post("/:id/archive", allow("customers:manage"), validate({ params: idParam, body: z.object({ archived: z.boolean() }) }), async (req, res) => {
    const c = await Customer.findById(req.valid.params.id);
    if (!c) throw notFound("Customer not found");
    if (req.valid.body.archived) guardSystemCustomer(c, "archive");
    if (req.valid.body.archived && c.balance !== 0) throw new AppError(409, "BALANCE_NOT_ZERO", "Only customers with no debt and no store credit can be archived.");
    c.isArchived = req.valid.body.archived;
    await c.save();
    await audit(req, req.valid.body.archived ? "customers.archive" : "customers.restore", { meta: { customer: String(c._id) } });
    ok(res, { customer: toCustomer(c.toObject(), { withMoney: seesMoney(req) }) });
});

/* ─── Customer wallet (advance balance) ─── */
const walletMoney = z.object({ amount, method: z.enum(PAYMENT_METHODS).default(DEFAULT_METHOD), reference: text(80).default(""), notes: text(500).default(""), idempotencyKey: z.string().trim().regex(/^[\w-]{8,80}$/).optional() });

customersRouter.get("/:id/wallet", allow("customers:debts"), validate({ params: idParam, query: z.object(pageQuery) }), async (req, res) => {
    ok(res, await walletOf(req.valid.params.id, { page: req.valid.query.page, limit: req.valid.query.limit }));
});
/** Money given in advance → wallet (a receipt for the till, never a sale). */
customersRouter.post("/:id/wallet/deposit", allow("payments:receive"), validate({ params: idParam, body: walletMoney }), async (req, res) => {
    const r = await depositToWallet(req, req.valid.params.id, req.valid.body);
    ok(res, { transaction: r.transaction ? toWalletTx(r.transaction) : null, payment: r.payment ? toPayment(r.payment) : null, paidDebts: r.paidDebts ?? [] }, r.replayed ? 200 : 201);
});
/** Use wallet money on open invoices (chosen ones with amounts, or oldest first up to `amount`). */
customersRouter.post(
    "/:id/wallet/pay",
    allow("payments:receive"),
    validate({ params: idParam, body: z.object({ amount: amount.optional(), allocations: z.array(z.object({ saleId: fields.objectId, amount })).max(200).optional(), notes: text(300).default("") }) }),
    async (req, res) => ok(res, await payFromWallet(req, req.valid.params.id, req.valid.body))
);
/** Give unused wallet money back. */
customersRouter.post("/:id/wallet/refund", allow("wallet:refund"), requireRecentAuth, validate({ params: idParam, body: walletMoney.extend({ reason: text(300) }) }), async (req, res) => {
    const r = await refundFromWallet(req, req.valid.params.id, req.valid.body);
    ok(res, { transaction: toWalletTx(r.transaction) }, r.replayed ? 200 : 201);
});
/** Authorised correction (+ / −) with a reason. */
customersRouter.post("/:id/wallet/adjust", allow("wallet:adjust"), requireRecentAuth, validate({ params: idParam, body: z.object({ amount: z.coerce.number(), reason: text(300) }) }), async (req, res) => {
    ok(res, { transaction: toWalletTx((await adjustWallet(req, req.valid.params.id, req.valid.body)).transaction) }, 201);
});

/** Account status and credit rules (each independent). */
customersRouter.put(
    "/:id/rules",
    allow("customers:restrict"),
    validate({
        params: idParam,
        body: z.object({
            accountStatus: z.enum(CUSTOMER_STATUSES).optional(),
            allowPendingPurchases: z.boolean().optional(),
            creditAllowed: z.boolean().optional(),
            debtLimit: z.union([amount, z.null(), z.literal("")]).optional(),
            blockWhenOverdue: z.boolean().optional(),
            reason: text(300).default(""),
        }),
    }),
    async (req, res) => ok(res, { customer: toCustomer(await updateRules(req, req.valid.params.id, req.valid.body), { withMoney: seesMoney(req) }) })
);

/** Customer discount: a percentage of each product's profit margin (admins). */
customersRouter.put(
    "/:id/discount",
    allow("customers:discount"),
    validate({ params: idParam, body: z.object({ percent: z.coerce.number().min(0, "0 to 100").max(100, "0 to 100"), reason: text(300).default("") }) }),
    async (req, res) => ok(res, { customer: toCustomer(await setDiscount(req, req.valid.params.id, req.valid.body), { withMoney: seesMoney(req) }) })
);

/** Payment agreements (promises): the active one and the history. */
customersRouter.get("/:id/agreements", allow("customers:debts"), validate({ params: idParam }), async (req, res) => ok(res, await listAgreements(req.valid.params.id)));

/** Set or change the agreement (the previous one is kept as replaced). Not a payment. */
customersRouter.put("/:id/agreement", allow("payments:receive"), validate({ params: idParam, body: agreementBody }), async (req, res) => {
    ok(res, { agreement: toAgreement(await setAgreement(req, req.valid.params.id, req.valid.body)) });
});

customersRouter.post("/:id/agreement/cancel", allow("payments:receive"), validate({ params: idParam, body: z.object({ reason: text(300).default("") }) }), async (req, res) => {
    await cancelAgreement(req, req.valid.params.id, req.valid.body);
    ok(res, { cancelled: true });
});

customersRouter.get("/:id/overview", allow("customers:debts"), validate({ params: idParam }), async (req, res) => {
    const c = await Customer.findById(req.valid.params.id).lean();
    if (!c) throw notFound("Customer not found");
    ok(res, { overview: await financialOverview(c) });
});

/** Internal notes — staff only, never on anything the customer sees. */
customersRouter.get("/:id/notes", allow("customers:view"), validate({ params: idParam, query: z.object(pageQuery) }), async (req, res) => {
    const { page, limit } = req.valid.query;
    const q = { customer: req.valid.params.id };
    const [items, total] = await Promise.all([CustomerNote.find(q).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), CustomerNote.countDocuments(q)]);
    ok(res, { items: items.map((n) => ({ id: String(n._id), kind: n.kind, text: n.text, sale: n.sale ? String(n.sale) : null, invoiceNumber: n.invoiceNumber, by: n.createdByName, createdAt: n.createdAt })), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

customersRouter.post("/:id/notes", allow("customers:edit"), validate({ params: idParam, body: z.object({ text: z.string().trim().min(2, "Write the note").max(2000), kind: z.enum(NOTE_KINDS).default("general"), saleId: optionalId }) }), async (req, res) => {
    const n = await addNote(req, req.valid.params.id, req.valid.body);
    ok(res, { note: { id: String(n._id), kind: n.kind, text: n.text, invoiceNumber: n.invoiceNumber, by: n.createdByName, createdAt: n.createdAt } }, 201);
});

/** Everything that happened to the account: who, what, from → to, why. */
customersRouter.get("/:id/activity", allow("customers:debts"), validate({ params: idParam, query: z.object(pageQuery) }), async (req, res) => {
    const { page, limit } = req.valid.query;
    const q = { customer: req.valid.params.id };
    const [items, total] = await Promise.all([CustomerActivity.find(q).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), CustomerActivity.countDocuments(q)]);
    ok(res, {
        items: items.map((a) => ({ id: String(a._id), action: a.action, field: a.field, previousValue: a.previousValue, newValue: a.newValue, reason: a.reason, reference: a.reference, by: a.actorName, createdAt: a.createdAt })),
        total,
        page,
        pages: Math.max(1, Math.ceil(total / limit)),
    });
});

customersRouter.get("/:id/invoices", allow("customers:debts"), validate({ params: idParam, query: z.object({ ...pageQuery, status: z.enum(["open", "overdue", "all"]).default("open") }) }), async (req, res) => {
    const { page, limit, status } = req.valid.query;
    ok(res, await listSales({ customerId: req.valid.params.id, status }, { page, limit }));
});

customersRouter.get("/:id/payments", allow("customers:debts"), validate({ params: idParam, query: z.object(pageQuery) }), async (req, res) => {
    const { page, limit } = req.valid.query;
    ok(res, await listPayments({ customerId: req.valid.params.id, includeReversed: true }, { page, limit }));
});

customersRouter.get("/:id/statement", allow("customers:debts"), validate({ params: idParam, query: z.object({ from: day, to: day }) }), async (req, res) => {
    const c = await Customer.findById(req.valid.params.id).lean();
    if (!c) throw notFound("Customer not found");
    ok(res, { customer: toCustomer(c, { withMoney: true }), statement: await statement(c._id, req.valid.query) });
});

/* ─── Sales ────────────────────────────────────────────────────────────────────────────── */

export const salesRouter = Router();
salesRouter.use(requireAuth);

salesRouter.get("/settings", async (req, res) => {
    const s = await getSalesSettings();
    ok(res, { defaultDueDays: s.defaultDueDays, reminderDaysBefore: s.reminderDaysBefore ?? 2, paymentMethods: PAYMENT_METHODS });
});

salesRouter.put(
    "/settings",
    allow("sales:settings"),
    validate({ body: z.object({ defaultDueDays: z.coerce.number().int().min(0).max(365).optional(), reminderDaysBefore: z.coerce.number().int().min(0).max(30).optional() }) }),
    async (req, res) => {
        const s = await SalesSettings.findOneAndUpdate({ _id: "settings" }, { $set: req.valid.body }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }).lean();
        await audit(req, "sales.settings.update", { meta: req.valid.body });
        ok(res, { defaultDueDays: s.defaultDueDays, reminderDaysBefore: s.reminderDaysBefore ?? 2, paymentMethods: PAYMENT_METHODS });
    }
);

/** The customer's discount per unit for the products on the sale screen (filled into each line's discount). */
salesRouter.post(
    "/customer-discount",
    allow("sales:sell"),
    validate({ body: z.object({ customerId: fields.objectId, items: z.array(z.object({ productId: fields.objectId, levelId: fields.objectId, quantity: z.coerce.number().int().positive().max(1_000_000).default(1) })).max(200) }) }),
    async (req, res) => ok(res, await previewCustomerDiscount(req.valid.body))
);

salesRouter.post(
    "/",
    validate({
        body: z.object({
            customerId: idOrNone,
            // A customer typed on the sale screen (used when no customerId): matched by phone, or created.
            newCustomer: z.object({ name: z.string().trim().max(120).default(""), phone: z.string().trim().max(30).regex(/^[+()\d\s-]*$/, "Use digits, spaces, + ( ) -").default("") }).optional(),
            // Walking Customer only: a name/phone printed on this invoice (no customer record is created).
            contact: z.object({ name: z.string().trim().max(120).default(""), phone: z.string().trim().max(30).regex(/^[+()\d\s-]*$/, "Use digits, spaces, + ( ) -").default("") }).optional(),
            useWallet: z.boolean().default(true), // the customer's wallet pays first unless turned off
            extraToWallet: z.boolean().default(false), // money beyond the amount due → the customer's wallet
            channel: z.string().optional(), // ignored: there is a single selling price
            items: z
                .array(z.object({ productId: fields.objectId, levelId: fields.objectId, quantity: z.coerce.number().int("Use a whole number").positive().max(1_000_000), discount: amount.optional() }))
                .min(1, "Add at least one product")
                .max(200),
            discount: amount.optional(),
            // false = save as PENDING (stock held, nothing owed yet) — completed later by payment and/or debt.
            complete: z.boolean().default(true),
            override,
            amountPaid: amount.optional(),
            paymentMethod: z.enum(PAYMENT_METHODS).default(DEFAULT_METHOD),
            paymentReference: text(80).default(""),
            dueDate: day,
            notes: text(500).default(""),
            idempotencyKey,
        }).refine((b) => !b.complete || b.amountPaid !== undefined, { message: "Enter the amount received", path: ["amountPaid"] }),
    }),
    async (req, res) => {
        if (req.valid.body.customerId) await assertCan(req, ["customers:view"], { action: "sales.create.customer" });
        const { sale, payment, replayed } = await createSale(req, req.valid.body);
        ok(res, { sale: toSale(sale), payment: payment ? toPayment(payment) : null, replayed: Boolean(replayed) }, replayed ? 200 : 201);
    }
);

salesRouter.get(
    "/",
    allow("sales:view"),
    validate({ query: z.object({ ...pageQuery, from: day, to: day, customerId: optionalId, soldBy: optionalId, status: z.enum(["all", "pending", "unpaid", "partial", "paid", "open", "overdue", "cancelled"]).default("all"), collection: z.enum(["all", "waiting", "collected"]).default("all"), credit: z.enum(["true", "false"]).default("false"), search: text(30).default("") }) }),
    async (req, res) => {
        const { page, limit, credit, ...f } = req.valid.query;
        ok(res, await listSales({ ...f, credit: credit === "true" }, { page, limit }));
    }
);

salesRouter.get("/:id", anyOf("sales:view", "receipts:print", "customers:debts"), validate({ params: idParam }), async (req, res) => {
    const s = await Sale.findById(req.valid.params.id).lean();
    if (!s) throw notFound("Invoice not found");
    const [payments, returns] = await Promise.all([Payment.find({ "allocations.sale": s._id }).sort({ paidAt: 1 }).lean(), SaleReturn.find({ sale: s._id }).sort({ createdAt: 1 }).lean()]);
    ok(res, { sale: toSale(s), payments: payments.map(toPayment), returns: returns.map(toReturn) });
});

const lineItem = z.object({
    itemIndex: z.number().int().min(0).max(399).optional(), // an existing line; missing = a new line
    productId: fields.objectId,
    levelId: fields.objectId,
    quantity: z.coerce.number().int("Use a whole number").positive().max(1_000_000),
    discount: amount.optional(),
});

/** Complete a pending invoice (or a pending difference after an edit): pay now and/or register as debt. */
salesRouter.post(
    "/:id/complete",
    validate({ params: idParam, body: z.object({ amountPaid: amount, paymentMethod: z.enum(PAYMENT_METHODS).default(DEFAULT_METHOD), paymentReference: text(80).default(""), dueDate: day, override }) }),
    async (req, res) => {
        const { sale, payment } = await completeSale(req, req.valid.params.id, req.valid.body);
        ok(res, { sale: toSale(sale), payment: payment ? toPayment(payment) : null });
    }
);

/** Edit the products on an invoice (pending or completed). The full new list of lines is sent. */
salesRouter.put(
    "/:id",
    validate({
        params: idParam,
        body: z.object({
            items: z.array(lineItem).min(1, "Add at least one product").max(200),
            discount: amount.optional(),
            refundMethod: z.enum(["cash", "store_credit"]).optional(),
            refundPaymentMethod: z.enum(PAYMENT_METHODS).default(DEFAULT_METHOD),
            note: text(300).default(""),
            override,
        }),
    }),
    async (req, res) => {
        const { sale, saleReturn } = await editSale(req, req.valid.params.id, req.valid.body);
        ok(res, { sale: toSale(sale), saleReturn: saleReturn ? toReturn(saleReturn) : null });
    }
);

/** Cancel a pending invoice that was never completed (stock goes back; nothing was owed). */
salesRouter.post("/:id/cancel", validate({ params: idParam, body: z.object({ reason: z.string().trim().min(3, "Explain why").max(300) }) }), async (req, res) => {
    ok(res, { sale: toSale(await cancelPendingSale(req, req.valid.params.id, req.valid.body)) });
});

/** Set or clear the due date of an invoice that still has debt. */
salesRouter.patch("/:id/due-date", allow("customers:restrict"), validate({ params: idParam, body: z.object({ dueDate: day.nullable(), reason: text(300).default("") }) }), async (req, res) => {
    ok(res, { sale: toSale(await setDueDate(req, req.valid.params.id, req.valid.body)) });
});

/** The customer took everything that is left on the invoice (or undo every tick). */
salesRouter.put("/:id/taken", validate({ params: idParam, body: z.object({ taken: z.boolean() }) }), async (req, res) => {
    ok(res, { sale: toSale(await setAllTaken(req, req.valid.params.id, req.valid.body.taken)) });
});

/** Tick a product as taken by the customer, or back to unknown. */
salesRouter.put(
    "/:id/items/:index/taken",
    validate({ params: z.object({ id: fields.objectId, index: z.coerce.number().int().min(0).max(399) }), body: z.object({ taken: z.boolean() }) }),
    async (req, res) => {
        ok(res, { sale: toSale(await setTaken(req, req.valid.params.id, req.valid.params.index, req.valid.body.taken)) });
    }
);

/** Return goods from an invoice, or cancel it entirely (cancel: true). */
salesRouter.post(
    "/:id/returns",
    allow("sales:return"),
    validate({
        params: idParam,
        body: z.object({
            cancel: z.boolean().default(false),
            items: z.array(z.object({ itemIndex: z.number().int().min(0).max(199), quantity: z.coerce.number().int().min(0).max(1_000_000), restock: z.boolean().default(true) })).max(200).default([]),
            refundMethod: z.enum(["cash", "store_credit"]).optional(),
            refundPaymentMethod: z.enum(PAYMENT_METHODS).default(DEFAULT_METHOD),
            reason: z.string().trim().min(3, "Explain why").max(300),
            idempotencyKey,
        }),
    }),
    async (req, res) => {
        const { saleReturn, replayed } = await createReturn(req, req.valid.params.id, req.valid.body);
        ok(res, { saleReturn: toReturn(saleReturn), replayed: Boolean(replayed) }, replayed ? 200 : 201);
    }
);

/* ─── Payments ─────────────────────────────────────────────────────────────────────────── */

export const paymentsRouter = Router();
paymentsRouter.use(requireAuth);

paymentsRouter.post(
    "/",
    allow("payments:receive"),
    validate({
        body: z.object({
            customerId: fields.objectId,
            amount,
            method: z.enum(PAYMENT_METHODS),
            paidAt: day,
            reference: text(80).default(""),
            notes: text(500).default(""),
            allocations: z.array(z.object({ saleId: fields.objectId, amount })).max(200).default([]),
            // Optional next promise, saved with the payment (Option A). Missing = no fixed date (Option B).
            agreement: agreementBody.optional(),
            idempotencyKey,
        }),
    }),
    async (req, res) => {
        const body = { ...req.valid.body, paidAt: req.valid.body.paidAt && req.valid.body.paidAt !== new Date().toISOString().slice(0, 10) ? `${req.valid.body.paidAt}T12:00:00` : undefined };
        const { payment, replayed } = await receivePayment(req, body);
        ok(res, { payment: toPayment(payment), replayed: Boolean(replayed) }, replayed ? 200 : 201);
    }
);

paymentsRouter.get(
    "/",
    allow("reports:finance"),
    validate({ query: z.object({ ...pageQuery, from: day, to: day, customerId: optionalId, receivedBy: optionalId, method: z.enum([...ALL_METHODS, ""]).default(""), includeReversed: z.enum(["true", "false"]).default("true") }) }),
    async (req, res) => {
        const { page, limit, includeReversed, ...f } = req.valid.query;
        ok(res, await listPayments({ ...f, includeReversed: includeReversed === "true" }, { page, limit }));
    }
);

paymentsRouter.get("/:id", anyOf("receipts:print", "payments:receive", "customers:debts"), validate({ params: idParam }), async (req, res) => {
    const p = await Payment.findById(req.valid.params.id).lean();
    if (!p) throw notFound("Receipt not found");
    const c = p.customer ? await Customer.findById(p.customer).lean() : null;
    ok(res, { payment: toPayment(p), customer: c ? toCustomer(c, { withMoney: seesMoney(req) || can(req.user, "payments:receive") }) : null });
});

paymentsRouter.post("/:id/reverse", allow("payments:reverse"), requireRecentAuth, validate({ params: idParam, body: z.object({ reason: z.string().trim().min(3, "Explain why").max(300) }) }), async (req, res) => {
    const p = await reversePayment(req, req.valid.params.id, req.valid.body.reason);
    ok(res, { payment: toPayment(p) });
});

/* ─── Finance reports ──────────────────────────────────────────────────────────────────── */

export const financeRouter = Router();
financeRouter.use(requireAuth);

financeRouter.get("/summary", anyOf("reports:finance", "customers:debts"), async (req, res) => ok(res, await customersSummary()));
financeRouter.get("/top-debtors", anyOf("reports:finance", "customers:debts"), validate({ query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(10) }) }), async (req, res) => ok(res, { items: await topDebtors(req.valid.query.limit) }));

financeRouter.get("/trend", anyOf("reports:finance", "customers:debts"), validate({ query: z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }) }), async (req, res) => ok(res, { items: await salesTrend(req.valid.query.days) }));
/** Who owes whom, with the invoices/purchases behind each amount (suppliers only for supplier-debt viewers). */
financeRouter.get("/balances", anyOf("reports:finance", "customers:debts"), async (req, res) => ok(res, await balancesReport({ suppliers: can(req.user, "suppliers:debts") })));
financeRouter.get("/aging", anyOf("reports:finance", "customers:debts"), async (req, res) => ok(res, { items: await debtAging() }));

/** Integrity check: every customer's running balance equals the sum of their ledger. */
financeRouter.get("/reconcile", allow("reports:finance"), async (req, res) => {
    const sums = await LedgerEntry.aggregate([{ $group: { _id: "$customer", sum: { $sum: "$amount" } } }]);
    const byId = new Map(sums.map((s) => [String(s._id), s.sum]));
    const customers = await Customer.find({}).select("name balance").lean();
    const mismatches = customers.filter((c) => (byId.get(String(c._id)) ?? 0) !== c.balance).map((c) => ({ id: String(c._id), name: c.name }));
    ok(res, { customers: customers.length, mismatches });
});


/* ─── The customer's own account (signed-in customers) ─────────────────────────────────── */

export const myRouter = Router();
myRouter.use(requireAuth);

/** The customer record linked to the signed-in account. Nobody sees another customer's data. */
async function myCustomer(req) {
    const c = await Customer.findOne({ user: req.user._id, loginEnabled: true }).lean();
    if (!c) throw notFound("No customer account is linked to this sign-in.");
    return c;
}

/** What this customer may see / do (store-wide setting or their own override). */
const portalOf = (req) => Object.fromEntries(PORTAL_KEYS.map((k) => [k, can(req.user, `portal:${k}`)]));
const needPortal = (key) => (req, res, next) => (can(req.user, `portal:${key}`) ? next() : next(new AppError(403, "FORBIDDEN", "This isn't available for your account.")));

myRouter.get("/account", async (req, res) => {
    const c = await myCustomer(req);
    const p = portalOf(req);
    const [open, recent, payments, agreements] = await Promise.all([
        p.invoices ? listSales({ customerId: c._id, status: "open" }, { page: 1, limit: 50 }) : null,
        p.invoices ? listSales({ customerId: c._id, status: "all" }, { page: 1, limit: 10 }) : null,
        p.payments ? listPayments({ customerId: c._id, includeReversed: false }, { page: 1, limit: 10 }) : null,
        p.upcoming ? listAgreements(c._id) : null,
    ]);
    const customer = toCustomer(c, { withMoney: p.balance });
    ok(res, {
        portal: p,
        customer,
        openInvoices: open?.items ?? [],
        recentSales: recent?.items ?? [],
        payments: payments?.items ?? [],
        nextPayment: agreements?.active ? { dueDate: agreements.active.dueDate, expectedAmount: agreements.active.expectedAmount, state: agreements.active.state } : null,
    });
});

myRouter.get("/statement", needPortal("statement"), validate({ query: z.object({ from: day, to: day }) }), async (req, res) => {
    const c = await myCustomer(req);
    ok(res, { customer: toCustomer(c, { withMoney: true }), statement: await statement(c._id, req.valid.query) });
});

myRouter.get("/sales/:id", needPortal("invoices"), validate({ params: idParam }), async (req, res) => {
    const c = await myCustomer(req);
    const s = await Sale.findOne({ _id: req.valid.params.id, customer: c._id }).lean();
    if (!s) throw notFound("Invoice not found");
    const [payments, returns] = await Promise.all([Payment.find({ "allocations.sale": s._id, reversedAt: null }).sort({ paidAt: 1 }).lean(), SaleReturn.find({ sale: s._id }).sort({ createdAt: 1 }).lean()]);
    ok(res, { sale: toSale(s), payments: can(req.user, "portal:payments") ? payments.map(toPayment) : [], returns: returns.map(toReturn) });
});

/** The shop: products with prices and availability (never stock numbers or costs). */
myRouter.get(
    "/products",
    needPortal("products"),
    validate({ query: z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(6).max(60).default(24), search: text(80).default(""), categoryId: optionalId }) }),
    async (req, res) => {
        await myCustomer(req);
        ok(res, await catalog(req.valid.query));
    }
);

myRouter.get("/orders", needPortal("orders"), validate({ query: z.object(pageQuery) }), async (req, res) => {
    const c = await myCustomer(req);
    const { page, limit } = req.valid.query;
    const [items, total] = await Promise.all([OrderRequest.find({ customer: c._id }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), OrderRequest.countDocuments({ customer: c._id })]);
    ok(res, { items: items.map(toOrder), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

const orderItems = z
    .array(z.object({ productId: fields.objectId, levelId: fields.objectId, quantity: z.coerce.number().int("Use a whole number").positive().max(100_000) }))
    .min(1, "Add at least one product")
    .max(100);

myRouter.post("/orders", needPortal("orders"), validate({ body: z.object({ items: orderItems, note: text(500).default(""), idempotencyKey }) }), async (req, res) => {
    ok(res, { order: toOrder(await createOrder(req, req.valid.body)) }, 201);
});

myRouter.post("/orders/:id/cancel", needPortal("orders"), validate({ params: idParam }), async (req, res) => {
    ok(res, { order: toOrder(await cancelMyOrder(req, req.valid.params.id)) });
});

/* ─── Order requests (staff) ───────────────────────────────────────────────────────────── */

export const ordersRouter = Router();
ordersRouter.use(requireAuth);

ordersRouter.get(
    "/",
    anyOf("sales:sell", "sales:view"),
    validate({ query: z.object({ ...pageQuery, status: z.enum(["pending", "approved", "rejected", "cancelled", "all"]).default("pending"), customerId: optionalId }) }),
    async (req, res) => {
        const { page, limit, status, customerId } = req.valid.query;
        const q = { ...(status === "all" ? {} : { status }), ...(customerId ? { customer: customerId } : {}) };
        const [items, total, pending] = await Promise.all([
            OrderRequest.find(q).sort({ createdAt: status === "pending" ? 1 : -1 }).skip((page - 1) * limit).limit(limit).lean(),
            OrderRequest.countDocuments(q),
            OrderRequest.countDocuments({ status: "pending" }),
        ]);
        ok(res, { items: items.map(toOrder), total, page, pages: Math.max(1, Math.ceil(total / limit)), pending });
    }
);

ordersRouter.post("/:id/approve", allow("sales:sell"), validate({ params: idParam, body: z.object({ items: orderItems.optional(), note: text(300).default("") }) }), async (req, res) => {
    const { order, sale } = await approveOrder(req, req.valid.params.id, req.valid.body);
    ok(res, { order: toOrder(order), sale: toSale(sale) });
});

ordersRouter.post("/:id/reject", allow("sales:sell"), validate({ params: idParam, body: z.object({ reason: z.string().trim().min(3, "Explain why").max(300) }) }), async (req, res) => {
    ok(res, { order: toOrder(await rejectOrder(req, req.valid.params.id, req.valid.body)) });
});

/* ─── Customer permissions (Administration) ────────────────────────────────────────────── */

export const portalRouter = Router();
portalRouter.use(requireAuth, allow("customers:portal"));

const portalBody = z.object(Object.fromEntries(PORTAL_KEYS.map((k) => [k, z.boolean().optional()])));
portalRouter.get("/", async (req, res) => ok(res, await portalOverview()));
portalRouter.put("/", validate({ body: portalBody }), async (req, res) => {
    await updateStorePortal(req, req.valid.body);
    ok(res, await portalOverview());
});
portalRouter.put("/:id", validate({ params: idParam, body: z.object(Object.fromEntries(PORTAL_KEYS.map((k) => [k, z.boolean().nullable().optional()]))) }), async (req, res) => {
    await setCustomerPortal(req, req.valid.params.id, req.valid.body);
    ok(res, await portalOverview());
});
