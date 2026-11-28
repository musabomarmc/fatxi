import mongoose from "mongoose";
import { can } from "../../config/permissions.js";
import { audit } from "../../services/audit.service.js";
import { AppError, badRequest, conflict, notFound } from "../../utils/AppError.js";
import { priceFromMinor, priceToMinor } from "../products/lib/money.js";
import { normalizeName, similarity } from "../products/lib/names.js";
import { displayName, ensureCounter, escapeRegex, inTransaction, nextSequence } from "../products/services/common.js";
import { planOperation, prepareStockIn, receiveStockInSession, returnPurchaseStockInSession, validateStockIn } from "../products/services/inventory.service.js";
import { Purchase, PurchaseReturn, Supplier, SupplierLedger, SupplierPayment } from "./models.js";
import { guardSystemSupplier, isUnknownSupplier } from "./system.js";

/**
 * Suppliers & purchases.
 *   createPurchase  — ONE transaction: every line received into stock as a new batch (cost, expiry,
 *                     supplier), the purchase invoice, money paid now, supplier ledger + totals.
 *   paySupplier     — pays chosen purchase invoices, then the oldest; any excess becomes an advance
 *                     used automatically on the next purchase.
 *   reverseSupplierPayment — controlled correction with a reason, once.
 */

const m = (v) => priceFromMinor(v ?? 0);
const id = (v) => (v ? String(v._id ?? v) : null);
const toMinor = (v, field) => {
    try {
        return priceToMinor(v ?? 0);
    } catch (err) {
        throw badRequest(err.message, { fields: { [field]: err.message } });
    }
};
export const statusOf = (total, paid) => (paid >= total ? "paid" : paid > 0 ? "partial" : "unpaid");
const phoneDigits = (p) => String(p ?? "").replace(/\D/g, "");

/* ─── Suppliers ────────────────────────────────────────────────────────────────────────── */

export async function findSimilarSuppliers({ name, phone }, { excludeId = null } = {}) {
    const normalized = normalizeName(name);
    const digits = phoneDigits(phone);
    const or = [];
    if (digits.length >= 6) or.push({ phoneDigits: digits });
    if (normalized) or.push({ normalizedName: { $regex: `^${escapeRegex(normalized.slice(0, 3))}` } });
    if (!or.length) return [];
    const rows = await Supplier.find({ ...(excludeId ? { _id: { $ne: excludeId } } : {}), $or: or }).limit(200).lean();
    return rows
        .map((s) => ({ id: String(s._id), name: s.name, phone: s.phone, samePhone: digits.length >= 6 && s.phoneDigits === digits, score: normalized ? similarity(normalized, s.normalizedName) : 0 }))
        .filter((s) => s.samePhone || s.score >= 0.85)
        .slice(0, 5);
}

export async function createSupplier(req, input) {
    const name = String(input.name).trim().replace(/\s+/g, " ");
    const similar = await findSimilarSuppliers({ name, phone: input.phone });
    if (similar.length && !input.confirmDuplicate) throw new AppError(409, "SIMILAR_SUPPLIERS", "A supplier with a similar name or the same phone already exists.", { similar });
    const s = await Supplier.create({ name, normalizedName: normalizeName(name), phone: input.phone ?? "", phoneDigits: phoneDigits(input.phone), address: input.address ?? "", notes: input.notes ?? "", createdBy: req.user._id, createdByName: displayName(req.user) });
    await audit(req, "suppliers.create", { meta: { supplier: String(s._id), name } });
    return s;
}

export async function updateSupplier(req, supplierId, input) {
    const s = await Supplier.findById(supplierId);
    if (!s) throw notFound("Supplier not found");
    const before = { name: s.name, phone: s.phone, address: s.address, notes: s.notes };
    if (input.name !== undefined && input.name.trim().replace(/\s+/g, " ") !== s.name) guardSystemSupplier(s, "rename");
    if (input.name !== undefined) {
        s.name = input.name.trim().replace(/\s+/g, " ");
        s.normalizedName = normalizeName(s.name);
    }
    if (input.phone !== undefined) {
        s.phone = input.phone;
        s.phoneDigits = phoneDigits(input.phone);
    }
    if (input.address !== undefined) s.address = input.address;
    if (input.notes !== undefined) s.notes = input.notes;
    await s.save();
    await audit(req, "suppliers.update", { meta: { supplier: String(s._id), before, after: { name: s.name, phone: s.phone, address: s.address, notes: s.notes } } });
    return s;
}

/* ─── Purchases ────────────────────────────────────────────────────────────────────────── */

/**
 * @param {object} input { supplierId, items: [{ productId, levelId, quantity, unitCost, expiresAt? }], discount?,
 *                         amountPaid, paymentMethod?, supplierInvoice?, dueDate?, notes?, idempotencyKey? }
 */
export async function createPurchase(req, input, { defaultDueDays = 30 } = {}) {
    if (input.idempotencyKey) {
        const prior = await Purchase.findOne({ createdBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
        if (prior) return { purchase: prior, replayed: true };
    }
    const supplier = await Supplier.findById(input.supplierId).lean();
    if (!supplier) throw notFound("Supplier not found");
    if (supplier.isArchived) throw badRequest("This supplier is archived.");

    const lines = [];
    let subtotal = 0;
    for (const [i, item] of input.items.entries()) {
        const plan = await planOperation({ productId: item.productId, levelId: item.levelId, quantity: item.quantity });
        const unitCost = toMinor(item.unitCost, `items.${i}.unitCost`);
        const lineTotal = unitCost * item.quantity;
        lines.push({ plan, item, unitCost, lineTotal });
        subtotal += lineTotal;
    }
    const discount = toMinor(input.discount, "discount");
    if (discount > subtotal) throw badRequest("The discount can't be more than the purchase amount", { fields: { discount: "Too large" } });
    const total = subtotal - discount;
    const paid = toMinor(input.amountPaid, "amountPaid");

    // Each line's stock is valued at what the store really paid for it (its share of any discount).
    const prepared = lines.map((l, i) => {
        const value = subtotal ? Math.round((l.lineTotal * total) / subtotal) : 0;
        try {
            return validateStockIn(l.plan, { type: "PURCHASE", quantity: l.item.quantity, totalCost: String(priceFromMinor(value)), expiresAt: l.item.expiresAt });
        } catch (err) {
            if (err.details?.fields) err.details.fields = Object.fromEntries(Object.entries(err.details.fields).map(([k, v]) => [`items.${i}.${k}`, v]));
            throw err;
        }
    });
    const warehouses = new Map();
    for (const l of lines) warehouses.set(String(l.plan.product._id), await prepareStockIn(l.plan.product._id));
    await ensureCounter("purchase");
    await ensureCounter("supplier-payment");

    const result = await inTransaction(async (session) => {
        const fresh = await Supplier.findById(supplier._id).session(session).lean();
        const advanceApplied = Math.min(Math.max(-fresh.balance, 0), total);
        const dueNow = total - advanceApplied;
        if (paid > dueNow) throw badRequest(`The amount paid is more than the amount due (${m(dueNow)}).`, { fields: { amountPaid: `At most ${m(dueNow)}` } });
        const balanceDue = dueNow - paid;
        if (balanceDue > 0 && !can(req.user, "purchases:credit")) throw new AppError(403, "FORBIDDEN", "You can only record fully paid purchases. Ask an administrator for permission to buy on credit.", { missing: ["purchases:credit"] });

        const purchaseNumber = `PUR-${String(await nextSequence("purchase", session)).padStart(6, "0")}`;
        const purchaseId = new mongoose.Types.ObjectId();
        const items = [];
        for (const [i, l] of lines.entries()) {
            const movement = await receiveStockInSession(
                req,
                l.plan,
                { type: "PURCHASE", quantity: l.item.quantity, supplierName: (isUnknownSupplier(fresh) && String(input.contact?.name ?? "").trim()) || fresh.name, supplierId: fresh._id, referenceNumber: purchaseNumber, notes: input.supplierInvoice ? `Supplier invoice ${input.supplierInvoice}` : "" },
                session,
                warehouses.get(String(l.plan.product._id)),
                prepared[i]
            );
            items.push({
                product: l.plan.product._id,
                productName: l.plan.product.productName,
                levelId: l.plan.level._id,
                levelName: l.plan.level.levelName,
                conversionToBaseUnit: l.plan.level.conversionToBaseUnit,
                quantity: l.item.quantity,
                quantityBase: l.plan.quantityBase,
                unitCost: l.unitCost,
                lineTotal: l.lineTotal,
                expiresAt: prepared[i].expiresAt,
                batchNumber: movement.allocations[0]?.batchNumber ?? "",
                movement: movement._id,
            });
        }
        const amountPaid = paid + advanceApplied;
        const [purchase] = await Purchase.create(
            [
                {
                    _id: purchaseId,
                    purchaseNumber,
                    supplier: fresh._id,
                    supplierName: fresh.name,
                    supplierInvoice: input.supplierInvoice ?? "",
                    contactName: isUnknownSupplier(fresh) ? String(input.contact?.name ?? "").trim().replace(/\s+/g, " ") : "",
                    contactPhone: isUnknownSupplier(fresh) ? String(input.contact?.phone ?? "").trim() : "",
                    items,
                    subtotal,
                    discount,
                    total,
                    paidAtPurchase: paid,
                    advanceApplied,
                    amountPaid,
                    balanceDue,
                    status: statusOf(total, amountPaid),
                    dueDate: balanceDue > 0 ? (input.dueDate ? new Date(input.dueDate) : defaultDueDays > 0 ? new Date(Date.now() + defaultDueDays * 86_400_000) : null) : null,
                    notes: input.notes ?? "",
                    createdBy: req.user._id,
                    createdByName: displayName(req.user),
                    idempotencyKey: input.idempotencyKey ?? null,
                },
            ],
            { session }
        );
        const actor = { actor: req.user._id, actorName: displayName(req.user) };
        let running = fresh.balance + total;
        const entries = [{ supplier: fresh._id, type: "PURCHASE", amount: total, balanceAfter: running, purchase: purchaseId, reference: purchaseNumber, description: `Purchase ${purchaseNumber}${input.supplierInvoice ? ` (supplier invoice ${input.supplierInvoice})` : ""}`, ...actor }];
        let payment = null;
        if (paid > 0) {
            const paymentNumber = `SPY-${String(await nextSequence("supplier-payment", session)).padStart(6, "0")}`;
            [payment] = await SupplierPayment.create(
                [{ paymentNumber, supplier: fresh._id, supplierName: fresh.name, source: "purchase", amount: paid, method: input.paymentMethod ?? "cash", paidAt: new Date(), reference: input.paymentReference ?? "", notes: `Paid with ${purchaseNumber}`, allocations: [{ purchase: purchaseId, purchaseNumber, amount: paid }], paidBy: req.user._id, paidByName: actor.actorName }],
                { session }
            );
            running -= paid;
            entries.push({ supplier: fresh._id, type: "PAYMENT", amount: -paid, balanceAfter: running, purchase: purchaseId, payment: payment._id, reference: paymentNumber, description: `Paid with ${purchaseNumber}`, ...actor });
        }
        await SupplierLedger.create(entries, { session, ordered: true });
        const now = new Date();
        await Supplier.updateOne({ _id: fresh._id }, { $inc: { balance: total - paid, totalPurchases: total, totalPaid: paid, purchasesCount: 1 }, $set: { lastPurchaseAt: now, ...(paid ? { lastPaymentAt: now } : {}) } }, { session });
        return { purchase: purchase.toObject(), payment: payment?.toObject() ?? null };
    }).catch(async (err) => {
        if (err?.code === 11000 && input.idempotencyKey) {
            const prior = await Purchase.findOne({ createdBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
            if (prior) return { purchase: prior, replayed: true };
        }
        throw err;
    });
    if (!result.replayed) await audit(req, "purchases.create", { meta: { purchase: result.purchase.purchaseNumber, supplier: supplier.name, total: m(result.purchase.total) } });
    return result;
}

/* ─── Supplier payments ────────────────────────────────────────────────────────────────── */

export async function paySupplier(req, input) {
    const amount = toMinor(input.amount, "amount");
    if (amount <= 0) throw badRequest("Enter the amount paid", { fields: { amount: "Must be more than 0" } });
    const requested = (input.allocations ?? []).map((a, i) => ({ purchaseId: String(a.purchaseId), amount: toMinor(a.amount, `allocations.${i}.amount`) })).filter((a) => a.amount > 0);
    if (requested.reduce((s, a) => s + a.amount, 0) > amount) throw badRequest("The invoice amounts add up to more than the amount paid");
    if (input.idempotencyKey) {
        const prior = await SupplierPayment.findOne({ paidBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
        if (prior) return { payment: prior, replayed: true };
    }
    const supplier = await Supplier.findById(input.supplierId).lean();
    if (!supplier) throw notFound("Supplier not found");
    await ensureCounter("supplier-payment");
    const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();

    const result = await inTransaction(async (session) => {
        const fresh = await Supplier.findById(supplier._id).session(session).lean();
        const open = await Purchase.find({ supplier: fresh._id, balanceDue: { $gt: 0 } }).sort({ createdAt: 1, _id: 1 }).session(session).lean();
        const byId = new Map(open.map((p) => [String(p._id), p]));
        const take = new Map();
        for (const r of requested) {
            const p = byId.get(r.purchaseId);
            if (!p) throw badRequest("One of the chosen invoices isn't open for this supplier");
            if ((take.get(r.purchaseId) ?? 0) + r.amount > p.balanceDue) throw badRequest(`${p.purchaseNumber} only has ${m(p.balanceDue)} left to pay`);
            take.set(r.purchaseId, (take.get(r.purchaseId) ?? 0) + r.amount);
        }
        let left = amount - [...take.values()].reduce((s, v) => s + v, 0);
        for (const p of open) {
            if (left <= 0) break;
            const room = p.balanceDue - (take.get(String(p._id)) ?? 0);
            if (room <= 0) continue;
            const t = Math.min(room, left);
            take.set(String(p._id), (take.get(String(p._id)) ?? 0) + t);
            left -= t;
        }
        const allocations = [];
        for (const p of open) {
            const a = take.get(String(p._id));
            if (!a) continue;
            const amountPaid = p.amountPaid + a;
            const r = await Purchase.updateOne({ _id: p._id, balanceDue: p.balanceDue }, { $set: { amountPaid, balanceDue: p.balanceDue - a, status: statusOf(p.total, amountPaid) } }, { session });
            if (r.matchedCount !== 1) throw new AppError(409, "BALANCE_CHANGED", "This supplier's balance changed while saving. Please try again.");
            allocations.push({ purchase: p._id, purchaseNumber: p.purchaseNumber, amount: a });
        }
        const paymentNumber = `SPY-${String(await nextSequence("supplier-payment", session)).padStart(6, "0")}`;
        const actorName = displayName(req.user);
        const [p] = await SupplierPayment.create(
            [{ paymentNumber, supplier: fresh._id, supplierName: fresh.name, source: "payment", amount, method: input.method, paidAt, reference: input.reference ?? "", notes: input.notes ?? "", allocations, advanceAdded: left, paidBy: req.user._id, paidByName: actorName, idempotencyKey: input.idempotencyKey ?? null }],
            { session }
        );
        await SupplierLedger.create(
            [{ supplier: fresh._id, type: "PAYMENT", amount: -amount, balanceAfter: fresh.balance - amount, payment: p._id, reference: paymentNumber, description: [allocations.length ? `Paid ${allocations.map((a) => a.purchaseNumber).join(", ")}` : "", left ? `advance +${m(left)}` : ""].filter(Boolean).join(" · ") || "Payment", actor: req.user._id, actorName }],
            { session }
        );
        await Supplier.updateOne({ _id: fresh._id }, { $inc: { balance: -amount, totalPaid: amount }, $set: { lastPaymentAt: new Date() } }, { session });
        return { payment: p.toObject(), replayed: false };
    }).catch(async (err) => {
        if (err?.code === 11000 && input.idempotencyKey) {
            const prior = await SupplierPayment.findOne({ paidBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
            if (prior) return { payment: prior, replayed: true };
        }
        throw err;
    });
    if (!result.replayed) await audit(req, "suppliers.pay", { meta: { payment: result.payment.paymentNumber, supplier: supplier.name, amount: m(result.payment.amount) } });
    return result;
}

export async function reverseSupplierPayment(req, paymentId, reason) {
    const original = await SupplierPayment.findById(paymentId).lean();
    if (!original) throw notFound("Payment not found");
    if (original.reversedAt) throw conflict("This payment was already reversed.");
    const result = await inTransaction(async (session) => {
        const p = await SupplierPayment.findById(paymentId).session(session).lean();
        if (p.reversedAt) throw conflict("This payment was already reversed.");
        const s = await Supplier.findById(p.supplier).session(session).lean();
        if (p.advanceAdded > Math.max(-s.balance, 0)) throw new AppError(409, "ADVANCE_USED", "The advance this payment created was already used on a purchase, so it can't be reversed.");
        for (const a of p.allocations) {
            const pur = await Purchase.findById(a.purchase).session(session).lean();
            const amountPaid = pur.amountPaid - a.amount;
            await Purchase.updateOne({ _id: pur._id }, { $set: { amountPaid, balanceDue: pur.balanceDue + a.amount, status: statusOf(pur.total, amountPaid) } }, { session });
        }
        const actorName = displayName(req.user);
        await SupplierLedger.create([{ supplier: s._id, type: "PAYMENT_REVERSAL", amount: p.amount, balanceAfter: s.balance + p.amount, payment: p._id, reference: p.paymentNumber, description: `Reversed ${p.paymentNumber}: ${reason}`, actor: req.user._id, actorName }], { session });
        const r = await SupplierPayment.updateOne({ _id: p._id, reversedAt: null }, { $set: { reversedAt: new Date(), reversedBy: req.user._id, reversedByName: actorName, reversalReason: reason } }, { session });
        if (r.modifiedCount !== 1) throw conflict("This payment was already reversed.");
        await Supplier.updateOne({ _id: s._id }, { $inc: { balance: p.amount, totalPaid: -p.amount } }, { session });
        return SupplierPayment.findById(p._id).session(session).lean();
    }).catch((err) => {
        if (err?.code === 11000) throw conflict("This payment was already reversed.");
        throw err;
    });
    await audit(req, "suppliers.pay.reverse", { meta: { payment: result.paymentNumber, reason } });
    return result;
}

/* ─── Read models ──────────────────────────────────────────────────────────────────────── */

export function toSupplier(s, { withMoney = false } = {}) {
    const out = { id: id(s._id), name: s.name, phone: s.phone ?? "", address: s.address ?? "", notes: s.notes ?? "", isArchived: Boolean(s.isArchived), isSystem: Boolean(s.systemKey), systemKey: s.systemKey ?? null, createdBy: { id: id(s.createdBy), name: s.createdByName }, createdAt: s.createdAt, lastPurchaseAt: s.lastPurchaseAt ?? null };
    if (withMoney) {
        Object.assign(out, {
            balance: m(s.balance),
            owed: m(Math.max(s.balance, 0)),
            advance: m(Math.max(-s.balance, 0)),
            totalPurchases: m(s.totalPurchases),
            totalPaid: m(s.totalPaid),
            purchasesCount: s.purchasesCount ?? 0,
            lastPaymentAt: s.lastPaymentAt ?? null,
            status: s.balance > 0 ? "owed" : s.balance < 0 ? "advance" : (s.purchasesCount ?? 0) > 0 ? "paid" : "none",
        });
    }
    return out;
}
export const toPurchase = (p) => ({
    id: id(p._id),
    purchaseNumber: p.purchaseNumber,
    supplier: { id: id(p.supplier), name: p.supplierName },
    // An Unknown Supplier purchase keeps the name/phone typed for it (the account stays Unknown Supplier).
    contact: p.contactName || p.contactPhone ? { name: p.contactName ?? "", phone: p.contactPhone ?? "" } : null,
    supplierInvoice: p.supplierInvoice ?? "",
    items: p.items.map((i) => ({ product: id(i.product), productName: i.productName, levelId: id(i.levelId), levelName: i.levelName, conversionToBaseUnit: i.conversionToBaseUnit, quantity: i.quantity, quantityBase: i.quantityBase, unitCost: m(i.unitCost), lineTotal: m(i.lineTotal), expiresAt: i.expiresAt, batchNumber: i.batchNumber, returnedQuantity: i.returnedQuantity ?? 0, movement: i.movement ? id(i.movement) : null, received: Boolean(i.received), receivedAt: i.receivedAt ?? null, receivedBy: i.receivedByName ?? null })),
    returnedAmount: m(p.returnedAmount),
    netTotal: m((p.total ?? 0) - (p.returnedAmount ?? 0)),
    subtotal: m(p.subtotal),
    discount: m(p.discount),
    total: m(p.total),
    paidAtPurchase: m(p.paidAtPurchase),
    advanceApplied: m(p.advanceApplied),
    amountPaid: m(p.amountPaid),
    balanceDue: m(p.balanceDue),
    status: p.status,
    dueDate: p.dueDate ?? null,
    overdue: Boolean(p.balanceDue > 0 && p.dueDate && p.dueDate < new Date()),
    notes: p.notes ?? "",
    createdBy: { id: id(p.createdBy), name: p.createdByName },
    createdAt: p.createdAt,
});
/** Tick a purchase line as physically received (true), or back to not confirmed (false). */
export async function setReceived(req, purchaseId, itemIndex, received) {
    const p = await Purchase.findById(purchaseId).lean();
    if (!p) throw notFound("Purchase not found");
    const line = p.items[itemIndex];
    if (!line) throw badRequest("Invalid line");
    const now = new Date();
    const r = await Purchase.updateOne(
        { _id: p._id, [`items.${itemIndex}.product`]: line.product },
        { $set: { [`items.${itemIndex}.received`]: received ? true : null, [`items.${itemIndex}.receivedAt`]: received ? now : null, [`items.${itemIndex}.receivedByName`]: received ? displayName(req.user) : null } }
    );
    if (r.matchedCount !== 1) throw new AppError(409, "PURCHASE_CHANGED", "This purchase changed. Reload and try again.");
    await audit(req, received ? "purchases.item.received" : "purchases.item.unreceived", { meta: { purchase: p.purchaseNumber, product: line.productName, level: line.levelName, quantity: line.quantity } });
    return { received: Boolean(received), receivedAt: received ? now : null, receivedBy: received ? displayName(req.user) : null };
}

export const toSupplierPayment = (p) => ({
    id: id(p._id),
    paymentNumber: p.paymentNumber,
    supplier: { id: id(p.supplier), name: p.supplierName },
    source: p.source,
    amount: m(p.amount),
    method: p.method,
    paidAt: p.paidAt,
    reference: p.reference ?? "",
    notes: p.notes ?? "",
    allocations: p.allocations.map((a) => ({ purchase: id(a.purchase), purchaseNumber: a.purchaseNumber, amount: m(a.amount) })),
    advanceAdded: m(p.advanceAdded),
    paidBy: { id: id(p.paidBy), name: p.paidByName },
    reversed: Boolean(p.reversedAt),
    reversedAt: p.reversedAt ?? null,
    reversedBy: p.reversedBy ? { id: id(p.reversedBy), name: p.reversedByName } : null,
    reversalReason: p.reversalReason ?? null,
    createdAt: p.createdAt,
});
export const toSupplierLedger = (e) => ({ id: id(e._id), type: e.type, amount: m(e.amount), balanceAfter: m(e.balanceAfter), purchase: id(e.purchase), payment: id(e.payment), reference: e.reference, description: e.description, actor: { id: id(e.actor), name: e.actorName }, createdAt: e.createdAt });

export async function suppliersSummary() {
    const [s] = await Supplier.aggregate([
        { $match: { isArchived: false } },
        { $group: { _id: null, suppliers: { $sum: 1 }, owed: { $sum: { $cond: [{ $gt: ["$balance", 0] }, "$balance", 0] } }, advances: { $sum: { $cond: [{ $lt: ["$balance", 0] }, { $multiply: ["$balance", -1] }, 0] } }, owedCount: { $sum: { $cond: [{ $gt: ["$balance", 0] }, 1, 0] } } } },
    ]);
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const [month] = await Purchase.aggregate([{ $match: { createdAt: { $gte: monthStart } } }, { $group: { _id: null, total: { $sum: "$total" }, count: { $sum: 1 } } }]);
    const [overdue] = await Purchase.aggregate([{ $match: { balanceDue: { $gt: 0 }, dueDate: { $ne: null, $lt: new Date() } } }, { $group: { _id: null, amount: { $sum: "$balanceDue" }, count: { $sum: 1 } } }]);
    return { suppliers: s?.suppliers ?? 0, totalOwed: m(s?.owed), totalAdvances: m(s?.advances), suppliersOwed: s?.owedCount ?? 0, purchasesThisMonth: m(month?.total), purchasesThisMonthCount: month?.count ?? 0, overdueAmount: m(overdue?.amount), overdueCount: overdue?.count ?? 0 };
}



/* ─── Returns to the supplier & cancelled purchases ───────────────────────────────────────── */

/** Value of `qty` units of a line: its share of the purchase total (after the purchase discount). */
const purchaseLineValue = (p, item, qty) => (p.subtotal ? Math.round((item.lineTotal * qty * p.total) / (item.quantity * p.subtotal)) : 0);

/**
 * Send goods back to the supplier, or cancel the purchase (everything still returnable), in ONE
 * transaction: stock leaves the delivery at that purchase's cost (inventory value reverses exactly),
 * the purchase, the supplier ledger and the supplier's balance update together.
 * @param {object} input { items?: [{ itemIndex, quantity }], cancel?, refundMethod?: "credit"|"cash", reason, idempotencyKey? }
 */
export async function createPurchaseReturn(req, purchaseId, input) {
    if (input.idempotencyKey) {
        const prior = await PurchaseReturn.findOne({ createdBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
        if (prior) return { purchaseReturn: prior, replayed: true };
    }
    const existing = await Purchase.findById(purchaseId).lean();
    if (!existing) throw notFound("Purchase not found");
    await ensureCounter("purchase-return");

    const purchaseReturn = await inTransaction(async (session) => {
        const p = await Purchase.findById(purchaseId).session(session).lean();
        const left = (i) => p.items[i].quantity - (p.items[i].returnedQuantity ?? 0);
        const wanted = input.cancel ? p.items.map((it, i) => ({ itemIndex: i, quantity: left(i) })).filter((w) => w.quantity > 0) : (input.items ?? []).filter((w) => w.quantity > 0);
        if (!wanted.length) throw badRequest(input.cancel ? "Everything on this purchase was already returned." : "Choose what is being returned", { fields: { items: "Nothing selected" } });
        const seen = new Set();
        for (const w of wanted) {
            if (!p.items[w.itemIndex] || seen.has(w.itemIndex)) throw badRequest("Invalid line", { fields: { items: "Invalid line" } });
            seen.add(w.itemIndex);
            if (!Number.isInteger(w.quantity) || w.quantity > left(w.itemIndex)) throw badRequest(`At most ${left(w.itemIndex)} ${p.items[w.itemIndex].levelName} of ${p.items[w.itemIndex].productName} can still be returned`, { fields: { [`items.${w.itemIndex}`]: "Too many" } });
        }
        const lines = wanted.map((w) => ({ ...w, item: p.items[w.itemIndex], amount: purchaseLineValue(p, p.items[w.itemIndex], w.quantity) }));
        const empties = p.items.every((it, i) => left(i) === (lines.find((l) => l.itemIndex === i)?.quantity ?? 0));
        if (empties) {
            const others = lines.slice(0, -1).reduce((s, l) => s + l.amount, 0);
            lines[lines.length - 1].amount = p.total - (p.returnedAmount ?? 0) - others; // no rounding drift
        }
        const amount = lines.reduce((s, l) => s + l.amount, 0);
        const reducedDebt = Math.min(amount, p.balanceDue);
        const refundAmount = amount - reducedDebt;
        const refundMethod = refundAmount > 0 ? (input.refundMethod === "cash" ? "cash" : "credit") : "none";

        const returnNumber = `PRT-${String(await nextSequence("purchase-return", session)).padStart(6, "0")}`;
        const items = [];
        for (const l of lines) {
            const movement = await returnPurchaseStockInSession(req, { purchaseMovementId: l.item.movement, quantity: l.quantity, referenceNumber: returnNumber, notes: `Returned to ${p.supplierName} (${p.purchaseNumber})` }, session);
            items.push({ itemIndex: l.itemIndex, productName: l.item.productName, levelName: l.item.levelName, quantity: l.quantity, amount: l.amount, movement: movement._id });
        }
        const returnedAmount = (p.returnedAmount ?? 0) + amount;
        const amountPaid = p.amountPaid - refundAmount;
        const balanceDue = p.balanceDue - reducedDebt;
        const net = p.total - returnedAmount;
        const r = await Purchase.updateOne(
            { _id: p._id, returnedAmount: p.returnedAmount ?? 0 },
            {
                $set: {
                    items: p.items.map((it, i) => ({ ...it, returnedQuantity: (it.returnedQuantity ?? 0) + (lines.find((l) => l.itemIndex === i)?.quantity ?? 0) })),
                    returnedAmount,
                    amountPaid,
                    balanceDue,
                    status: net <= 0 ? "returned" : statusOf(net, amountPaid),
                    ...(balanceDue <= 0 ? { dueDate: null } : {}),
                },
            },
            { session }
        );
        if (r.matchedCount !== 1) throw new AppError(409, "PURCHASE_CHANGED", "This purchase changed while saving. Please try again.");

        const actorName = displayName(req.user);
        const [ret] = await PurchaseReturn.create(
            [{ returnNumber, purchase: p._id, purchaseNumber: p.purchaseNumber, supplier: p.supplier, supplierName: p.supplierName, kind: input.cancel ? "cancel" : "return", items, amount, reducedDebt, refundAmount, refundMethod, reason: input.reason, createdBy: req.user._id, createdByName: actorName, idempotencyKey: input.idempotencyKey ?? null }],
            { session }
        );
        // Supplier: the return lowers what the store owes; cash received back puts it in the drawer.
        const s = await Supplier.findById(p.supplier).session(session).lean();
        const cash = refundMethod === "cash" ? refundAmount : 0;
        let running = s.balance - amount;
        const entries = [{ supplier: s._id, type: "RETURN", amount: -amount, balanceAfter: running, purchase: p._id, reference: returnNumber, description: `${input.cancel ? "Cancelled" : "Returned goods from"} ${p.purchaseNumber}: ${input.reason}`, actor: req.user._id, actorName }];
        if (cash) {
            running += cash;
            entries.push({ supplier: s._id, type: "REFUND", amount: cash, balanceAfter: running, purchase: p._id, reference: returnNumber, description: `Cash refund received for ${returnNumber}`, actor: req.user._id, actorName });
        }
        await SupplierLedger.create(entries, { session, ordered: true });
        await Supplier.updateOne({ _id: s._id }, { $inc: { balance: cash - amount, totalPurchases: -amount, totalPaid: -cash } }, { session });
        return ret.toObject();
    }).catch(async (err) => {
        if (err?.code === 11000 && input.idempotencyKey) {
            const prior = await PurchaseReturn.findOne({ createdBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
            if (prior) return prior;
        }
        throw err;
    });
    await audit(req, input.cancel ? "purchases.cancel" : "purchases.return", { meta: { purchase: existing.purchaseNumber, return: purchaseReturn.returnNumber, amount: m(purchaseReturn.amount), refund: purchaseReturn.refundMethod } });
    return { purchaseReturn };
}

export const toPurchaseReturn = (r) => ({
    id: id(r._id),
    returnNumber: r.returnNumber,
    purchase: id(r.purchase),
    purchaseNumber: r.purchaseNumber,
    supplier: { id: id(r.supplier), name: r.supplierName },
    kind: r.kind,
    items: r.items.map((i) => ({ itemIndex: i.itemIndex, productName: i.productName, levelName: i.levelName, quantity: i.quantity, amount: m(i.amount) })),
    amount: m(r.amount),
    reducedDebt: m(r.reducedDebt),
    refundAmount: m(r.refundAmount),
    refundMethod: r.refundMethod,
    reason: r.reason,
    createdBy: { id: id(r.createdBy), name: r.createdByName },
    createdAt: r.createdAt,
});
