import { AppError, badRequest, notFound } from "../../../utils/AppError.js";
import { can } from "../../../config/permissions.js";
import { audit } from "../../../services/audit.service.js";
import { priceFromMinor, priceToMinor } from "../../products/lib/money.js";
import { displayName, inTransaction } from "../../products/services/common.js";
import { CUSTOMER_STATUSES, Customer, CustomerActivity, CustomerNote, NOTE_KINDS, Sale } from "../models.js";
import { guardSystemCustomer, isWalkInSale } from "./system.js";
import { cleanPercent } from "./discount.service.js";

/**
 * Per-customer account rules, enforced on the server wherever a purchase or new debt happens:
 *   - account status: only ACTIVE customers buy (PENDING only if allowed); suspended/cancelled can't.
 *   - credit: allowed / denied, an optional debt limit, and "no new debt while overdue".
 * Existing debts are never touched by these rules and always stay payable.
 * Someone with customers:override can go past a rule with a written reason — recorded in the
 * customer's activity history and the audit log.
 */

const STATUS_TEXT = {
    pending: "This customer's account is waiting for approval, so they can't buy yet.",
    suspended: "This customer's account is suspended, so they can't make new purchases.",
    cancelled: "This customer's account is cancelled, so they can't make new purchases.",
};

/** Why this customer can't buy right now (account status), or null. */
export function purchaseBlocks(customer) {
    const status = customer.accountStatus ?? "active";
    if (status === "active") return [];
    if (status === "pending" && customer.allowPendingPurchases) return [];
    return [{ rule: `status.${status}`, message: STATUS_TEXT[status] }];
}

/** Why `newDebt` (minor units) can't be added to this customer's debt, or []. */
export async function debtBlocks(customer, newDebt, session = null) {
    if (newDebt <= 0) return [];
    const blocks = [];
    if (customer.creditAllowed === false) blocks.push({ rule: "credit.denied", message: "This customer isn't allowed to buy on credit — they must pay in full." });
    if (customer.blockWhenOverdue) {
        const q = Sale.exists({ customer: customer._id, balanceDue: { $gt: 0 }, dueDate: { $ne: null, $lt: new Date() } });
        if (await (session ? q.session(session) : q)) blocks.push({ rule: "credit.overdue", message: "This customer has overdue debt, so no new debt can be added until it is paid." });
    }
    if (customer.debtLimit !== null && customer.debtLimit !== undefined) {
        const current = Math.max(customer.balance ?? 0, 0);
        const room = Math.max(customer.debtLimit - current, 0);
        if (current + newDebt > customer.debtLimit) {
            blocks.push({ rule: "credit.limit", message: `This would go over the customer's debt limit of ${priceFromMinor(customer.debtLimit)} (they can add at most ${priceFromMinor(room)} more debt).`, room: priceFromMinor(room) });
        }
    }
    return blocks;
}

/**
 * Throw if anything blocks, unless the person may override and gave a reason. Returns the activity
 * entries to record (inside the caller's transaction) for any override that was used.
 * @param {{ reason?: string } | undefined} override
 */
export function enforce(req, customer, blocks, override, reference = "") {
    if (!blocks.length) return [];
    const reason = String(override?.reason ?? "").trim();
    if (reason.length >= 3 && can(req.user, "customers:override")) {
        return blocks.map((b) => activity(req, customer._id, "override", { field: b.rule, newValue: b.message, reason, reference }));
    }
    throw new AppError(403, "CUSTOMER_RESTRICTED", blocks.map((b) => b.message).join(" "), {
        rules: blocks.map((b) => b.rule),
        overridable: can(req.user, "customers:override"),
    });
}

export const activity = (req, customerId, action, { field = null, previousValue = null, newValue = null, reason = "", reference = "" } = {}) => ({
    customer: customerId,
    action,
    field,
    previousValue,
    newValue,
    reason,
    reference,
    actor: req.user._id,
    actorName: displayName(req.user),
});

/** Write activity entries (optionally inside a transaction). */
export async function recordActivity(entries, session = null) {
    const list = (Array.isArray(entries) ? entries : [entries]).filter(Boolean);
    if (list.length) await CustomerActivity.create(list, { session, ordered: true });
}

/* ─── Changing the rules ───────────────────────────────────────────────────────────────── */

const toMinorOrNull = (v) => {
    if (v === null || v === "" || v === undefined) return null;
    try {
        return priceToMinor(v);
    } catch (err) {
        throw badRequest(err.message, { fields: { debtLimit: err.message } });
    }
};

/**
 * Change a customer's account status and credit rules. Every changed field is recorded with its
 * previous and new value. Suspending or cancelling needs a reason.
 * @param {object} input { accountStatus?, allowPendingPurchases?, creditAllowed?, debtLimit? (major units | null), blockWhenOverdue?, reason? }
 */
export async function updateRules(req, customerId, input) {
    const reason = String(input.reason ?? "").trim();
    const result = await inTransaction(async (session) => {
        const c = await Customer.findById(customerId).session(session);
        if (!c) throw notFound("Customer not found");
        if (input.creditAllowed === true || (input.debtLimit !== undefined && input.debtLimit !== null && input.debtLimit !== "")) guardSystemCustomer(c, "credit");
        const next = {};
        if (input.accountStatus !== undefined) {
            if (!CUSTOMER_STATUSES.includes(input.accountStatus)) throw badRequest("Unknown status");
            next.accountStatus = input.accountStatus;
        }
        if (input.allowPendingPurchases !== undefined) next.allowPendingPurchases = Boolean(input.allowPendingPurchases);
        if (input.creditAllowed !== undefined) next.creditAllowed = Boolean(input.creditAllowed);
        if (input.debtLimit !== undefined) next.debtLimit = toMinorOrNull(input.debtLimit);
        if (input.blockWhenOverdue !== undefined) next.blockWhenOverdue = Boolean(input.blockWhenOverdue);

        const changed = Object.entries(next).filter(([k, v]) => (c[k] ?? null) !== v);
        if (!changed.length) throw badRequest("Nothing was changed.");
        const statusChange = changed.find(([k]) => k === "accountStatus");
        if (statusChange && ["suspended", "cancelled"].includes(statusChange[1]) && reason.length < 3) {
            throw badRequest("Explain why the account is being suspended or cancelled", { fields: { reason: "Explain why" } });
        }
        const show = (k, v) => (k === "debtLimit" ? (v === null ? null : priceFromMinor(v)) : v);
        const entries = changed.map(([k, v]) => activity(req, c._id, k === "accountStatus" ? "status.change" : "rules.change", { field: k, previousValue: show(k, c[k] ?? null), newValue: show(k, v), reason }));
        for (const [k, v] of changed) c[k] = v;
        if (statusChange) c.statusReason = reason;
        await c.save({ session });
        await recordActivity(entries, session);
        return { customer: c.toObject(), changes: entries };
    });
    await audit(req, "customers.rules.update", { meta: { customer: String(customerId), changes: result.changes.map((e) => ({ field: e.field, from: e.previousValue, to: e.newValue })), reason } });
    return result.customer;
}

/**
 * Set the customer's discount: a percentage of each product's profit margin (0 = no discount).
 * Recorded in the customer's activity with the previous and new value.
 */
export async function setDiscount(req, customerId, { percent, reason = "" }) {
    const next = cleanPercent(percent);
    const why = String(reason ?? "").trim();
    const result = await inTransaction(async (session) => {
        const c = await Customer.findById(customerId).session(session);
        if (!c) throw notFound("Customer not found");
        guardSystemCustomer(c, "discount");
        const before = Number(c.discountPercent) || 0;
        if (before === next) throw badRequest("Nothing was changed.");
        c.discountPercent = next;
        await c.save({ session });
        await recordActivity(activity(req, c._id, "rules.change", { field: "discountPercent", previousValue: before, newValue: next, reason: why }), session);
        return { customer: c.toObject(), before };
    });
    await audit(req, "customers.discount.update", { meta: { customer: String(customerId), from: result.before, to: next, reason: why } });
    return result.customer;
}

/* ─── Notes ────────────────────────────────────────────────────────────────────────────── */

export async function addNote(req, customerId, { text, kind = "general", saleId = null }) {
    if (!NOTE_KINDS.includes(kind)) throw badRequest("Unknown note type");
    const c = await Customer.findById(customerId).select("_id").lean();
    if (!c) throw notFound("Customer not found");
    let sale = null;
    if (saleId) {
        sale = await Sale.findOne({ _id: saleId, customer: c._id }).select("invoiceNumber").lean();
        if (!sale) throw badRequest("That invoice isn't this customer's");
    }
    const [note] = await CustomerNote.create([{ customer: c._id, kind, text, sale: sale?._id ?? null, invoiceNumber: sale?.invoiceNumber ?? null, createdBy: req.user._id, createdByName: displayName(req.user) }]);
    await recordActivity(activity(req, c._id, "note.added", { field: kind, newValue: text.slice(0, 200), reference: sale?.invoiceNumber ?? "" }));
    return note.toObject();
}

/* ─── Due dates ────────────────────────────────────────────────────────────────────────── */

export async function setDueDate(req, saleId, { dueDate, reason = "" }) {
    const sale = await Sale.findById(saleId).lean();
    if (!sale) throw notFound("Invoice not found");
    if (isWalkInSale(sale)) throw badRequest("Walk-in invoices have no debt.");
    if (!(sale.balanceDue > 0)) throw badRequest("This invoice has nothing left to pay.");
    const next = dueDate ? new Date(`${dueDate}T12:00:00`) : null;
    const updated = await inTransaction(async (session) => {
        const r = await Sale.findOneAndUpdate({ _id: sale._id, balanceDue: { $gt: 0 } }, { $set: { dueDate: next } }, { session, returnDocument: "after" }).lean();
        if (!r) throw new AppError(409, "SALE_CHANGED", "This invoice changed. Reload and try again.");
        const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
        await recordActivity(activity(req, sale.customer, "debt.dueDate", { field: "dueDate", previousValue: iso(sale.dueDate), newValue: iso(next), reason, reference: sale.invoiceNumber }), session);
        return r;
    });
    await audit(req, "sales.dueDate.update", { meta: { sale: String(sale._id), invoice: sale.invoiceNumber, from: sale.dueDate, to: next, reason } });
    return updated;
}

/* ─── Financial overview ───────────────────────────────────────────────────────────────── */

/** Everything computed from the actual records (customer totals are kept in step with the ledger). */
export async function financialOverview(customer) {
    const now = new Date();
    const [rows] = await Sale.aggregate([
        { $match: { customer: customer._id, completedAt: { $ne: null } } },
        {
            $group: {
                _id: null,
                overdue: { $sum: { $cond: [{ $and: [{ $gt: ["$balanceDue", 0] }, { $ne: ["$dueDate", null] }, { $lt: ["$dueDate", now] }] }, "$balanceDue", 0] } },
                overdueCount: { $sum: { $cond: [{ $and: [{ $gt: ["$balanceDue", 0] }, { $ne: ["$dueDate", null] }, { $lt: ["$dueDate", now] }] }, 1, 0] } },
                unpaid: { $sum: { $cond: [{ $eq: ["$status", "unpaid"] }, 1, 0] } },
                partial: { $sum: { $cond: [{ $eq: ["$status", "partial"] }, 1, 0] } },
                pending: { $sum: { $cond: [{ $gt: [{ $ifNull: ["$pendingAmount", 0] }, 0] }, 1, 0] } },
            },
        },
    ]);
    const debt = Math.max(customer.balance ?? 0, 0);
    const limit = customer.debtLimit ?? null;
    return {
        totalPurchases: priceFromMinor(customer.totalPurchases ?? 0),
        totalPaid: priceFromMinor(customer.totalPaid ?? 0),
        outstanding: priceFromMinor(debt),
        storeCredit: priceFromMinor(customer.wallet ?? 0),
        wallet: priceFromMinor(customer.wallet ?? 0),
        overdue: priceFromMinor(rows?.overdue ?? 0),
        overdueInvoices: rows?.overdueCount ?? 0,
        unpaidInvoices: rows?.unpaid ?? 0,
        partialInvoices: rows?.partial ?? 0,
        pendingInvoices: rows?.pending ?? 0,
        debtLimit: limit === null ? null : priceFromMinor(limit),
        availableCredit: customer.creditAllowed === false ? 0 : limit === null ? null : priceFromMinor(Math.max(limit - debt, 0)),
        lastPaymentAt: customer.lastPaymentAt ?? null,
        lastPurchaseAt: customer.lastPurchaseAt ?? null,
    };
}
