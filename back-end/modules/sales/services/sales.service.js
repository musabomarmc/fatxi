import mongoose from "mongoose";
import { DEFAULT_METHOD } from "../../../../shared/paymentMethods.js";
import { AppError, badRequest, conflict, notFound } from "../../../utils/AppError.js";
import { audit } from "../../../services/audit.service.js";
import { SUPER_ADMIN_ROLE, can } from "../../../config/permissions.js";
import { isInvoiceLocked } from "../../../../shared/invoiceRules.js";
import { COST_SCALE, PRICE_SCALE, priceFromMinor, priceInput } from "../../products/lib/money.js";
import { displayName, ensureCounter, inTransaction, nextSequence } from "../../products/services/common.js";
import { assertCan } from "../../products/services/authz.js";
import { planOperation, prepareStockOut, removeStockInSession, returnSaleStockInSession } from "../../products/services/inventory.service.js";
import { Customer, LedgerEntry, Payment, Sale, SaleReturn, SalesSettings } from "../models.js";
import { cleanName, normalizeName } from "../../products/lib/names.js";
import { isWalkInSale, isWalkingCustomer, walkingCustomer } from "./system.js";
import { addToWallet, applyWalletToDebts, takeFromWallet } from "./wallet.service.js";
import { phoneDigits } from "./customers.service.js";
import { activity, debtBlocks, enforce, purchaseBlocks, recordActivity } from "./rules.service.js";
import { discountPerUnit, discountPercentOf } from "./discount.service.js";

/**
 * Selling. An invoice is PENDING when first saved (stock is held for the customer, nothing is owed
 * yet) and COMPLETED once the customer pays and/or the rest is registered as debt — at the till in
 * the same step, or later. ONE transaction per sale:
 *   1. take every item out of stock (FEFO, never expired, never below zero),
 *   2. write the invoice with its original items, prices and discounts,
 *   3. apply the customer's store credit, record money received at the till as a payment (receipt),
 *   4. write the customer ledger entries and update the customer's running totals.
 * If anything fails, nothing is saved — no stock moves, no invoice, no debt.
 * Unit prices always come from the product, never from the client.
 */

export const getSalesSettings = () =>
    SalesSettings.findOneAndUpdate({ _id: "settings" }, { $setOnInsert: { _id: "settings" } }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }).lean();

const statusOf = (total, amountPaid) => (amountPaid >= total ? "paid" : amountPaid > 0 ? "partial" : "unpaid");
/** Inventory values are in cost units (1/10,000); sales money in the currency's minor unit. */
export const costUnitsToMinor = (units) => Math.round(Math.max(units ?? 0, 0) / (COST_SCALE / PRICE_SCALE));
export { statusOf };

/** The part of an invoice that is settled: paid or registered as debt (not returned, not pending). */
export const settledTotal = (s) => s.total - (s.returnedAmount ?? 0) - (s.pendingAmount ?? 0);
/** Payment status of a completed invoice. */
export const paymentStatus = (s) => (s.total - (s.returnedAmount ?? 0) <= 0 ? "returned" : statusOf(settledTotal(s), s.amountPaid));
/** Cost of goods that belongs to the pending part (in proportion to its value). */
export const pendingCostOf = (s) => {
    if (!s.pendingAmount) return 0;
    const net = s.total - (s.returnedAmount ?? 0);
    const cost = Math.max((s.costOfGoods ?? 0) - (s.returnedCost ?? 0), 0);
    return net > 0 ? Math.min(cost, Math.round((cost * s.pendingAmount) / net)) : 0;
};
/** Matches the exact version of an invoice that was read (old invoices may have no rev yet). */
const revFilter = (s) => ({ _id: s._id, rev: s.rev ? s.rev : { $in: [0, null] } });
const sold = (s) => Boolean(s.completedAt) || (s.stage ?? "completed") === "completed";



const reprefix = (err, prefix) => {
    if (err.details?.fields) err.details.fields = Object.fromEntries(Object.entries(err.details.fields).map(([k, v]) => [`${prefix}.${k}`, v]));
    return err;
};

/* ─── Completing (pay and/or register as debt) ───────────────────────────────────────────── */

/**
 * Settle what is waiting on an invoice (`pendingAmount`) INSIDE the caller's transaction: store credit
 * first, then money received now, the rest becomes the customer's debt. The first completion is the
 * moment the sale enters the customer's account and the sales figures.
 * @param {object} input { amountPaid, paymentMethod?, paymentReference?, dueDate? }
 */
async function settleInSession(req, sale, input, session, settings, { checkPurchase = true } = {}) {
    const due = sale.pendingAmount ?? 0;
    if (due <= 0) throw conflict("This invoice has nothing waiting to be paid or registered as debt.");
    const paid = priceInput(input.amountPaid, "amountPaid");
    const first = !sale.completedAt;
    const fresh = sale.customer ? await Customer.findById(sale.customer).session(session).lean() : null;
    const balanceBefore = fresh?.balance ?? 0;
    // The customer's wallet pays first, automatically (unless turned off for this sale).
    const creditApplied = fresh && input.useWallet !== false ? Math.min(Math.max(fresh.wallet ?? 0, 0), due) : 0;
    const dueNow = due - creditApplied;
    // More than needed (a registered customer, when asked): the extra pays the customer's other debts,
    // oldest first, and only what is still left goes into their Customer Wallet.
    const extra = Math.max(paid - dueNow, 0);
    if (extra > 0 && !(input.extraToWallet && fresh && !isWalkingCustomer(fresh))) {
        throw new AppError(400, "OVERPAID_SALE", `The amount received is more than the amount due (${priceFromMinor(dueNow)}). Give the change back.`, { fields: { amountPaid: `At most ${priceFromMinor(dueNow)}` }, amountDue: priceFromMinor(dueNow) });
    }
    const toInvoice = paid - extra; // the part of the money that pays this invoice
    const debt = dueNow - toInvoice;
    if (debt > 0 && (isWalkingCustomer(fresh) || isWalkInSale(sale))) {
        // No override: Walking Customer has no account to carry a debt.
        throw badRequest("Walking Customer must pay in full. Choose or add a customer to sell on credit.", { fields: { customerId: "Required for credit sales" } });
    }
    if (debt > 0) {
        if (!fresh) throw badRequest("Select a customer for a sale that isn't fully paid — the rest becomes their debt.", { fields: { customerId: "Required for credit sales" } });
        if (!can(req.user, "sales:credit")) throw new AppError(403, "FORBIDDEN", "You can only make fully paid sales. Ask an administrator for permission to sell on credit.", { missing: ["sales:credit"] });
    }
    // The customer's own rules: account status (buying) and credit (new debt).
    if (fresh) {
        const blocks = [...(checkPurchase ? purchaseBlocks(fresh) : []), ...(await debtBlocks(fresh, debt, session))];
        await recordActivity(enforce(req, fresh, blocks, input.override, sale.invoiceNumber), session);
    }
    const label = first ? `sale ${sale.invoiceNumber}` : `the change to ${sale.invoiceNumber}`;
    // Wallet money used on this invoice — refused if it was spent meanwhile (never used twice).
    if (creditApplied) await takeFromWallet(req, fresh, creditApplied, session, { type: "PURCHASE", sale: sale._id, invoiceNumber: sale.invoiceNumber });

    // 2) The extra pays the customer's other open invoices, oldest first.
    const others = [];
    if (extra > 0) {
        let left = extra;
        const open = await Sale.find({ customer: fresh._id, balanceDue: { $gt: 0 }, _id: { $ne: sale._id } }).sort({ createdAt: 1, _id: 1 }).session(session).lean();
        for (const o of open) {
            if (left <= 0) break;
            const a = Math.min(o.balanceDue, left);
            const amountPaid = o.amountPaid + a;
            const r = await Sale.updateOne({ _id: o._id, balanceDue: o.balanceDue }, { $set: { amountPaid, balanceDue: o.balanceDue - a, status: paymentStatus({ ...o, amountPaid }), ...(o.balanceDue - a <= 0 ? { dueDate: null } : {}) } }, { session });
            if (r.matchedCount !== 1) throw new AppError(409, "BALANCE_CHANGED", "This customer's invoices changed while saving. Please try again.");
            others.push({ sale: o._id, invoiceNumber: o.invoiceNumber, amount: a });
            left -= a;
        }
    }
    const toOthers = others.reduce((s, o) => s + o.amount, 0);
    const toWallet = extra - toOthers; // 3) only what is left after every debt

    let payment = null;
    if (paid > 0) {
        const receiptNumber = `RCT-${String(await nextSequence("receipt", session)).padStart(6, "0")}`;
        [payment] = await Payment.create(
            [
                {
                    receiptNumber,
                    customer: fresh?._id ?? null,
                    customerName: sale.contactName || fresh?.name || sale.customerName || "Walk-in customer",
                    source: "sale",
                    amount: paid,
                    method: input.paymentMethod ?? DEFAULT_METHOD,
                    paidAt: new Date(),
                    reference: input.paymentReference ?? "",
                    notes: `Paid at ${label}`,
                    allocations: [...(toInvoice > 0 ? [{ sale: sale._id, invoiceNumber: sale.invoiceNumber, amount: toInvoice }] : []), ...others],
                    creditAdded: toWallet,
                    balanceAfter: fresh ? balanceBefore + due - creditApplied - toInvoice - toOthers : null,
                    receivedBy: req.user._id,
                    receivedByName: displayName(req.user),
                },
            ],
            { session }
        );
    }

    if (fresh) {
        const actor = { actor: req.user._id, actorName: displayName(req.user) };
        let running = balanceBefore + due;
        const entries = [
            {
                customer: fresh._id,
                type: "SALE",
                amount: due,
                balanceAfter: running,
                sale: sale._id,
                reference: sale.invoiceNumber,
                description: first ? `Sale ${sale.invoiceNumber}` : `Invoice ${sale.invoiceNumber} changed (+${priceFromMinor(due)})`,
                ...actor,
            },
        ];
        if (creditApplied) {
            running -= creditApplied;
            entries.push({ customer: fresh._id, type: "WALLET_PAYMENT", amount: -creditApplied, balanceAfter: running, sale: sale._id, reference: sale.invoiceNumber, description: `Paid ${sale.invoiceNumber} from the wallet`, ...actor });
        }
        if (payment && toInvoice > 0) {
            running -= toInvoice;
            entries.push({ customer: fresh._id, type: "PAYMENT", amount: -toInvoice, balanceAfter: running, sale: sale._id, payment: payment._id, reference: payment.receiptNumber, description: `Paid at ${label}`, ...actor });
        }
        for (const o of others) {
            running -= o.amount;
            entries.push({ customer: fresh._id, type: "PAYMENT", amount: -o.amount, balanceAfter: running, sale: o.sale, payment: payment._id, reference: payment.receiptNumber, description: `Extra paid at ${label} → ${o.invoiceNumber}`, ...actor });
        }
        await LedgerEntry.create(entries, { session, ordered: true });
        await recordActivity(
            activity(req, fresh._id, first ? "invoice.completed" : "invoice.difference.completed", {
                newValue: { amount: priceFromMinor(due), paid: priceFromMinor(paid), storeCredit: priceFromMinor(creditApplied), debt: priceFromMinor(debt) },
                previousValue: { balance: priceFromMinor(balanceBefore) },
                reference: sale.invoiceNumber,
            }),
            session
        );
        const now = new Date();
        await Customer.updateOne(
            { _id: fresh._id },
            { $inc: { balance: due - creditApplied - toInvoice - toOthers, totalPurchases: due, totalPaid: paid, salesCount: first ? 1 : 0 }, $set: { ...(first ? { lastPurchaseAt: now } : {}), ...(paid ? { lastPaymentAt: now } : {}) } },
            { session }
        );
        // The extra money becomes the customer's wallet balance, tied to this invoice and receipt.
        if (toWallet > 0) await addToWallet(req, fresh, toWallet, session, { type: "OVERPAYMENT", sale: sale._id, invoiceNumber: [sale.invoiceNumber, ...others.map((o) => o.invoiceNumber)].join(", "), payment: payment._id, receiptNumber: payment.receiptNumber, method: input.paymentMethod ?? DEFAULT_METHOD });
    }

    const now = new Date();
    const next = {
        amountPaid: sale.amountPaid + toInvoice + creditApplied,
        paidAtSale: (sale.paidAtSale ?? 0) + toInvoice,
        creditApplied: (sale.creditApplied ?? 0) + creditApplied,
        balanceDue: sale.balanceDue + debt,
        pendingAmount: 0,
        pendingCost: 0,
        stage: "completed",
        completedAt: sale.completedAt ?? now,
    };
    next.status = paymentStatus({ ...sale, ...next });
    let dueDate = sale.dueDate ?? null;
    if (input.dueDate) dueDate = new Date(input.dueDate);
    else if (next.balanceDue > 0 && !dueDate && settings.defaultDueDays > 0) dueDate = new Date(Date.now() + settings.defaultDueDays * 86_400_000);
    if (next.balanceDue <= 0) dueDate = null;
    const summary = [toInvoice ? `Paid ${priceFromMinor(toInvoice)}` : "", creditApplied ? `Wallet ${priceFromMinor(creditApplied)}` : "", toOthers ? `Other debts ${priceFromMinor(toOthers)}` : "", toWallet ? `To wallet ${priceFromMinor(toWallet)}` : "", debt ? `Debt ${priceFromMinor(debt)}` : ""].filter(Boolean);
    const change = { at: now, byName: displayName(req.user), kind: "completed", oldTotal: sale.total, newTotal: sale.total, summary, note: "" };
    const updated = await Sale.findOneAndUpdate(revFilter(sale), { $set: { ...next, dueDate, rev: (sale.rev ?? 0) + 1 }, $push: { changes: change } }, { session, returnDocument: "after" }).lean();
    if (!updated) throw new AppError(409, "SALE_CHANGED", "This invoice changed while saving. Please try again.");
    return { sale: updated, payment: payment?.toObject() ?? null };
}

/* ─── Creating ───────────────────────────────────────────────────────────────────────────── */

/** Price new lines from the product itself (never from the client). */
async function priceNewLines(inputs, fieldOf, customer, req) {
    const out = [];
    for (const { item, index } of inputs) {
        const plan = await planOperation({ productId: item.productId, levelId: item.levelId, quantity: item.quantity }).catch((err) => {
            throw reprefix(err, fieldOf(index));
        });
        const unitPrice = plan.level.wholesalePrice;
        const gross = unitPrice * item.quantity;
        const automaticDiscount = discountPerUnit(plan.level, discountPercentOf(customer)) * item.quantity;
        const requestedDiscount = item.discount === undefined ? undefined : priceInput(item.discount, `${fieldOf(index)}.discount`);
        const hasManualDiscountPermission = can(req.user, "sales:discount");
        const discount =
            requestedDiscount === undefined || (!hasManualDiscountPermission && requestedDiscount === 0)
                ? automaticDiscount
                : requestedDiscount;
        if (!hasManualDiscountPermission && discount !== automaticDiscount) {
            await assertCan(req, ["sales:discount"], { action: "sales.discount" });
        }
        if (discount > gross) throw badRequest("A discount can't be more than the line amount", { fields: { [`${fieldOf(index)}.discount`]: "More than the line amount" } });
        out.push({ plan, item, index, unitPrice, discount, automaticDiscount: discount === automaticDiscount, lineTotal: gross - discount });
    }
    return out;
}

const lineFrom = (p, movement) => ({
    product: p.plan.product._id,
    productName: p.plan.product.productName,
    levelId: p.plan.level._id,
    levelName: p.plan.level.levelName,
    conversionToBaseUnit: p.plan.level.conversionToBaseUnit,
    quantity: p.item.quantity,
    quantityBase: p.plan.quantityBase,
    unitPrice: p.unitPrice,
    discount: p.discount,
    lineTotal: p.lineTotal,
    cost: costUnitsToMinor(-movement.valueChange),
    movement: movement._id,
    returnedQuantity: 0,
    removed: false,
    taken: null,
});

/**
 * @param {object} input { customerId?, newCustomer?, items: [{ productId, levelId, quantity, discount? }], discount?,
 *                         complete?: boolean (default true), amountPaid, paymentMethod?, paymentReference?, dueDate?, notes?, idempotencyKey? }
 * complete: false saves a PENDING invoice: stock is held, the customer owes nothing yet.
 */
export async function createSale(req, input) {
    const channel = "wholesale"; // one selling price per packaging level
    const complete = input.complete !== false;
    await assertCan(req, ["sales:sell"], { action: "sales.create" });

    if (input.idempotencyKey) {
        const prior = await Sale.findOne({ soldBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
        if (prior) return { sale: prior, payment: await Payment.findOne({ source: "sale", "allocations.sale": prior._id }).lean(), replayed: true };
    }

    if (complete) priceInput(input.amountPaid, "amountPaid"); // validate early

    let customer = null;
    if (input.customerId) {
        customer = await Customer.findById(input.customerId).lean();
        if (!customer) throw notFound("Customer not found");
        if (customer.isArchived) throw badRequest("This customer is archived. Restore them before selling to them.");
    }
    // Typed on the sale screen: an existing customer with the same phone is used; otherwise a new
    // customer is created together with the sale (never a login account).
    let newCustomer = null;
    if (!customer && input.newCustomer?.name) {
        const name = cleanName(input.newCustomer.name);
        const digits = phoneDigits(input.newCustomer.phone);
        const existing = digits.length >= 6 ? await Customer.findOne({ phoneDigits: digits, isArchived: false }).sort({ createdAt: 1 }).lean() : null;
        if (existing) {
            await assertCan(req, ["customers:view"], { action: "sales.create.customer" });
            customer = existing;
        } else {
            await assertCan(req, ["customers:create"], { action: "customers.create" });
            if (name.length < 2) throw badRequest("Enter the customer name", { fields: { "newCustomer.name": "Enter the customer name" } });
            newCustomer = { _id: new mongoose.Types.ObjectId(), name, normalizedName: normalizeName(name), phone: String(input.newCustomer.phone ?? "").trim(), phoneDigits: digits, createdBy: req.user._id, createdByName: displayName(req.user) };
        }
    }

    // Nobody chosen and nobody typed: the sale belongs to Walking Customer (paid in full).
    if (!customer && !newCustomer) customer = await walkingCustomer(req.user);

    const plans = await priceNewLines(input.items.map((item, index) => ({ item, index })), (i) => `items.${i}`, customer ?? newCustomer, req);
    const subtotal = plans.reduce((sum, p) => sum + p.lineTotal, 0);
    const invoiceDiscount = priceInput(input.discount, "discount");
    if (invoiceDiscount > subtotal) throw badRequest("The discount can't be more than the sale amount", { fields: { discount: "More than the sale amount" } });
    if (invoiceDiscount > 0) await assertCan(req, ["sales:discount"], { action: "sales.discount" });
    const total = subtotal - invoiceDiscount;

    // A customer whose account can't buy (pending/suspended/cancelled) gets no new invoice.
    const statusOverrides = customer ? enforce(req, customer, purchaseBlocks(customer), input.override) : [];

    const settings = await getSalesSettings();
    const warehouses = new Map();
    for (const { plan } of plans) warehouses.set(String(plan.product._id), await prepareStockOut(plan.product._id));
    await ensureCounter("invoice");
    await ensureCounter("receipt");

    const result = await inTransaction(async (session) => {
        const invoiceNumber = `INV-${String(await nextSequence("invoice", session)).padStart(6, "0")}`;
        const saleId = new mongoose.Types.ObjectId();
        if (newCustomer) await Customer.create([newCustomer], { session });
        const who = customer ?? newCustomer;

        // 1. Stock leaves now — held for this customer even while the invoice is pending.
        const items = [];
        for (const p of plans) {
            const movement = await removeStockInSession(
                req,
                p.plan,
                { type: "SALE", quantity: p.item.quantity, referenceNumber: invoiceNumber, notes: who ? `Sold to ${who.name}` : "Walk-in sale" },
                session,
                warehouses.get(String(p.plan.product._id))
            );
            items.push(lineFrom(p, movement));
        }

        // 2. The invoice, pending: nothing is owed until it is completed.
        const costOfGoods = items.reduce((sum, i) => sum + i.cost, 0);
        const [created] = await Sale.create(
            [
                {
                    _id: saleId,
                    invoiceNumber,
                    customer: who?._id ?? null,
                    customerName: who?.name ?? "Walk-in customer",
                    customerPhone: who?.phone ?? "",
                    walkIn: isWalkingCustomer(who),
                    contactName: isWalkingCustomer(who) ? cleanName(input.contact?.name ?? "") : "",
                    contactPhone: isWalkingCustomer(who) ? String(input.contact?.phone ?? "").trim() : "",
                    channel,
                    items,
                    subtotal,
                    discount: invoiceDiscount,
                    total,
                    costOfGoods,
                    paidAtSale: 0,
                    creditApplied: 0,
                    amountPaid: 0,
                    balanceDue: 0,
                    status: "pending",
                    stage: "pending",
                    pendingAmount: total,
                    pendingCost: costOfGoods,
                    completedAt: null,
                    rev: 1,
                    changes: [{ at: new Date(), byName: displayName(req.user), kind: "created", oldTotal: 0, newTotal: total, summary: [], note: "" }],
                    dueDate: null,
                    notes: input.notes ?? "",
                    soldBy: req.user._id,
                    soldByName: displayName(req.user),
                    idempotencyKey: input.idempotencyKey ?? null,
                },
            ],
            { session }
        );

        await recordActivity(statusOverrides.map((e) => ({ ...e, reference: invoiceNumber })), session);

        // 3. Completed at the till: money received, store credit and debt in the same transaction.
        if (complete && total > 0) return settleInSession(req, created.toObject(), input, session, settings, { checkPurchase: false });
        if (complete) {
            // A zero-value invoice is complete by definition.
            const done = await Sale.findByIdAndUpdate(saleId, { $set: { stage: "completed", status: "paid", completedAt: new Date(), pendingAmount: 0, pendingCost: 0 } }, { session, returnDocument: "after" }).lean();
            return { sale: done, payment: null };
        }
        return { sale: created.toObject(), payment: null };
    }).catch(async (err) => {
        if (err?.code === 11000 && input.idempotencyKey) {
            const prior = await Sale.findOne({ soldBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
            if (prior) return { sale: prior, payment: null, replayed: true };
        }
        throw err;
    });

    if (newCustomer && !result.replayed) await audit(req, "customers.create", { meta: { customer: String(newCustomer._id), name: newCustomer.name, fromSale: result.sale.invoiceNumber } });
    await audit(req, complete ? "sales.create" : "sales.create.pending", { meta: { sale: String(result.sale._id), invoice: result.sale.invoiceNumber, total: priceFromMinor(result.sale.total), balanceDue: priceFromMinor(result.sale.balanceDue) } });
    return result;
}

/** Complete a pending invoice (or the pending difference after an edit): pay and/or register as debt. */
export async function completeSale(req, saleId, input) {
    await assertCan(req, ["sales:sell"], { action: "sales.complete" });
    const existing = await Sale.findById(saleId).lean();
    if (!existing) throw notFound("Invoice not found");
    if (existing.stage === "cancelled") throw conflict("This invoice was cancelled.");
    const settings = await getSalesSettings();
    await ensureCounter("receipt");
    const result = await inTransaction(async (session) => {
        const sale = await Sale.findById(saleId).session(session).lean();
        if (!sale) throw notFound("Invoice not found"); // deleted meanwhile (expired pending invoice)
        return settleInSession(req, sale, input, session, settings);
    });
    await audit(req, "sales.complete", { meta: { sale: String(existing._id), invoice: existing.invoiceNumber, amount: priceFromMinor(existing.pendingAmount ?? 0), balanceDue: priceFromMinor(result.sale.balanceDue) } });
    return result;
}

/* ─── Editing ───────────────────────────────────────────────────────────────────────────── */

/**
 * Change the products on an invoice: add products, remove products, change quantities or discounts.
 *   - pending (never completed): the invoice simply changes; it is still waiting to be completed.
 *   - completed: if the total goes UP, the difference waits (pending) until it is paid or registered
 *     as debt. If it goes DOWN, it first reduces any difference still waiting, then what the customer
 *     owes on this invoice; anything already paid beyond that becomes store credit (or a cash refund).
 * Stock follows the change in the same transaction. Lines the customer already took (ticked) can't be
 * reduced and lines with returns can't change — those go through Returns.
 * @param {object} input { items: [{ itemIndex?, productId, levelId, quantity, discount? }], discount?, refundMethod?, refundPaymentMethod?, note? }
 */
export async function editSale(req, saleId, input) {
    const existing = await Sale.findById(saleId).lean();
    if (!existing) throw notFound("Invoice not found");
    if (existing.stage === "cancelled") throw conflict("This invoice was cancelled.");
    if (existing.status === "returned") throw conflict("Everything on this invoice was returned.");
    const wasSold = sold(existing);
    await assertCan(req, [wasSold ? "sales:edit" : "sales:sell"], { action: "sales.edit" });
    if (isInvoiceLocked(existing.createdAt) && req.user.role !== SUPER_ADMIN_ROLE) {
        throw new AppError(403, "INVOICE_LOCKED", "Invoices older than one month can only be changed by the super admin.");
    }

    // Which existing lines are kept / changed / removed, and which lines are new.
    const kept = new Map();
    const fresh = [];
    for (const [n, it] of input.items.entries()) {
        if (it.itemIndex === undefined || it.itemIndex === null) {
            fresh.push({ item: it, index: n });
            continue;
        }
        const line = existing.items[it.itemIndex];
        if (!line || line.removed || kept.has(it.itemIndex)) throw badRequest("Invalid line", { fields: { [`items.${n}`]: "Invalid line" } });
        if (String(line.product) !== String(it.productId) || String(line.levelId) !== String(it.levelId)) {
            throw badRequest("A line's product or packaging can't change — remove it and add the new one", { fields: { [`items.${n}`]: "Product changed" } });
        }
        kept.set(it.itemIndex, { item: it, index: n });
    }

    let discountUp = false;
    const changes = []; // { i, line, qty, discount, retake, index }
    const summary = [];
    for (const [i, line] of existing.items.entries()) {
        if (line.removed) continue;
        const name = `${line.productName} · ${line.levelName}`;
        const k = kept.get(i);
        if (!k) {
            if ((line.returnedQuantity ?? 0) > 0) throw badRequest(`${name} has returns, so it can't be removed. Use Return instead.`, { fields: { items: name } });
            if (line.taken) throw badRequest(`The customer already took ${name}. Use Return instead.`, { fields: { items: name } });
            changes.push({ i, line, qty: 0, discount: 0, retake: true });
            summary.push(`Removed ${line.quantity} × ${name}`);
            continue;
        }
        const qty = k.item.quantity;
        const discount = k.item.discount === undefined ? line.discount : priceInput(k.item.discount, `items.${k.index}.discount`);
        if (qty === line.quantity && discount === line.discount) continue;
        if ((line.returnedQuantity ?? 0) > 0) throw badRequest(`${name} has returns, so it can't be changed. Use Return instead.`, { fields: { [`items.${k.index}`]: "Has returns" } });
        if (line.taken && qty < line.quantity) throw badRequest(`The customer already took ${line.quantity} × ${name}. Use Return to take some back.`, { fields: { [`items.${k.index}.quantity`]: `At least ${line.quantity}` } });
        if (discount > line.unitPrice * qty) throw badRequest("A discount can't be more than the line amount", { fields: { [`items.${k.index}.discount`]: "More than the line amount" } });
        if (discount > line.discount) discountUp = true;
        changes.push({ i, line, qty, discount, retake: qty !== line.quantity, index: k.index });
        if (qty !== line.quantity) summary.push(`${name}: ${line.quantity} → ${qty}`);
        if (discount !== line.discount) summary.push(`${name}: discount ${priceFromMinor(line.discount)} → ${priceFromMinor(discount)}`);
    }
    const customer = existing.customer ? await Customer.findById(existing.customer).lean() : null;
    const added = await priceNewLines(fresh, (n) => `items.${n}`, customer, req);
    for (const a of added) {
        if (a.discount > 0 && !a.automaticDiscount) discountUp = true;
        summary.push(`Added ${a.item.quantity} × ${a.plan.product.productName} · ${a.plan.level.levelName}`);
    }
    const invoiceDiscount = input.discount === undefined ? existing.discount : priceInput(input.discount, "discount");
    if (invoiceDiscount > existing.discount) discountUp = true;
    if (invoiceDiscount !== existing.discount) summary.push(`Invoice discount ${priceFromMinor(existing.discount)} → ${priceFromMinor(invoiceDiscount)}`);
    if (!summary.length) throw badRequest("Nothing was changed.");
    if (discountUp) await assertCan(req, ["sales:discount"], { action: "sales.discount" });

    // More goods for a customer whose account can't buy: blocked (unless overridden with a reason).
    let editOverrides = [];
    if (existing.customer) {
        const cust = customer;
        const grows = changes.some((c) => c.qty > c.line.quantity) || added.length > 0;
        if (cust && grows) editOverrides = enforce(req, cust, purchaseBlocks(cust), input.override, existing.invoiceNumber);
    }

    // Quantity changes are re-taken from stock at their original price; plan them now.
    const retakes = [];
    for (const c of changes.filter((x) => x.retake && x.qty > 0)) {
        const plan = await planOperation({ productId: c.line.product, levelId: c.line.levelId, quantity: c.qty }).catch((err) => {
            throw reprefix(err, `items.${c.index}`);
        });
        retakes.push({ ...c, plan });
    }
    const warehouses = new Map();
    for (const { plan } of [...retakes, ...added]) warehouses.set(String(plan.product._id), await prepareStockOut(plan.product._id));
    await ensureCounter("return");

    const result = await inTransaction(async (session) => {
        const sale = await Sale.findById(saleId).session(session).lean();
        if (!sale) throw notFound("Invoice not found"); // deleted meanwhile (expired pending invoice)
        if ((sale.rev ?? 0) !== (existing.rev ?? 0)) throw new AppError(409, "SALE_CHANGED", "This invoice changed while you were editing it. Reload and try again.");
        const who = sale.customer ? `Sold to ${sale.customerName}` : "Walk-in sale";
        const notes = `Invoice ${sale.invoiceNumber} changed`;
        const items = sale.items.map((it) => ({ ...it }));

        // Stock back first (so a bigger quantity can reuse it), then out again.
        for (const c of changes.filter((x) => x.retake)) {
            await returnSaleStockInSession(req, { saleMovementId: c.line.movement, quantity: c.line.quantity, referenceNumber: sale.invoiceNumber, notes }, session);
            if (c.qty === 0) Object.assign(items[c.i], { quantity: 0, quantityBase: 0, discount: 0, lineTotal: 0, cost: 0, removed: true, taken: null, takenAt: null, takenByName: null });
        }
        for (const c of changes) {
            if (c.qty > 0) Object.assign(items[c.i], { discount: c.discount, lineTotal: c.line.unitPrice * c.qty - c.discount });
        }
        for (const r of retakes) {
            const movement = await removeStockInSession(req, r.plan, { type: "SALE", quantity: r.qty, referenceNumber: sale.invoiceNumber, notes: `${who} (${notes})` }, session, warehouses.get(String(r.plan.product._id)));
            // More than the customer took → the tick no longer describes the line: back to unknown.
            Object.assign(items[r.i], { quantity: r.qty, quantityBase: r.plan.quantityBase, cost: costUnitsToMinor(-movement.valueChange), movement: movement._id, taken: null, takenAt: null, takenByName: null });
        }
        for (const a of added) {
            const movement = await removeStockInSession(req, a.plan, { type: "SALE", quantity: a.item.quantity, referenceNumber: sale.invoiceNumber, notes: `${who} (${notes})` }, session, warehouses.get(String(a.plan.product._id)));
            items.push(lineFrom(a, movement));
        }
        if (!items.some((it) => !it.removed && it.quantity > 0)) throw badRequest("An invoice needs at least one product. To drop the whole invoice, cancel it instead.", { fields: { items: "Add at least one product" } });

        const subtotal = items.reduce((s, it) => s + it.lineTotal, 0);
        if (invoiceDiscount > subtotal) throw badRequest("The discount can't be more than the sale amount", { fields: { discount: "More than the sale amount" } });
        const total = subtotal - invoiceDiscount;
        const costOfGoods = items.reduce((s, it) => s + (it.cost ?? 0), 0);
        const next = { items, subtotal, discount: invoiceDiscount, total, costOfGoods, amountPaid: sale.amountPaid, balanceDue: sale.balanceDue, pendingAmount: sale.pendingAmount ?? 0 };

        let saleReturn = null;
        const actorName = displayName(req.user);
        if (!sold(sale)) {
            next.pendingAmount = total;
        } else {
            const delta = total - sale.total;
            if (delta >= 0) next.pendingAmount += delta;
            else {
                const dec = -delta;
                const fromPending = Math.min(dec, next.pendingAmount);
                next.pendingAmount -= fromPending;
                const posted = dec - fromPending; // part already paid or owed
                if (posted > 0) {
                    const reducedDebt = Math.min(posted, sale.balanceDue);
                    const refundAmount = posted - reducedDebt;
                    let refundMethod = "none";
                    if (refundAmount > 0) {
                        refundMethod = input.refundMethod ?? (isWalkInSale(sale) ? "cash" : "store_credit");
                        if (isWalkInSale(sale) && refundMethod !== "cash") throw badRequest("A walk-in customer has no wallet. Give the money back.", { fields: { refundMethod: "Money back only" } });
                    }
                    next.balanceDue -= reducedDebt;
                    next.amountPaid -= refundAmount;
                    const returnNumber = `RTN-${String(await nextSequence("return", session)).padStart(6, "0")}`;
                    const lines = changes.map((c) => ({ itemIndex: c.i, productName: c.line.productName, levelName: c.line.levelName, quantity: c.line.quantity - c.qty })).filter((l) => l.quantity > 0);
                    [saleReturn] = await SaleReturn.create(
                        [
                            {
                                returnNumber,
                                sale: sale._id,
                                invoiceNumber: sale.invoiceNumber,
                                customer: sale.customer,
                                customerName: sale.customerName,
                                kind: "edit",
                                items: (lines.length ? lines : [{ itemIndex: 0, productName: "Discount", levelName: "", quantity: 1 }]).map((l) => ({ ...l, amount: 0, cost: 0, restocked: true })),
                                amount: posted,
                                reducedDebt,
                                refundAmount,
                                refundMethod,
                                refundPaymentMethod: refundMethod === "cash" ? input.refundPaymentMethod ?? DEFAULT_METHOD : null,
                                reason: input.note || "Invoice changed",
                                createdBy: req.user._id,
                                createdByName: actorName,
                            },
                        ],
                        { session }
                    );
                    if (sale.customer) {
                        const c = await Customer.findById(sale.customer).session(session).lean();
                        const cashRefund = refundMethod === "cash" ? refundAmount : 0;
                        const toWallet = refundMethod === "store_credit" ? refundAmount : 0;
                        // Only this invoice's debt goes down; money already paid comes back as cash or into the wallet.
                        if (reducedDebt > 0) await LedgerEntry.create([{ customer: c._id, type: "RETURN", amount: -reducedDebt, balanceAfter: c.balance - reducedDebt, sale: sale._id, reference: returnNumber, description: `Invoice ${sale.invoiceNumber} changed (−${priceFromMinor(posted)})`, actor: req.user._id, actorName }], { session });
                        await Customer.updateOne({ _id: c._id }, { $inc: { balance: -reducedDebt, totalPurchases: -posted, totalPaid: -cashRefund } }, { session });
                        if (toWallet) {
                            await addToWallet(req, c, toWallet, session, { type: "RETURN_CREDIT", sale: sale._id, invoiceNumber: sale.invoiceNumber, returnNumber, reason: input.note || "Invoice changed" });
                            await applyWalletToDebts(req, c._id, session, { exclude: sale._id }); // other debts first, the rest stays in the wallet
                        }
                    }
                }
            }
        }
        const merged = { ...sale, ...next };
        next.pendingCost = sold(sale) ? pendingCostOf(merged) : costOfGoods;
        next.stage = !sold(sale) || next.pendingAmount > 0 ? "pending" : "completed";
        next.status = sold(sale) ? paymentStatus(merged) : "pending";
        if (next.balanceDue <= 0) next.dueDate = null;
        const change = { at: new Date(), byName: actorName, kind: "edit", oldTotal: sale.total, newTotal: total, summary, note: input.note ?? "" };
        if (sale.customer) {
            await recordActivity(
                [...editOverrides, activity(req, sale.customer, "invoice.changed", { previousValue: priceFromMinor(sale.total), newValue: priceFromMinor(total), reason: [summary.join("; "), input.note].filter(Boolean).join(" — "), reference: sale.invoiceNumber })],
                session
            );
        }
        const updated = await Sale.findOneAndUpdate({ ...revFilter(sale), balanceDue: sale.balanceDue, returnedAmount: sale.returnedAmount }, { $set: { ...next, rev: (sale.rev ?? 0) + 1 }, $push: { changes: change } }, { session, returnDocument: "after" }).lean();
        if (!updated) throw new AppError(409, "SALE_CHANGED", "This invoice changed while saving. Please try again.");
        return { sale: updated, saleReturn: saleReturn?.toObject() ?? null };
    });
    await audit(req, "sales.edit", { meta: { sale: String(existing._id), invoice: existing.invoiceNumber, oldTotal: priceFromMinor(existing.total), newTotal: priceFromMinor(result.sale.total), changes: summary } });
    return result;
}

/** Drop a pending invoice that was never completed: its stock goes back, nothing was ever owed. */
export async function cancelPendingSale(req, saleId, { reason }) {
    await assertCan(req, ["sales:sell"], { action: "sales.cancel.pending" });
    const existing = await Sale.findById(saleId).lean();
    if (!existing) throw notFound("Invoice not found");
    if (existing.stage === "cancelled") throw conflict("This invoice was already cancelled.");
    if (sold(existing)) throw conflict("This invoice is completed. Use Cancel sale (returns) instead.");
    const result = await inTransaction(async (session) => {
        const sale = await Sale.findById(saleId).session(session).lean();
        if (!sale) throw notFound("Invoice not found"); // deleted meanwhile (expired pending invoice)
        const items = sale.items.map((it) => ({ ...it }));
        for (const it of items) {
            if (it.removed || it.quantity <= 0) continue;
            await returnSaleStockInSession(req, { saleMovementId: it.movement, quantity: it.quantity, referenceNumber: sale.invoiceNumber, notes: `Pending invoice ${sale.invoiceNumber} cancelled` }, session);
            it.returnedQuantity = it.quantity;
        }
        const change = { at: new Date(), byName: displayName(req.user), kind: "cancelled", oldTotal: sale.total, newTotal: 0, summary: [], note: reason };
        // Recorded as fully returned, so every sales figure treats it as nothing sold.
        const updated = await Sale.findOneAndUpdate(
            revFilter(sale),
            { $set: { items, returnedAmount: sale.total, returnedCost: sale.costOfGoods, pendingAmount: 0, pendingCost: 0, stage: "cancelled", status: "cancelled", rev: (sale.rev ?? 0) + 1 }, $push: { changes: change } },
            { session, returnDocument: "after" }
        ).lean();
        if (!updated) throw new AppError(409, "SALE_CHANGED", "This invoice changed while saving. Please try again.");
        return updated;
    });
    await audit(req, "sales.cancel.pending", { meta: { sale: String(existing._id), invoice: existing.invoiceNumber, reason } });
    return result;
}

/** The customer took everything (taken = true), or undo all ticks (false). Completed invoices only. */
export async function setAllTaken(req, saleId, taken) {
    await assertCan(req, ["sales:deliver"], { action: "sales.deliver" });
    const sale = await Sale.findById(saleId).lean();
    if (!sale) throw notFound("Invoice not found");
    if (!sold(sale) || sale.stage === "cancelled") throw conflict("Complete the invoice before ticking what the customer took.");
    const now = new Date();
    const by = displayName(req.user);
    const $set = {};
    const changed = [];
    sale.items.forEach((line, i) => {
        if (line.removed || line.quantity <= 0) return;
        if (taken && line.taken !== true) {
            Object.assign($set, { [`items.${i}.taken`]: true, [`items.${i}.takenAt`]: now, [`items.${i}.takenByName`]: by });
            changed.push(line.productName);
        } else if (!taken && line.taken === true) {
            Object.assign($set, { [`items.${i}.taken`]: null, [`items.${i}.takenAt`]: null, [`items.${i}.takenByName`]: null });
            changed.push(line.productName);
        }
    });
    if (changed.length) {
        // Guarded by rev so a concurrent edit of the invoice can't be overwritten.
        const r = await Sale.updateOne({ _id: sale._id, rev: sale.rev ?? 0 }, { $set });
        if (r.matchedCount !== 1) throw new AppError(409, "SALE_CHANGED", "This invoice changed. Reload and try again.");
        await audit(req, taken ? "sales.items.taken-all" : "sales.items.untaken-all", { meta: { sale: String(sale._id), invoice: sale.invoiceNumber, products: changed } });
    }
    return Sale.findById(sale._id).lean();
}

/** Tick a product as taken by the customer (true), or back to unknown (false). Completed invoices only. */
export async function setTaken(req, saleId, itemIndex, taken) {
    await assertCan(req, ["sales:deliver"], { action: "sales.deliver" });
    const sale = await Sale.findById(saleId).lean();
    if (!sale) throw notFound("Invoice not found");
    if (!sold(sale) || sale.stage === "cancelled") throw conflict("Complete the invoice before ticking what the customer took.");
    const line = sale.items[itemIndex];
    if (!line || line.removed || line.quantity <= 0) throw badRequest("Invalid line");
    const now = new Date();
    const r = await Sale.updateOne(
        { _id: sale._id, [`items.${itemIndex}.movement`]: line.movement },
        { $set: { [`items.${itemIndex}.taken`]: taken ? true : null, [`items.${itemIndex}.takenAt`]: taken ? now : null, [`items.${itemIndex}.takenByName`]: taken ? displayName(req.user) : null } }
    );
    if (r.matchedCount !== 1) throw new AppError(409, "SALE_CHANGED", "This invoice changed. Reload and try again.");
    await audit(req, taken ? "sales.item.taken" : "sales.item.untaken", { meta: { sale: String(sale._id), invoice: sale.invoiceNumber, product: line.productName, level: line.levelName, quantity: line.quantity } });
    return Sale.findById(sale._id).lean();
}
