import mongoose from "mongoose";
import { ALL_METHODS } from "../../../shared/paymentMethods.js";
import { FINANCE_CATEGORY_IDS } from "../../../shared/financeCategories.js";
import { appendOnly } from "../../models/appendOnly.js";

const { ObjectId } = mongoose.Schema.Types;

/*
 * Finance. Money in the currency's minor unit (integers).
 *
 * The business's money accounts are its payment methods (EVC Plus, eDahab, Merchant, Somnet, Bank,
 * Other; retired methods stay as read-only accounts for old records). Every account balance is
 * computed from the records that moved the money — receipts, refunds, supplier payments, expenses,
 * partner payments, safekeeping, and the "other" transactions below — never stored.
 *
 * Other transactions (FT-000001) are what no other module records: capital, loans, advances, refunds,
 * bank charges, opening balances and transfers between accounts. They are never edited or deleted: a
 * mistake is VOIDED with a reason (the void is shown as its own line at the time it was made).
 */
const attachmentSchema = new mongoose.Schema(
    {
        file: { type: ObjectId, ref: "files", required: true },
        name: { type: String, default: "" },
        at: { type: Date, default: Date.now },
        byName: { type: String, default: "" },
    },
    { _id: false }
);

const transactionSchema = new mongoose.Schema(
    {
        number: { type: String, required: true }, // FT-000001
        category: { type: String, enum: FINANCE_CATEGORY_IDS, required: true },
        direction: { type: String, enum: ["in", "out", "transfer"], required: true },
        amount: { type: Number, required: true, min: 1 },
        account: { type: String, enum: ALL_METHODS, required: true }, // in: receiving; out / transfer: paying
        toAccount: { type: String, enum: [...ALL_METHODS, null], default: null }, // transfer: receiving
        occurredAt: { type: Date, required: true },
        // Who the money came from / went to. kind = customer | supplier | partner | lender | other
        party: {
            kind: { type: String, default: null },
            id: { type: ObjectId, default: null },
            name: { type: String, default: "" },
            phone: { type: String, default: "" },
        },
        relatedDocument: { type: String, default: "" }, // e.g. the purchase number a supplier refund belongs to
        reference: { type: String, trim: true, maxlength: 80, default: "" },
        description: { type: String, trim: true, maxlength: 300, default: "" },
        reason: { type: String, trim: true, maxlength: 500, default: "" },
        // Capital contributions / withdrawals can also change the partner's money in Partners.
        capitalEntry: { type: ObjectId, default: null },
        attachments: { type: [attachmentSchema], default: [] },
        status: { type: String, enum: ["posted", "voided"], default: "posted" },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },
        idempotencyKey: { type: String, default: null },
        voidedAt: { type: Date, default: null },
        voidedBy: { type: ObjectId, ref: "users", default: null },
        voidedByName: { type: String, default: null },
        voidReason: { type: String, default: null },
    },
    { timestamps: true, collection: "finance_transactions" }
);
transactionSchema.index({ number: 1 }, { unique: true });
transactionSchema.index({ occurredAt: 1, _id: 1 });
transactionSchema.index({ category: 1, occurredAt: 1 });
transactionSchema.index({ createdBy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
// One opening balance per account (a wrong one is voided first, then entered again).
transactionSchema.index({ account: 1 }, { unique: true, partialFilterExpression: { category: "opening_balance", status: "posted" }, name: "one_opening_balance_per_account" });
export const FinanceTransaction = mongoose.model("finance_transactions", transactionSchema);

/* Every change to an other transaction: recorded, attachment added, voided. Append-only. */
const eventSchema = new mongoose.Schema(
    {
        transaction: { type: ObjectId, ref: "finance_transactions", required: true },
        number: { type: String, required: true },
        kind: { type: String, required: true }, // recorded | attachment | voided
        details: { type: Object, default: {} },
        by: { type: ObjectId, ref: "users", default: null },
        byName: { type: String, required: true },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "finance_events" }
);
eventSchema.index({ transaction: 1, createdAt: 1 });
eventSchema.index({ createdAt: -1 });
eventSchema.plugin(appendOnly, { name: "Finance history" });
export const FinanceEvent = mongoose.model("finance_events", eventSchema);
