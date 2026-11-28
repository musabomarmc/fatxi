import { AppError, badRequest, notFound } from "../../../utils/AppError.js";
import { audit } from "../../../services/audit.service.js";
import { priceFromMinor, priceToMinor } from "../../products/lib/money.js";
import { displayName, ensureCounter, inTransaction, nextSequence } from "../../products/services/common.js";
import { Customer, LedgerEntry, Payment, Sale, WalletTransaction } from "../models.js";
import { guardSystemCustomer } from "./system.js";
import { activity, recordActivity } from "./rules.service.js";
import { paymentStatus } from "./sales.service.js";

/*
 * Customer wallet (advance balance).
 *
 * The wallet is separate from debt: `Customer.wallet` holds money the customer has with the store,
 * `Customer.balance` holds what they owe. Money moves between them only when the wallet is USED to
 * pay an invoice. Every change is one append-only wallet transaction with the balance after it and
 * the invoice / receipt / return it came from.
 *
 * Never spent twice: money leaves the wallet with a single conditional update
 * (`wallet >= amount`), so two requests can't both use the same balance.
 * Not revenue: a deposit is money received (it shows in the cash register) but it is not a sale —
 * revenue is only ever counted from invoices.
 */

const toMinor = (v, field) => {
    try {
        return priceToMinor(v);
    } catch (err) {
        throw badRequest(err.message, { fields: { [field]: err.message } });
    }
};

/** Add to the wallet (inside the caller's transaction). Returns the transaction. */
export async function addToWallet(req, customer, amount, session, refs = {}) {
    if (!(amount > 0)) return null;
    const after = await Customer.findOneAndUpdate({ _id: customer._id }, { $inc: { wallet: amount } }, { session, returnDocument: "after" }).lean();
    const [tx] = await WalletTransaction.create([{ customer: customer._id, customerName: after.name, amount, balanceAfter: after.wallet, actor: req.user._id, actorName: displayName(req.user), ...refs }], { session });
    return tx;
}

/** Take from the wallet (inside the caller's transaction) — refused if the balance isn't there any more. */
export async function takeFromWallet(req, customer, amount, session, refs = {}) {
    if (!(amount > 0)) return null;
    const after = await Customer.findOneAndUpdate({ _id: customer._id, wallet: { $gte: amount } }, { $inc: { wallet: -amount } }, { session, returnDocument: "after" }).lean();
    if (!after) {
        const now = await Customer.findById(customer._id).session(session).select("wallet").lean();
        throw new AppError(409, "WALLET_TOO_LOW", `The wallet only has ${priceFromMinor(now?.wallet ?? 0)} — it may have just been used. Reload and try again.`, { available: priceFromMinor(now?.wallet ?? 0) });
    }
    const [tx] = await WalletTransaction.create([{ customer: customer._id, customerName: after.name, amount: -amount, balanceAfter: after.wallet, actor: req.user._id, actorName: displayName(req.user), ...refs }], { session });
    return tx;
}

async function loadCustomer(customerId) {
    const c = await Customer.findById(customerId).lean();
    if (!c) throw notFound("Customer not found");
    guardSystemCustomer(c, "payment");
    return c;
}

const replay = async (req, key) => (key ? WalletTransaction.findOne({ actor: req.user._id, idempotencyKey: key }).lean() : null);

/**
 * Money given in advance. Debts come first: if the customer still owes, the money pays their open
 * invoices (oldest first) as a normal payment and only what is left goes into the Customer Wallet.
 * With nothing owed it is a DEPOSIT: a receipt (so the cash register sees it), never a sale.
 */
export async function depositToWallet(req, customerId, input) {
    const amount = toMinor(input.amount, "amount");
    if (amount <= 0) throw badRequest("Enter the amount received", { fields: { amount: "Must be more than 0" } });
    const prior = await replay(req, input.idempotencyKey);
    if (prior) return { transaction: prior, replayed: true };
    const customer = await loadCustomer(customerId);
    if (await Sale.exists({ customer: customer._id, balanceDue: { $gt: 0 } })) {
        const { receivePayment } = await import("./payments.service.js");
        const r = await receivePayment(req, { customerId: String(customer._id), amount: input.amount, method: input.method, reference: input.reference, notes: input.notes || "Advance payment (paid open debts first)", idempotencyKey: input.idempotencyKey });
        const tx = await WalletTransaction.findOne({ payment: r.payment._id }).lean();
        return { transaction: tx, payment: r.payment, paidDebts: r.payment.allocations.map((a) => a.invoiceNumber), replayed: r.replayed };
    }
    await ensureCounter("receipt");
    const result = await inTransaction(async (session) => {
        const receiptNumber = `RCT-${String(await nextSequence("receipt", session)).padStart(6, "0")}`;
        const [p] = await Payment.create(
            [
                {
                    receiptNumber,
                    customer: customer._id,
                    customerName: customer.name,
                    source: "deposit",
                    amount,
                    method: input.method,
                    paidAt: new Date(),
                    reference: input.reference ?? "",
                    notes: input.notes || "Advance payment into the wallet",
                    allocations: [],
                    creditAdded: amount,
                    balanceAfter: customer.balance,
                    receivedBy: req.user._id,
                    receivedByName: displayName(req.user),
                },
            ],
            { session }
        );
        const tx = await addToWallet(req, customer, amount, session, { type: "DEPOSIT", payment: p._id, receiptNumber, method: input.method, reference: input.reference ?? "", reason: input.notes ?? "", idempotencyKey: input.idempotencyKey ?? null });
        await Customer.updateOne({ _id: customer._id }, { $inc: { totalPaid: amount }, $set: { lastPaymentAt: new Date() } }, { session });
        await recordActivity(activity(req, customer._id, "wallet.deposit", { newValue: { amount: priceFromMinor(amount), wallet: priceFromMinor(tx.balanceAfter) }, reason: input.notes ?? "", reference: receiptNumber }), session);
        return { transaction: tx.toObject(), payment: p.toObject() };
    });
    await audit(req, "wallet.deposit", { meta: { customer: String(customer._id), amount: priceFromMinor(amount), receipt: result.payment.receiptNumber } });
    return result;
}

/** Use wallet money on open invoices (chosen ones, or oldest first). Partial use is fine. */
export async function payFromWallet(req, customerId, input) {
    const customer = await loadCustomer(customerId);
    const requested = (input.allocations ?? []).map((a, i) => ({ saleId: String(a.saleId), amount: toMinor(a.amount, `allocations.${i}.amount`) })).filter((a) => a.amount > 0);
    const limit = input.amount !== undefined && input.amount !== null && input.amount !== "" ? toMinor(input.amount, "amount") : null;
    const result = await inTransaction(async (session) => {
        const fresh = await Customer.findById(customer._id).session(session).lean();
        const open = await Sale.find({ customer: fresh._id, balanceDue: { $gt: 0 } }).sort({ createdAt: 1, _id: 1 }).session(session).lean();
        const byId = new Map(open.map((s) => [String(s._id), s]));
        const take = new Map();
        if (requested.length) {
            for (const r of requested) {
                const sale = byId.get(r.saleId);
                if (!sale) throw badRequest("One of the chosen invoices isn't an open invoice of this customer", { fields: { allocations: "Invalid invoice" } });
                if (r.amount > sale.balanceDue) throw badRequest(`Invoice ${sale.invoiceNumber} only has ${priceFromMinor(sale.balanceDue)} left to pay`, { fields: { allocations: `At most ${priceFromMinor(sale.balanceDue)}` } });
                take.set(r.saleId, r.amount);
            }
        } else {
            let left = Math.min(limit ?? fresh.wallet, fresh.wallet);
            for (const sale of open) {
                if (left <= 0) break;
                const t = Math.min(sale.balanceDue, left);
                take.set(String(sale._id), t);
                left -= t;
            }
        }
        const total = [...take.values()].reduce((s, v) => s + v, 0);
        if (total <= 0) throw badRequest(open.length ? "There is nothing in the wallet to use." : "This customer has no open invoices to pay.");
        if (total > fresh.wallet) throw new AppError(409, "WALLET_TOO_LOW", `The wallet only has ${priceFromMinor(fresh.wallet)}.`, { available: priceFromMinor(fresh.wallet) });

        const actorName = displayName(req.user);
        let running = fresh.balance;
        const used = [];
        for (const sale of open) {
            const a = take.get(String(sale._id));
            if (!a) continue;
            const next = { ...sale, amountPaid: sale.amountPaid + a, balanceDue: sale.balanceDue - a, creditApplied: (sale.creditApplied ?? 0) + a };
            const r = await Sale.updateOne({ _id: sale._id, balanceDue: sale.balanceDue }, { $set: { amountPaid: next.amountPaid, balanceDue: next.balanceDue, creditApplied: next.creditApplied, status: paymentStatus(next), ...(next.balanceDue <= 0 ? { dueDate: null } : {}) } }, { session });
            if (r.matchedCount !== 1) throw new AppError(409, "BALANCE_CHANGED", "This customer's invoices changed while saving. Please try again.");
            await takeFromWallet(req, fresh, a, session, { type: "PURCHASE", sale: sale._id, invoiceNumber: sale.invoiceNumber, reason: input.notes ?? "" });
            running -= a;
            await LedgerEntry.create([{ customer: fresh._id, type: "WALLET_PAYMENT", amount: -a, balanceAfter: running, sale: sale._id, reference: sale.invoiceNumber, description: `Paid ${sale.invoiceNumber} from the wallet`, actor: req.user._id, actorName }], { session });
            used.push({ invoiceNumber: sale.invoiceNumber, amount: priceFromMinor(a) });
        }
        await Customer.updateOne({ _id: fresh._id }, { $inc: { balance: -total } }, { session }); // not new money: totalPaid already has it
        await recordActivity(activity(req, fresh._id, "wallet.used", { newValue: { amount: priceFromMinor(total), invoices: used.map((u) => u.invoiceNumber) }, reason: input.notes ?? "" }), session);
        return { used, total: priceFromMinor(total) };
    });
    await audit(req, "wallet.pay", { meta: { customer: String(customer._id), amount: result.total, invoices: result.used.map((u) => u.invoiceNumber) } });
    return result;
}

/** Give unused wallet money back to the customer (cash or another method). */
export async function refundFromWallet(req, customerId, input) {
    const amount = toMinor(input.amount, "amount");
    if (amount <= 0) throw badRequest("Enter the amount to refund", { fields: { amount: "Must be more than 0" } });
    if (String(input.reason ?? "").trim().length < 3) throw badRequest("Give a reason", { fields: { reason: "Required" } });
    const prior = await replay(req, input.idempotencyKey);
    if (prior) return { transaction: prior, replayed: true };
    const customer = await loadCustomer(customerId);
    const tx = await inTransaction(async (session) => {
        await Customer.updateOne({ _id: customer._id }, { $inc: { totalPaid: -amount } }, { session });
        const t = await takeFromWallet(req, customer, amount, session, { type: "REFUND", method: input.method, cashOut: input.method === "cash" ? amount : 0, reference: input.reference ?? "", reason: input.reason, idempotencyKey: input.idempotencyKey ?? null });
        await recordActivity(activity(req, customer._id, "wallet.refund", { newValue: { amount: priceFromMinor(amount), method: input.method, wallet: priceFromMinor(t.balanceAfter) }, reason: input.reason }), session);
        return t.toObject();
    });
    await audit(req, "wallet.refund", { meta: { customer: String(customer._id), amount: priceFromMinor(amount), method: input.method, reason: input.reason } });
    return { transaction: tx };
}

/** Authorised correction (+ adds, − takes), always with a reason. */
export async function adjustWallet(req, customerId, input) {
    const raw = Number(input.amount);
    if (!Number.isFinite(raw) || raw === 0) throw badRequest("Enter the amount to add (+) or take (−)", { fields: { amount: "Not zero" } });
    const amount = toMinor(Math.abs(raw), "amount");
    if (String(input.reason ?? "").trim().length < 3) throw badRequest("Give a reason", { fields: { reason: "Required" } });
    const customer = await loadCustomer(customerId);
    const tx = await inTransaction(async (session) => {
        const refs = { type: "ADJUSTMENT", reason: input.reason };
        const t = raw > 0 ? await addToWallet(req, customer, amount, session, refs) : await takeFromWallet(req, customer, amount, session, refs);
        await recordActivity(activity(req, customer._id, "wallet.adjusted", { newValue: { amount: priceFromMinor(raw > 0 ? amount : -amount), wallet: priceFromMinor(t.balanceAfter) }, reason: input.reason }), session);
        return t.toObject();
    });
    await audit(req, "wallet.adjust", { meta: { customer: String(customer._id), amount: raw, reason: input.reason } });
    return { transaction: tx };
}

/**
 * Use the wallet on the customer's open invoices, oldest first (inside the caller's transaction) —
 * so wallet money never sits unused while the customer owes. Returns what was used.
 */
export async function applyWalletToDebts(req, customerId, session, { exclude = null } = {}) {
    const c = await Customer.findById(customerId).session(session).lean();
    let left = c?.wallet ?? 0;
    if (left <= 0) return 0;
    const open = await Sale.find({ customer: c._id, balanceDue: { $gt: 0 }, ...(exclude ? { _id: { $ne: exclude } } : {}) }).sort({ createdAt: 1, _id: 1 }).session(session).lean();
    const actorName = displayName(req.user);
    let running = c.balance;
    let used = 0;
    for (const sale of open) {
        if (left <= 0) break;
        const a = Math.min(sale.balanceDue, left);
        const next = { ...sale, amountPaid: sale.amountPaid + a, balanceDue: sale.balanceDue - a, creditApplied: (sale.creditApplied ?? 0) + a };
        const r = await Sale.updateOne({ _id: sale._id, balanceDue: sale.balanceDue }, { $set: { amountPaid: next.amountPaid, balanceDue: next.balanceDue, creditApplied: next.creditApplied, status: paymentStatus(next), ...(next.balanceDue <= 0 ? { dueDate: null } : {}) } }, { session });
        if (r.matchedCount !== 1) throw new AppError(409, "BALANCE_CHANGED", "This customer's invoices changed while saving. Please try again.");
        await takeFromWallet(req, c, a, session, { type: "PURCHASE", sale: sale._id, invoiceNumber: sale.invoiceNumber, reason: "Used automatically on an open debt" });
        running -= a;
        await LedgerEntry.create([{ customer: c._id, type: "WALLET_PAYMENT", amount: -a, balanceAfter: running, sale: sale._id, reference: sale.invoiceNumber, description: `Paid ${sale.invoiceNumber} from the wallet`, actor: req.user._id, actorName }], { session });
        used += a;
        left -= a;
    }
    if (used) await Customer.updateOne({ _id: c._id }, { $inc: { balance: -used } }, { session });
    return used;
}

export const toWalletTx = (t) => ({
    id: String(t._id),
    type: t.type,
    amount: priceFromMinor(t.amount),
    balanceAfter: priceFromMinor(t.balanceAfter),
    sale: t.sale ? String(t.sale) : null,
    invoiceNumber: t.invoiceNumber || "",
    payment: t.payment ? String(t.payment) : null,
    receiptNumber: t.receiptNumber || "",
    returnNumber: t.returnNumber || "",
    method: t.method ?? null,
    reference: t.reference ?? "",
    reason: t.reason ?? "",
    actor: { id: String(t.actor), name: t.actorName },
    createdAt: t.createdAt,
});

export async function walletOf(customerId, { page = 1, limit = 25 } = {}) {
    const c = await Customer.findById(customerId).select("wallet name").lean();
    if (!c) throw notFound("Customer not found");
    const [items, total, sums] = await Promise.all([
        WalletTransaction.find({ customer: c._id }).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        WalletTransaction.countDocuments({ customer: c._id }),
        WalletTransaction.aggregate([{ $match: { customer: c._id } }, { $group: { _id: null, in: { $sum: { $cond: [{ $gt: ["$amount", 0] }, "$amount", 0] } }, out: { $sum: { $cond: [{ $lt: ["$amount", 0] }, "$amount", 0] } } } }]),
    ]);
    return {
        balance: priceFromMinor(c.wallet ?? 0),
        totalIn: priceFromMinor(sums[0]?.in ?? 0),
        totalOut: priceFromMinor(-(sums[0]?.out ?? 0)),
        items: items.map(toWalletTx),
        total,
        page,
        pages: Math.max(1, Math.ceil(total / limit)),
    };
}
