import { AppError, badRequest, notFound } from "../../../utils/AppError.js";
import { DEFAULT_METHOD } from "../../../../shared/paymentMethods.js";
import { audit } from "../../../services/audit.service.js";
import { priceFromMinor } from "../../products/lib/money.js";
import { displayName, ensureCounter, inTransaction, nextSequence } from "../../products/services/common.js";
import { returnSaleStockInSession } from "../../products/services/inventory.service.js";
import { Customer, LedgerEntry, Sale, SaleReturn } from "../models.js";
import { isWalkInSale } from "./system.js";
import { addToWallet, applyWalletToDebts } from "./wallet.service.js";
import { paymentStatus, pendingCostOf } from "./sales.service.js";

/**
 * Returns and cancelled sales, in ONE transaction:
 *   - goods go back into the batches they were sold from (unless marked damaged — not restocked),
 *   - the value returned first cancels what the customer still owed on that invoice,
 *   - anything they had already paid beyond that is refunded in cash or kept as store credit,
 *   - the invoice, the customer's ledger and running totals update together.
 * The original sale and its items stay exactly as they were; returns are their own records.
 */

/** Value of `qty` units of a line, after its line discount and its share of the invoice discount. */
function lineValue(sale, item, qty) {
    if (!sale.subtotal) return 0;
    return Math.round((item.lineTotal * qty * sale.total) / (item.quantity * sale.subtotal));
}

/**
 * @param {object} input { items?: [{ itemIndex, quantity, restock? }], cancel?: boolean, refundMethod?: "cash"|"store_credit",
 *                         refundPaymentMethod?, reason, idempotencyKey? }
 */
export async function createReturn(req, saleId, input) {
    if (input.idempotencyKey) {
        const prior = await SaleReturn.findOne({ createdBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
        if (prior) return { saleReturn: prior, replayed: true };
    }
    const existing = await Sale.findById(saleId).lean();
    if (!existing) throw notFound("Invoice not found");
    if (existing.stage === "cancelled") throw new AppError(409, "CONFLICT", "This invoice was cancelled.");
    if (!existing.completedAt && existing.stage === "pending") throw new AppError(409, "CONFLICT", "This invoice isn't completed yet. Edit it or cancel it instead.");
    await ensureCounter("return");

    const saleReturn = await inTransaction(async (session) => {
        const sale = await Sale.findById(saleId).session(session).lean();
        const remainingOf = (i) => sale.items[i].quantity - (sale.items[i].returnedQuantity ?? 0);

        // What is being returned.
        const wanted = input.cancel
            ? sale.items.map((it, i) => ({ itemIndex: i, quantity: remainingOf(i), restock: true })).filter((w) => w.quantity > 0)
            : (input.items ?? []).filter((w) => w.quantity > 0);
        if (!wanted.length) throw badRequest(input.cancel ? "Everything on this invoice was already returned." : "Choose what is being returned", { fields: { items: "Nothing selected" } });
        const seen = new Set();
        for (const w of wanted) {
            if (!sale.items[w.itemIndex] || seen.has(w.itemIndex)) throw badRequest("Invalid line", { fields: { items: "Invalid line" } });
            seen.add(w.itemIndex);
            if (!Number.isInteger(w.quantity) || w.quantity > remainingOf(w.itemIndex)) {
                throw badRequest(`At most ${remainingOf(w.itemIndex)} ${sale.items[w.itemIndex].levelName} of ${sale.items[w.itemIndex].productName} can still be returned`, { fields: { [`items.${w.itemIndex}`]: "Too many" } });
            }
        }

        // Value of each returned line; a return that empties the invoice takes exactly what is left (no rounding drift).
        const lines = wanted.map((w) => ({ ...w, item: sale.items[w.itemIndex], amount: lineValue(sale, sale.items[w.itemIndex], w.quantity) }));
        const emptiesInvoice = sale.items.every((it, i) => remainingOf(i) === (lines.find((l) => l.itemIndex === i)?.quantity ?? 0));
        if (emptiesInvoice) {
            const others = lines.slice(0, -1).reduce((s, l) => s + l.amount, 0);
            lines[lines.length - 1].amount = sale.total - sale.returnedAmount - others;
        }
        const amount = lines.reduce((s, l) => s + l.amount, 0);
        // A difference still waiting (after an edit) is used up first: it was never paid or owed.
        const reducedPending = Math.min(amount, sale.pendingAmount ?? 0);
        const posted = amount - reducedPending;
        const reducedDebt = Math.min(posted, sale.balanceDue);
        const refundAmount = posted - reducedDebt;
        let refundMethod = "none";
        if (refundAmount > 0) {
            refundMethod = input.refundMethod ?? (isWalkInSale(sale) ? "cash" : "store_credit");
            if (isWalkInSale(sale) && refundMethod !== "cash") throw badRequest("A walk-in customer has no wallet. Give the money back.", { fields: { refundMethod: "Money back only" } });
            if (!["cash", "store_credit"].includes(refundMethod)) throw badRequest("Choose how to refund the customer", { fields: { refundMethod: "Required" } });
        }

        // Stock back in (restocked lines only), and cost of goods that returned.
        const returnNumber = `RTN-${String(await nextSequence("return", session)).padStart(6, "0")}`;
        const items = [];
        for (const l of lines) {
            let movement = null;
            const restocked = l.restock !== false;
            if (restocked) {
                movement = await returnSaleStockInSession(req, { saleMovementId: l.item.movement, quantity: l.quantity, referenceNumber: returnNumber, notes: `Returned from ${sale.invoiceNumber}` }, session);
            }
            items.push({
                itemIndex: l.itemIndex,
                productName: l.item.productName,
                levelName: l.item.levelName,
                quantity: l.quantity,
                amount: l.amount,
                cost: restocked ? Math.round(((l.item.cost ?? 0) * l.quantity) / l.item.quantity) : 0,
                restocked,
                movement: movement?._id ?? null,
            });
        }

        // The invoice: what it is now worth, what was paid toward it, what is still owed.
        const returnedAmount = sale.returnedAmount + amount;
        const amountPaid = sale.amountPaid - refundAmount;
        const balanceDue = sale.balanceDue - reducedDebt;
        const pendingAmount = (sale.pendingAmount ?? 0) - reducedPending;
        const returnedCost = sale.returnedCost + items.reduce((s, i) => s + i.cost, 0);
        const after = { ...sale, returnedAmount, returnedCost, amountPaid, balanceDue, pendingAmount };
        const updatedItems = sale.items.map((it, i) => ({ ...it, returnedQuantity: (it.returnedQuantity ?? 0) + (lines.find((l) => l.itemIndex === i)?.quantity ?? 0) }));
        const r = await Sale.updateOne(
            { _id: sale._id, returnedAmount: sale.returnedAmount },
            {
                $set: {
                    items: updatedItems,
                    returnedAmount,
                    returnedCost,
                    amountPaid,
                    balanceDue,
                    pendingAmount,
                    pendingCost: pendingCostOf(after),
                    stage: pendingAmount > 0 ? "pending" : "completed",
                    status: paymentStatus(after),
                },
            },
            { session }
        );
        if (r.matchedCount !== 1) throw new AppError(409, "SALE_CHANGED", "This invoice changed while saving. Please try again.");

        const actorName = displayName(req.user);
        const [ret] = await SaleReturn.create(
            [
                {
                    returnNumber,
                    sale: sale._id,
                    invoiceNumber: sale.invoiceNumber,
                    customer: sale.customer,
                    customerName: sale.customerName,
                    kind: input.cancel ? "cancel" : "return",
                    items,
                    amount,
                    reducedDebt,
                    refundAmount,
                    refundMethod,
                    refundPaymentMethod: refundMethod === "cash" ? input.refundPaymentMethod ?? DEFAULT_METHOD : null,
                    reason: input.reason,
                    createdBy: req.user._id,
                    createdByName: actorName,
                    idempotencyKey: input.idempotencyKey ?? null,
                },
            ],
            { session }
        );

        // Customer: the return lowers what they owe; a cash refund is money leaving the store.
        if (sale.customer && posted > 0) {
            const c = await Customer.findById(sale.customer).session(session).lean();
            const cashRefund = refundMethod === "cash" ? refundAmount : 0;
            const toWallet = refundMethod === "store_credit" ? refundAmount : 0;
            // Only this invoice's debt goes down; money already paid comes back as cash or into the wallet.
            if (reducedDebt > 0) await LedgerEntry.create([{ customer: c._id, type: "RETURN", amount: -reducedDebt, balanceAfter: c.balance - reducedDebt, sale: sale._id, reference: returnNumber, description: `${input.cancel ? "Cancelled" : "Returned goods from"} ${sale.invoiceNumber}: ${input.reason}`, actor: req.user._id, actorName }], { session });
            await Customer.updateOne({ _id: c._id }, { $inc: { balance: -reducedDebt, totalPurchases: -posted, totalPaid: -cashRefund } }, { session });
            if (toWallet) {
                await addToWallet(req, c, toWallet, session, { type: "RETURN_CREDIT", sale: sale._id, invoiceNumber: sale.invoiceNumber, returnNumber, reason: input.reason });
                await applyWalletToDebts(req, c._id, session, { exclude: sale._id }); // other debts first, the rest stays in the wallet
            }
        }
        return ret.toObject();
    }).catch(async (err) => {
        if (err?.code === 11000 && input.idempotencyKey) {
            const prior = await SaleReturn.findOne({ createdBy: req.user._id, idempotencyKey: input.idempotencyKey }).lean();
            if (prior) return prior;
        }
        throw err;
    });
    await audit(req, input.cancel ? "sales.cancel" : "sales.return", { meta: { sale: String(existing._id), invoice: existing.invoiceNumber, return: saleReturn.returnNumber, amount: priceFromMinor(saleReturn.amount), refund: saleReturn.refundMethod } });
    return { saleReturn };
}

export const toReturn = (r) => ({
    id: String(r._id),
    returnNumber: r.returnNumber,
    sale: String(r.sale),
    invoiceNumber: r.invoiceNumber,
    customer: r.customer ? { id: String(r.customer), name: r.customerName } : null,
    customerName: r.customerName,
    kind: r.kind,
    items: r.items.map((i) => ({ itemIndex: i.itemIndex, productName: i.productName, levelName: i.levelName, quantity: i.quantity, amount: priceFromMinor(i.amount), restocked: i.restocked })),
    amount: priceFromMinor(r.amount),
    reducedDebt: priceFromMinor(r.reducedDebt),
    refundAmount: priceFromMinor(r.refundAmount),
    refundMethod: r.refundMethod,
    refundPaymentMethod: r.refundPaymentMethod,
    reason: r.reason,
    createdBy: { id: String(r.createdBy), name: r.createdByName },
    createdAt: r.createdAt,
});
