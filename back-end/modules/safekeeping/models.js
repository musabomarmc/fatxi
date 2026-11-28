import mongoose from "mongoose";
import { appendOnly } from "../../models/appendOnly.js";

const { ObjectId } = mongoose.Schema.Types;

/**
 * Safekeeping funds — money people leave with the business to keep for them.
 *
 * Three figures per owner (minor units):
 *   owed  = what the business owes the owner (the safekeeping liability)
 *   used  = part of it the business is temporarily using (a receivable from the business)
 *   held  = owed − used = money actually held for the owner (cash / bank)
 * Business use never lowers what is owed; it only moves money from "held" to "used".
 *
 * The ledger (safekeeping_ledger) is append-only, double-entry and the source of truth; the figures on the
 * owner are a cache kept in the same database transaction and checked by GET /safekeeping/reconcile.
 */

export const SK_METHODS = ["cash", "evc_plus", "edahab", "merchant", "somnet", "bank_transfer", "mobile_money", "other"];
export const SK_TYPES = ["DEPOSIT", "WITHDRAWAL", "TRANSFER", "BUSINESS_USE", "BUSINESS_REPAY", "ADJUSTMENT", "REVERSAL"];
export const SK_STATUSES = ["pending_authorization", "pending_payment", "completed", "rejected", "cancelled", "reversed"];
export const SK_ACCOUNTS = ["HELD", "LIABILITY", "BUSINESS_USE"];
export const AUTH_METHODS = ["in_person", "phone_call", "written", "message", "other"];

/* Owners ─────────────────────────────────────────────────────────────────────────────────────── */
const ownerSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 120 },
        normalizedName: { type: String, required: true },
        phone: { type: String, trim: true, maxlength: 30, default: "" },
        phoneDigits: { type: String, default: "" },
        idNumber: { type: String, trim: true, maxlength: 60, default: "" }, // ID card / passport (optional)
        address: { type: String, trim: true, maxlength: 300, default: "" },
        notes: { type: String, trim: true, maxlength: 1000, default: "" },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },
        isArchived: { type: Boolean, default: false },
        // Cached balances (minor units) — see the note above.
        owed: { type: Number, default: 0, min: 0 },
        used: { type: Number, default: 0, min: 0 },
        totals: {
            deposits: { type: Number, default: 0 },
            withdrawals: { type: Number, default: 0 },
            transfers: { type: Number, default: 0 },
            used: { type: Number, default: 0 },
            repaid: { type: Number, default: 0 },
            adjustments: { type: Number, default: 0 }, // signed
        },
        lastActivityAt: { type: Date, default: null },
    },
    { timestamps: true, collection: "safekeeping_owners" }
);
ownerSchema.index({ normalizedName: 1 });
ownerSchema.index({ phoneDigits: 1 });
ownerSchema.index({ owed: -1 });
export const SafekeepingOwner = mongoose.model("safekeeping_owners", ownerSchema);

/* Transactions ───────────────────────────────────────────────────────────────────────────────── */
const balancesSchema = new mongoose.Schema({ owed: Number, used: Number, held: Number }, { _id: false });
const transactionSchema = new mongoose.Schema(
    {
        reference: { type: String, required: true }, // SK-000001
        owner: { type: ObjectId, ref: "safekeeping_owners", required: true },
        ownerName: { type: String, required: true }, // snapshot: history keeps the name at the time
        ownerPhone: { type: String, default: "" },
        type: { type: String, enum: SK_TYPES, required: true },
        direction: { type: Number, enum: [1, -1], default: 1 }, // ADJUSTMENT: +1 adds to what is owed, −1 removes
        amount: { type: Number, required: true, min: 1 },
        method: { type: String, enum: [...SK_METHODS, null], default: null },
        status: { type: String, enum: SK_STATUSES, required: true },

        depositorName: { type: String, default: "" }, // DEPOSIT: who handed the money over
        recipient: { name: { type: String, default: "" }, phone: { type: String, default: "" }, idNumber: { type: String, default: "" } }, // TRANSFER
        recipientConfirmed: { at: Date, byName: String, note: String },
        // The owner's instruction (required for transfers; recorded for withdrawals too).
        authorization: { method: { type: String, enum: [...AUTH_METHODS, null], default: null }, givenAt: Date, reference: { type: String, default: "" }, note: { type: String, default: "" } },
        reason: { type: String, default: "" },
        externalReference: { type: String, default: "" }, // receipt / bank reference
        expectedRepaymentDate: { type: Date, default: null }, // BUSINESS_USE
        outstanding: { type: Number, default: 0, min: 0 }, // BUSINESS_USE: still to repay
        allocations: [{ _id: false, transaction: { type: ObjectId, ref: "safekeeping_transactions" }, reference: String, amount: Number }], // BUSINESS_REPAY → uses

        requiredApproval: { type: String, enum: ["none", "manager", "super_admin"], default: "none" },
        approvals: [{ _id: false, by: { type: ObjectId, ref: "users" }, byName: String, role: String, at: Date, note: String }],
        requestedBy: { type: ObjectId, ref: "users", required: true },
        requestedByName: { type: String, required: true },
        completedBy: { type: ObjectId, ref: "users", default: null },
        completedByName: { type: String, default: null },
        completedAt: { type: Date, default: null },
        balanceBefore: { type: balancesSchema, default: null },
        balanceAfter: { type: balancesSchema, default: null },
        cashEffect: { type: Number, default: 0 }, // signed change to the cash drawer (cash method only)

        closedAt: { type: Date, default: null }, // rejected / cancelled
        closedByName: { type: String, default: null },
        closeReason: { type: String, default: null },
        reversalOf: { type: ObjectId, ref: "safekeeping_transactions", default: null },
        reversedBy: { type: ObjectId, ref: "safekeeping_transactions", default: null },
        reversedAt: { type: Date, default: null },
        reversedByName: { type: String, default: null },
        reversalReason: { type: String, default: null },
        idempotencyKey: { type: String, default: null },
    },
    { timestamps: true, collection: "safekeeping_transactions" }
);
transactionSchema.index({ reference: 1 }, { unique: true });
transactionSchema.index({ owner: 1, createdAt: -1 });
transactionSchema.index({ status: 1, createdAt: -1 });
transactionSchema.index({ type: 1, completedAt: -1 });
transactionSchema.index({ requestedBy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
export const SafekeepingTransaction = mongoose.model("safekeeping_transactions", transactionSchema);

/* Ledger — double entry, append-only ─────────────────────────────────────────────────────────── */
const ledgerSchema = new mongoose.Schema(
    {
        transaction: { type: ObjectId, ref: "safekeeping_transactions", required: true },
        reference: { type: String, required: true },
        owner: { type: ObjectId, ref: "safekeeping_owners", required: true },
        account: { type: String, enum: SK_ACCOUNTS, required: true },
        method: { type: String, default: null }, // for HELD: where the money is (cash, bank…)
        debit: { type: Number, default: 0, min: 0 },
        credit: { type: Number, default: 0, min: 0 },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "safekeeping_ledger" }
);
ledgerSchema.index({ owner: 1, account: 1 });
ledgerSchema.index({ transaction: 1 });
ledgerSchema.plugin(appendOnly, { name: "Safekeeping ledger" });
export const SafekeepingLedger = mongoose.model("safekeeping_ledger", ledgerSchema);

/* Events — every non-money step too (requests, approvals, contact changes), append-only ─────── */
const eventSchema = new mongoose.Schema(
    {
        owner: { type: ObjectId, ref: "safekeeping_owners", required: true },
        transaction: { type: ObjectId, ref: "safekeeping_transactions", default: null },
        reference: { type: String, default: null },
        kind: { type: String, required: true }, // owner.created, owner.updated, tx.requested, tx.approved, tx.rejected, tx.completed, tx.cancelled, tx.reversed, recipient.confirmed
        byName: { type: String, required: true },
        by: { type: ObjectId, ref: "users", required: true },
        details: { type: mongoose.Schema.Types.Mixed, default: null },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "safekeeping_events" }
);
eventSchema.index({ owner: 1, createdAt: -1 });
eventSchema.plugin(appendOnly, { name: "Safekeeping activity" });
export const SafekeepingEvent = mongoose.model("safekeeping_events", eventSchema);

/* Settings ────────────────────────────────────────────────────────────────────────────────────── */
const settingsSchema = new mongoose.Schema(
    {
        _id: { type: String, default: "settings" },
        largeAmount: { type: Number, default: 100_000 }, // minor units; at or above → super admin approval (deposits and repayments excepted)
        withdrawalNeedsApproval: { type: Boolean, default: false },
        transferNeedsApproval: { type: Boolean, default: false },
        useNeedsApproval: { type: Boolean, default: true },
        updatedByName: { type: String, default: null },
    },
    { timestamps: true, collection: "safekeeping_settings" }
);
export const SafekeepingSettings = mongoose.model("safekeeping_settings", settingsSchema);
