import { logger } from "../../../utils/logger.js";
import { inTransaction } from "../../products/services/common.js";
import { returnSaleStockInSession } from "../../products/services/inventory.service.js";
import { OrderRequest, Sale } from "../models.js";

/**
 * Pending invoices that nobody completes are deleted after 7 days. Nothing was ever paid or owed, so
 * the invoice leaves no trace in sales, the customer's history or the audit log. The held stock goes
 * back through the stock ledger, which must always explain the quantity on the shelf.
 */
export const PENDING_INVOICE_DAYS = 7;
const DAY = 86_400_000;

/** Never completed and no money on it. A completed invoice waiting only for an edit's difference has completedAt. */
const neverCompleted = { stage: "pending", completedAt: null, amountPaid: 0, balanceDue: 0 };

/** One pass of the job. Each invoice is its own transaction, so one failure never blocks the others. */
export async function deleteExpiredPendingSales(now = new Date()) {
    const filter = { ...neverCompleted, createdAt: { $lt: new Date(now.getTime() - PENDING_INVOICE_DAYS * DAY) } };
    const expired = await Sale.find(filter).select("_id invoiceNumber").lean();
    let deleted = 0;
    for (const { _id, invoiceNumber } of expired) {
        try {
            const done = await inTransaction(async (session) => {
                // Deleting first claims it: a concurrent completion or edit makes one of the two retry.
                const sale = await Sale.findOneAndDelete({ ...filter, _id }, { session }).lean();
                if (!sale) return false;
                const by = { user: { _id: sale.soldBy, firstName: "Automatic" } };
                for (const it of sale.items) {
                    if (it.removed || it.quantity <= 0) continue;
                    await returnSaleStockInSession(by, { saleMovementId: it.movement, quantity: it.quantity, referenceNumber: sale.invoiceNumber, notes: "Pending invoice expired", logActivity: false }, session);
                }
                // The customer's order request must not point at an invoice that no longer exists.
                await OrderRequest.updateMany({ sale: _id }, { $set: { status: "cancelled", sale: null, invoiceNumber: null, decidedBy: null, decidedByName: null, decidedAt: now, reason: "" } }, { session });
                return true;
            });
            if (done) deleted++;
        } catch (err) {
            logger.error("Deleting an expired pending invoice failed", { err, invoice: invoiceNumber });
        }
    }
    if (deleted) logger.info(`Deleted ${deleted} pending invoice(s) older than ${PENDING_INVOICE_DAYS} days`);
    return { deleted };
}

/** Check hourly while the server runs. */
export function startPendingExpiryScheduler() {
    const tick = () => deleteExpiredPendingSales().catch((err) => logger.error("Pending invoice cleanup failed", { err }));
    setTimeout(tick, 30_000).unref();
    setInterval(tick, 3_600_000).unref();
}
