import { badRequest, notFound } from "../../../utils/AppError.js";
import { audit } from "../../../services/audit.service.js";
import { notify } from "../../../services/notification.service.js";
import { logger } from "../../../utils/logger.js";
import { permissionsFor } from "../../../config/permissions.js";
import { User } from "../../../models/user.model.js";
import { priceFromMinor, priceToMinor } from "../../products/lib/money.js";
import { displayName, inTransaction } from "../../products/services/common.js";
import { Customer, PaymentAgreement, SalesSettings } from "../models.js";
import { activity, recordActivity } from "./rules.service.js";

/**
 * Payment agreements: a customer's promise to pay — a next date and/or an amount, or nothing fixed.
 * A promise never changes the debt; only registered payments do. Each customer has at most one
 * ACTIVE agreement; changing it closes the old one ("replaced") and starts a new one, so the whole
 * history stays. Registering a payment closes the active agreement (kept / partly kept).
 */

const DAY = 86_400_000;
const startOfDay = (d) => {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
};
const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/** upcoming | soon | due | overdue | undated — from the date alone (a promise is "overdue" once its day has passed). */
export function agreementState(a, now = new Date(), daysBefore = 2) {
    if (!a.dueDate) return "undated";
    const today = startOfDay(now).getTime();
    const day = startOfDay(a.dueDate).getTime();
    if (day < today) return "overdue";
    if (day === today) return "due";
    return day - today <= daysBefore * DAY ? "soon" : "upcoming";
}

const reminderDays = async () => (await SalesSettings.findById("settings").lean())?.reminderDaysBefore ?? 2;

export const toAgreement = (a, daysBefore = 2) => ({
    id: String(a._id),
    dueDate: a.dueDate ? iso(a.dueDate) : null,
    expectedAmount: a.expectedAmount === null || a.expectedAmount === undefined ? null : priceFromMinor(a.expectedAmount),
    notes: a.notes ?? "",
    status: a.status,
    state: a.status === "active" ? agreementState(a, new Date(), daysBefore) : null,
    paidTowards: priceFromMinor(a.paidTowards ?? 0),
    madeWithPayment: a.madeWithPayment ? String(a.madeWithPayment) : null,
    createdBy: a.createdByName,
    createdAt: a.createdAt,
    closedAt: a.closedAt ?? null,
    closedBy: a.closedByName ?? null,
    closeReason: a.closeReason ?? "",
});

/** Parse a date (YYYY-MM-DD) for an agreement: today or later. */
function parseDue(dueDate) {
    if (!dueDate) return null;
    const d = new Date(`${dueDate}T12:00:00`);
    if (Number.isNaN(d.getTime())) throw badRequest("Enter a valid date", { fields: { "agreement.dueDate": "Invalid date" } });
    if (startOfDay(d) < startOfDay(new Date())) throw badRequest("The next payment date can't be in the past", { fields: { "agreement.dueDate": "In the past" } });
    return d;
}
function parseAmount(v) {
    if (v === undefined || v === null || v === "") return null;
    try {
        const m = priceToMinor(v);
        return m > 0 ? m : null;
    } catch (err) {
        throw badRequest(err.message, { fields: { "agreement.expectedAmount": err.message } });
    }
}

/**
 * Close the customer's active agreement (inside the caller's transaction). With a payment: the
 * payments made while it was active decide kept / partly kept.
 */
async function closeActive(req, customerId, { status, reason = "", payment = null }, session) {
    const a = await PaymentAgreement.findOne({ customer: customerId, status: "active" }).session(session).lean();
    if (!a) return null;
    let next = status;
    let paidTowards = a.paidTowards ?? 0;
    if (payment) {
        paidTowards += payment.amount;
        next = a.expectedAmount && paidTowards < a.expectedAmount ? "partly_kept" : "kept";
    }
    await PaymentAgreement.updateOne({ _id: a._id, status: "active" }, { $set: { status: next, closedAt: new Date(), closedByName: displayName(req.user), closeReason: reason, paidTowards } }, { session });
    return { ...a, status: next, paidTowards };
}

/**
 * Inside a payment's transaction: settle the active promise with this payment and, if asked, record
 * the next one. Returns the new agreement (or null).
 * @param {{ dueDate?: string|null, expectedAmount?: any, notes?: string } | undefined} next
 */
export async function onPaymentInSession(req, customer, payment, next, session) {
    const closed = await closeActive(req, customer._id, { status: "kept", reason: `Payment ${payment.receiptNumber}`, payment }, session);
    const entries = [];
    if (closed) {
        entries.push(
            activity(req, customer._id, "agreement.closed", {
                field: closed.status,
                previousValue: { date: iso(closed.dueDate), amount: closed.expectedAmount === null ? null : priceFromMinor(closed.expectedAmount) },
                newValue: { paid: priceFromMinor(closed.paidTowards) },
                reference: payment.receiptNumber,
            })
        );
    }
    let created = null;
    if (next && (next.dueDate || parseAmount(next.expectedAmount) !== null || String(next.notes ?? "").trim())) {
        [created] = await PaymentAgreement.create(
            [{ customer: customer._id, dueDate: parseDue(next.dueDate), expectedAmount: parseAmount(next.expectedAmount), notes: String(next.notes ?? "").trim(), madeWithPayment: payment._id, createdBy: req.user._id, createdByName: displayName(req.user) }],
            { session }
        );
        entries.push(activity(req, customer._id, "agreement.created", { newValue: { date: iso(created.dueDate), amount: created.expectedAmount === null ? null : priceFromMinor(created.expectedAmount) }, reason: created.notes, reference: payment.receiptNumber }));
    }
    await recordActivity(entries, session);
    return created?.toObject() ?? null;
}

/** Record (or change) the agreement without a payment. The previous one is kept as "replaced". */
export async function setAgreement(req, customerId, input) {
    const customer = await Customer.findById(customerId).lean();
    if (!customer) throw notFound("Customer not found");
    const dueDate = parseDue(input.dueDate);
    const expectedAmount = parseAmount(input.expectedAmount);
    const notes = String(input.notes ?? "").trim();
    if (!dueDate && expectedAmount === null && !notes) throw badRequest("Enter a date, an amount or a note for the agreement", { fields: { "agreement.dueDate": "Required" } });
    const result = await inTransaction(async (session) => {
        const old = await closeActive(req, customer._id, { status: "replaced", reason: "Agreement changed" }, session);
        const [a] = await PaymentAgreement.create([{ customer: customer._id, dueDate, expectedAmount, notes, createdBy: req.user._id, createdByName: displayName(req.user) }], { session });
        await recordActivity(
            activity(req, customer._id, old ? "agreement.changed" : "agreement.created", {
                previousValue: old ? { date: iso(old.dueDate), amount: old.expectedAmount === null ? null : priceFromMinor(old.expectedAmount) } : null,
                newValue: { date: iso(dueDate), amount: expectedAmount === null ? null : priceFromMinor(expectedAmount) },
                reason: notes,
            }),
            session
        );
        return a.toObject();
    });
    await audit(req, "customers.agreement.set", { meta: { customer: String(customer._id), dueDate: iso(dueDate), expectedAmount: expectedAmount === null ? null : priceFromMinor(expectedAmount) } });
    return result;
}

/** Remove the agreement (no date or amount agreed any more). */
export async function cancelAgreement(req, customerId, { reason = "" }) {
    const result = await inTransaction(async (session) => {
        const old = await closeActive(req, customerId, { status: "cancelled", reason }, session);
        if (!old) throw badRequest("This customer has no payment agreement.");
        await recordActivity(activity(req, old.customer, "agreement.cancelled", { previousValue: { date: iso(old.dueDate), amount: old.expectedAmount === null ? null : priceFromMinor(old.expectedAmount) }, reason }), session);
        return old;
    });
    await audit(req, "customers.agreement.cancel", { meta: { customer: String(customerId), reason } });
    return result;
}

export async function listAgreements(customerId) {
    const days = await reminderDays();
    const items = await PaymentAgreement.find({ customer: customerId }).sort({ createdAt: -1, _id: -1 }).limit(100).lean();
    const active = items.find((a) => a.status === "active") ?? null;
    return { active: active ? toAgreement(active, days) : null, history: items.filter((a) => a.status !== "active").map((a) => toAgreement(a, days)), reminderDaysBefore: days };
}

/* ─── Reminders ────────────────────────────────────────────────────────────────────────── */

/** Who is reminded: admins, and employees who can see customer debts. */
async function recipients() {
    const users = await User.find({ status: "active", role: { $in: ["super_admin", "admin", "employee"] } }).select("role permissions").lean();
    return users.filter((u) => permissionsFor(u).includes("customers:debts")).map((u) => u._id);
}

/**
 * One pass of the reminder job: for every ACTIVE agreement that HAS a date —
 *   before the date (within N days): once · on the day: once · after it: once a day until a payment
 *   is registered or the agreement is changed. Agreements without a date never remind.
 */
export async function runAgreementReminders(now = new Date()) {
    const days = await reminderDays();
    const today = startOfDay(now);
    const horizon = new Date(today.getTime() + (days + 1) * DAY);
    const due = await PaymentAgreement.find({ status: "active", dueDate: { $ne: null, $lt: horizon } }).lean();
    if (!due.length) return { sent: 0 };
    const to = await recipients();
    let sent = 0;
    for (const a of due) {
        const state = agreementState(a, now, days);
        const flag = state === "soon" ? "before" : state === "due" ? "due" : state === "overdue" ? "lastOverdue" : null;
        if (!flag) continue;
        const last = a.reminders?.[flag];
        if (flag === "lastOverdue" ? last && last >= today : last) continue;
        // Claim it first so two servers never send the same reminder.
        const claim = await PaymentAgreement.updateOne({ _id: a._id, status: "active", [`reminders.${flag}`]: last ?? null }, { $set: { [`reminders.${flag}`]: now } });
        if (claim.modifiedCount !== 1) continue;
        const c = await Customer.findById(a.customer).select("name balance").lean();
        if (!c) continue;
        const amount = a.expectedAmount ? priceFromMinor(a.expectedAmount) : null;
        const owes = priceFromMinor(Math.max(c.balance ?? 0, 0));
        const date = iso(a.dueDate);
        const title = state === "soon" ? `Payment expected from ${c.name} on ${date}` : state === "due" ? `${c.name} is due to pay today` : `${c.name}'s promised payment is overdue (${date})`;
        const body = `${amount !== null ? `Promised: ${amount}. ` : ""}Owes ${owes}.${a.notes ? ` Note: ${a.notes}` : ""}`;
        for (const userId of to) {
            await notify(userId, { category: "payment-reminders", title, body, link: `/customers/${c._id}?tab=upcoming`, level: state === "overdue" ? "warning" : "info" }).catch((err) => logger.warn("Payment reminder failed", { err }));
        }
        sent++;
    }
    return { sent };
}

/** Check hourly while the server runs. */
export function startReminderScheduler() {
    const tick = () => runAgreementReminders().catch((err) => logger.error("Payment reminders failed", { err }));
    setTimeout(tick, 30_000).unref();
    setInterval(tick, 3_600_000).unref();
}

