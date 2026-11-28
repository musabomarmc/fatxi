import { AppError, badRequest, conflict, notFound } from "../../../utils/AppError.js";
import { audit } from "../../../services/audit.service.js";
import { priceFromMinor, priceToMinor } from "../../products/lib/money.js";
import { displayName, ensureCounter, inTransaction, nextSequence } from "../../products/services/common.js";
import { Customer, LedgerEntry, Payment, Sale } from "../models.js";
import { guardSystemCustomer, isWalkingCustomer } from "./system.js";
import { addToWallet, takeFromWallet } from "./wallet.service.js";
import { paymentStatus } from "./sales.service.js";
import { activity, recordActivity } from "./rules.service.js";
import { onPaymentInSession } from "./agreements.service.js";

/**
 * Receiving money from a customer, in ONE transaction:
 *   - pays the invoices the employee chose (up to what each still owes),
 *   - then the oldest open invoices,
 *   - anything left over becomes STORE CREDIT (used automatically on the next purchase).
 * The receipt, the invoice updates, the ledger entry and the customer's totals commit together.
 */

const toMinor = (v, field) => {
    try {
        return priceToMinor(v);
    } catch (err) {
        throw badRequest(err.message, { fields: { [field]: err.message } });
    }
};

/** @param {object} input { customerId, amount, method, paidAt?, reference?, notes?, allocations?: [{ saleId, amount }], idempotencyKey? } */
export async function receivePayment(req, input) {
    const amount = toMinor(input.amount, "amount");
    if (amount <= 0) throw badRequest("Enter the amount received", { fields: { amount: "Must be more than 0" } });
    const requested = (input.allocations ?? []).map((a, i) => ({ saleId: String(a.saleId), amount: toMinor(a.amount, `allocations.${i}.amount`) })).filter((a) => a.amount > 0);
    if (requested.reduce((s, a) => s + a.amount, 0) > amount) throw badRequest("The invoice amounts add up to more than the amount received", { fields: { amount: "Less than the invoice amounts" } });
    const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
    if (paidAt.getTime() > Date.now() + 60_000) throw badRequest("The payment date can't be in the future", { fields: { paidAt: "In the future" } });

    if (input.idempotencyKey) {
        const prior = await Payment.findOne({ receivedBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
        if (prior) return { payment: prior, replayed: true };
    }
    const customer = await Customer.findById(input.customerId).lean();
    if (!customer) throw notFound("Customer not found");
    guardSystemCustomer(customer, "payment");
    await ensureCounter("receipt");

    const { payment, replayed } = await inTransaction(async (session) => {
        const fresh = await Customer.findById(customer._id).session(session).lean();
        const open = await Sale.find({ customer: fresh._id, balanceDue: { $gt: 0 } }).sort({ createdAt: 1, _id: 1 }).session(session).lean();
        const byId = new Map(open.map((s) => [String(s._id), s]));

        // Allocation plan: chosen invoices first, then oldest first, rest → the customer's wallet.
        const take = new Map();
        for (const r of requested) {
            const sale = byId.get(r.saleId);
            if (!sale) throw badRequest("One of the chosen invoices isn't an open invoice of this customer", { fields: { allocations: "Invalid invoice" } });
            const already = take.get(r.saleId) ?? 0;
            if (already + r.amount > sale.balanceDue) throw badRequest(`Invoice ${sale.invoiceNumber} only has ${priceFromMinor(sale.balanceDue)} left to pay`, { fields: { allocations: `At most ${priceFromMinor(sale.balanceDue)} on ${sale.invoiceNumber}` } });
            take.set(r.saleId, already + r.amount);
        }
        let left = amount - [...take.values()].reduce((s, v) => s + v, 0);
        for (const sale of open) {
            if (left <= 0) break;
            const room = sale.balanceDue - (take.get(String(sale._id)) ?? 0);
            if (room <= 0) continue;
            const t = Math.min(room, left);
            take.set(String(sale._id), (take.get(String(sale._id)) ?? 0) + t);
            left -= t;
        }
        const creditAdded = left;

        const allocations = [];
        for (const sale of open) {
            const a = take.get(String(sale._id));
            if (!a) continue;
            const amountPaid = sale.amountPaid + a;
            const balanceDue = sale.balanceDue - a;
            const r = await Sale.updateOne({ _id: sale._id, balanceDue: sale.balanceDue }, { $set: { amountPaid, balanceDue, status: paymentStatus({ ...sale, amountPaid }) } }, { session });
            if (r.matchedCount !== 1) throw new AppError(409, "BALANCE_CHANGED", "This customer's balance changed while saving. Please try again.");
            allocations.push({ sale: sale._id, invoiceNumber: sale.invoiceNumber, amount: a });
        }

        const receiptNumber = `RCT-${String(await nextSequence("receipt", session)).padStart(6, "0")}`;
        const actorName = displayName(req.user);
        const [p] = await Payment.create(
            [
                {
                    receiptNumber,
                    customer: fresh._id,
                    customerName: fresh.name,
                    source: "payment",
                    amount,
                    method: input.method,
                    paidAt,
                    reference: input.reference ?? "",
                    notes: input.notes ?? "",
                    allocations,
                    creditAdded,
                    receivedBy: req.user._id,
                    receivedByName: actorName,
                    idempotencyKey: input.idempotencyKey ?? null,
                    balanceAfter: fresh.balance - (amount - creditAdded),
                },
            ],
            { session }
        );
        const applied = amount - creditAdded; // what paid invoices (the rest is wallet money)
        const balanceAfter = fresh.balance - applied;
        // The promise this payment settles is closed; a new one (next date / amount) is optional.
        const next = await onPaymentInSession(req, fresh, p, input.agreement, session);
        if (next) {
            await Payment.updateOne({ _id: p._id }, { $set: { agreement: next._id, nextPaymentDate: next.dueDate, nextPaymentAmount: next.expectedAmount } }, { session });
            Object.assign(p, { agreement: next._id, nextPaymentDate: next.dueDate, nextPaymentAmount: next.expectedAmount });
        }
        if (applied > 0) await LedgerEntry.create(
            [
                {
                    customer: fresh._id,
                    type: "PAYMENT",
                    amount: -applied,
                    balanceAfter,
                    payment: p._id,
                    reference: receiptNumber,
                    description: [allocations.length ? `Paid ${allocations.map((a) => a.invoiceNumber).join(", ")}` : "", creditAdded ? `wallet +${priceFromMinor(creditAdded)}` : ""].filter(Boolean).join(" · ") || "Payment",
                    actor: req.user._id,
                    actorName,
                },
            ],
            { session }
        );
        await Customer.updateOne({ _id: fresh._id }, { $inc: { balance: -applied, totalPaid: amount }, $set: { lastPaymentAt: new Date() } }, { session });
        // Money beyond what is owed is never lost: it becomes the customer's wallet balance.
        if (creditAdded > 0) {
            const last = allocations.at(-1);
            await addToWallet(req, fresh, creditAdded, session, { type: allocations.length ? "OVERPAYMENT" : "DEPOSIT", payment: p._id, receiptNumber, sale: last?.sale ?? null, invoiceNumber: allocations.map((a) => a.invoiceNumber).join(", "), method: input.method, reference: input.reference ?? "", reason: input.notes ?? "" });
        }
        await recordActivity(
            activity(req, fresh._id, "payment.received", {
                previousValue: { balance: priceFromMinor(fresh.balance) },
                newValue: { amount: priceFromMinor(amount), method: input.method, balance: priceFromMinor(balanceAfter), invoices: allocations.map((a) => a.invoiceNumber), wallet: priceFromMinor(creditAdded) },
                reason: input.notes ?? "",
                reference: receiptNumber,
            }),
            session
        );
        return { payment: p.toObject(), replayed: false };
    }).catch(async (err) => {
        // Two identical requests at once: the second hits the unique key and gets the first one's receipt.
        if (err?.code === 11000 && input.idempotencyKey) {
            const prior = await Payment.findOne({ receivedBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
            if (prior) return { payment: prior, replayed: true };
        }
        throw err;
    });
    if (replayed) return { payment, replayed };
    await audit(req, "payments.receive", { meta: { payment: String(payment._id), receipt: payment.receiptNumber, customer: String(customer._id), amount: priceFromMinor(payment.amount) } });
    return { payment };
}

/**
 * Reverse a payment (a mistake, a bounced transfer…): a NEW ledger entry adds the amount back to the
 * customer's debt and the invoices it paid reopen. The original receipt stays, marked reversed with the
 * reason and who did it. A payment can be reversed only once. If store credit it created was already
 * used on a later purchase, the reversal is refused (the books would no longer balance).
 */
export async function reversePayment(req, paymentId, reason) {
    const original = await Payment.findById(paymentId).lean();
    if (!original) throw notFound("Payment not found");
    if (original.reversedAt) throw conflict("This payment was already reversed.");
    if (!original.customer || isWalkingCustomer(await Customer.findById(original.customer).select("systemKey").lean())) throw badRequest("A walk-in cash sale has no customer account to put the amount back on.");

    const result = await inTransaction(async (session) => {
        const p = await Payment.findById(paymentId).session(session).lean();
        if (p.reversedAt) throw conflict("This payment was already reversed.");
        const customer = await Customer.findById(p.customer).session(session).lean();
        const availableCredit = Math.max(customer.wallet ?? 0, 0);
        if (p.creditAdded > availableCredit) {
            throw new AppError(409, "CREDIT_USED", `This payment put ${priceFromMinor(p.creditAdded)} into the wallet, but only ${priceFromMinor(availableCredit)} is left — the rest was already used or refunded. It can't be reversed.`);
        }
        const applied = p.amount - (p.creditAdded ?? 0); // the part that paid invoices
        for (const a of p.allocations) {
            const sale = await Sale.findById(a.sale).session(session).lean();
            if (sale.returnedAmount > 0) throw new AppError(409, "SALE_HAS_RETURNS", `Invoice ${sale.invoiceNumber} has returned goods, so this payment can't be reversed. Record the correction as a return or refund instead.`);
            const amountPaid = sale.amountPaid - a.amount;
            await Sale.updateOne({ _id: sale._id, amountPaid: sale.amountPaid }, { $set: { amountPaid, balanceDue: sale.balanceDue + a.amount, status: paymentStatus({ ...sale, amountPaid }) } }, { session });
        }
        const actorName = displayName(req.user);
        if (applied > 0) await LedgerEntry.create(
            [
                {
                    customer: customer._id,
                    type: "PAYMENT_REVERSAL",
                    amount: applied,
                    balanceAfter: customer.balance + applied,
                    payment: p._id,
                    reference: p.receiptNumber,
                    description: `Reversed ${p.receiptNumber}: ${reason}`,
                    actor: req.user._id,
                    actorName,
                },
            ],
            { session }
        );
        const r = await Payment.updateOne({ _id: p._id, reversedAt: null }, { $set: { reversedAt: new Date(), reversedBy: req.user._id, reversedByName: actorName, reversalReason: reason } }, { session });
        if (r.modifiedCount !== 1) throw conflict("This payment was already reversed.");
        await Customer.updateOne({ _id: customer._id }, { $inc: { balance: applied, totalPaid: -p.amount } }, { session });
        if (p.creditAdded > 0) await takeFromWallet(req, customer, p.creditAdded, session, { type: "REVERSAL", payment: p._id, receiptNumber: p.receiptNumber, reason });
        await recordActivity(activity(req, customer._id, "payment.reversed", { previousValue: { balance: priceFromMinor(customer.balance) }, newValue: { amount: priceFromMinor(p.amount), balance: priceFromMinor(customer.balance + applied) }, reason, reference: p.receiptNumber }), session);
        return Payment.findById(p._id).session(session).lean();
    }).catch((err) => {
        if (err?.code === 11000) throw conflict("This payment was already reversed.");
        throw err;
    });
    await audit(req, "payments.reverse", { meta: { payment: String(result._id), receipt: result.receiptNumber, amount: priceFromMinor(result.amount), reason } });
    return result;
}
