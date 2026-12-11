import mongoose from "mongoose";
import { ALL_METHODS } from "../../../shared/paymentMethods.js";
import { appendOnly } from "../../models/appendOnly.js";

const { ObjectId } = mongoose.Schema.Types;

/*
 * Partnerships & monthly profit distribution. Money in the currency's minor unit (integers);
 * profit shares in basis points (10000 = 100%, so 33.33% is 3333).
 *
 *   Partner             who owns the business. Each share is worked out from the money the partner put
 *                       in (investment ÷ all active partners' investments). The Owner partner exists from
 *                       the start with 100%. Paying profit never changes the share or the investment.
 *   PartnerCapital      every change to a partner's money (first amount, increases, decreases): append-only.
 *   ProfitDistribution  one finalized month: the figures, the reserve and each partner's amount, frozen
 *                       when finalized. Later changes to shares never touch it. A wrong one with no
 *                       payments can be VOIDED (kept, with a reason) and the month finalized again.
 *   PartnerPayment      money paid to a partner against one month's profit. Several per month are fine.
 *                       A mistake is VOIDED with a reason, never deleted.
 *   PartnershipEvent    append-only audit trail of everything above.
 */

export const RESERVE_TYPES = ["fixed", "percent"];

const partnerSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 120 },
        normalizedName: { type: String, required: true },
        phone: { type: String, trim: true, maxlength: 30, default: "" },
        email: { type: String, trim: true, maxlength: 120, default: "" },
        address: { type: String, trim: true, maxlength: 300, default: "" },
        notes: { type: String, trim: true, maxlength: 1000, default: "" },
        investment: { type: Number, default: 0, min: 0 }, // capital put in: never paid out as profit
        shareBp: { type: Number, default: 0, min: 0, max: 10_000 }, // worked out from the investments, never typed
        isOwner: { type: Boolean, default: false }, // the shop owner: created automatically, can't be deactivated
        user: { type: ObjectId, ref: "users", default: null }, // the partner's sign-in (role "partner"), if any
        loginEnabled: { type: Boolean, default: false },
        joinedAt: { type: Date, default: null },
        isActive: { type: Boolean, default: true },
        deactivatedAt: { type: Date, default: null },
        deactivatedByName: { type: String, default: null },
        deactivationReason: { type: String, default: null },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },
    },
    { timestamps: true, collection: "partners" }
);
partnerSchema.index({ normalizedName: 1 });
partnerSchema.index({ isActive: 1, name: 1 });
partnerSchema.index({ isOwner: 1 }, { unique: true, partialFilterExpression: { isOwner: true } });
partnerSchema.index({ user: 1 }, { unique: true, partialFilterExpression: { user: { $type: "objectId" } } });
export const Partner = mongoose.model("partners", partnerSchema);

const capitalSchema = new mongoose.Schema(
    {
        partner: { type: ObjectId, ref: "partners", required: true },
        partnerName: { type: String, required: true },
        kind: { type: String, enum: ["initial", "increase", "decrease"], required: true },
        amount: { type: Number, required: true, min: 0 },
        before: { type: Number, required: true },
        after: { type: Number, required: true },
        shareBefore: { type: Number, default: 0 }, // basis points
        shareAfter: { type: Number, default: 0 },
        date: { type: Date, required: true },
        reason: { type: String, default: "" },
        by: { type: ObjectId, ref: "users", default: null },
        byName: { type: String, required: true },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "partner_capital" }
);
capitalSchema.index({ partner: 1, createdAt: -1 });
appendOnly(capitalSchema, { name: "Partner money" });
export const PartnerCapital = mongoose.model("partner_capital", capitalSchema);

const settingsSchema = new mongoose.Schema(
    {
        _id: { type: String, default: "settings" },
        reserveType: { type: String, enum: RESERVE_TYPES, default: "percent" }, // the shop's part is a percentage
        reserveFixed: { type: Number, default: 0, min: 0 }, // minor units
        reservePercentBp: { type: Number, default: 0, min: 0, max: 10_000 },
        autoFinalize: { type: Boolean, default: false }, // finalize last month automatically on the 1st
        updatedByName: { type: String, default: null },
    },
    { timestamps: true, collection: "partnership_settings" }
);
export const PartnershipSettings = mongoose.model("partnership_settings", settingsSchema);

const allocationSchema = new mongoose.Schema(
    {
        partner: { type: ObjectId, ref: "partners", required: true },
        partnerName: { type: String, required: true }, // snapshot
        shareBp: { type: Number, required: true },
        amount: { type: Number, required: true, min: 0 },
        paid: { type: Number, default: 0, min: 0 },
        lastPaidAt: { type: Date, default: null },
    },
    { _id: false }
);

const distributionSchema = new mongoose.Schema(
    {
        number: { type: String, required: true }, // PD-2026-11, PD-2026-11-2 after a void
        period: { type: String, required: true }, // 2026-11
        year: { type: Number, required: true },
        month: { type: Number, required: true },
        from: { type: Date, required: true },
        to: { type: Date, required: true },
        figures: {
            salesCount: { type: Number, default: 0 },
            revenue: { type: Number, required: true },
            costOfGoods: { type: Number, required: true },
            grossProfit: { type: Number, required: true },
            expenses: { type: Number, required: true },
            netProfit: { type: Number, required: true }, // may be negative (a loss)
        },
        reserve: {
            type: { type: String, enum: [...RESERVE_TYPES, "manual"], required: true },
            value: { type: Number, default: 0 }, // minor units (fixed/manual) or basis points (percent)
            amount: { type: Number, required: true, min: 0 },
        },
        distributable: { type: Number, required: true, min: 0 },
        allocations: { type: [allocationSchema], default: [] },
        status: { type: String, enum: ["final", "voided"], default: "final" },
        note: { type: String, default: "" },
        auto: { type: Boolean, default: false },
        finalizedBy: { type: ObjectId, ref: "users", default: null },
        finalizedByName: { type: String, required: true },
        finalizedAt: { type: Date, required: true },
        voidedAt: { type: Date, default: null },
        voidedByName: { type: String, default: null },
        voidReason: { type: String, default: null },
    },
    { timestamps: true, collection: "profit_distributions" }
);
// One finalized distribution per month: a second one is refused by the database itself.
distributionSchema.index({ period: 1 }, { unique: true, partialFilterExpression: { status: "final" } });
distributionSchema.index({ number: 1 }, { unique: true });
distributionSchema.index({ year: 1, month: 1 });
distributionSchema.index({ "allocations.partner": 1 });
export const ProfitDistribution = mongoose.model("profit_distributions", distributionSchema);

const paymentSchema = new mongoose.Schema(
    {
        number: { type: String, required: true }, // PP-000001
        distribution: { type: ObjectId, ref: "profit_distributions", required: true },
        period: { type: String, required: true },
        partner: { type: ObjectId, ref: "partners", required: true },
        partnerName: { type: String, required: true },
        amount: { type: Number, required: true, min: 1 },
        method: { type: String, enum: ALL_METHODS, required: true },
        paidAt: { type: Date, required: true },
        reference: { type: String, trim: true, maxlength: 80, default: "" },
        note: { type: String, trim: true, maxlength: 300, default: "" },
        // What was still owed for that month after this payment (for the receipt).
        remainingAfter: { type: Number, default: 0 },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },
        idempotencyKey: { type: String, default: null },
        voidedAt: { type: Date, default: null },
        voidedByName: { type: String, default: null },
        voidReason: { type: String, default: null },
    },
    { timestamps: true, collection: "partner_payments" }
);
paymentSchema.index({ number: 1 }, { unique: true });
paymentSchema.index({ partner: 1, paidAt: -1 });
paymentSchema.index({ distribution: 1 });
paymentSchema.index({ paidAt: -1 });
paymentSchema.index({ createdBy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
export const PartnerPayment = mongoose.model("partner_payments", paymentSchema);

const eventSchema = new mongoose.Schema(
    {
        kind: { type: String, required: true }, // partner.created, shares.changed, distribution.finalized, payment.recorded, …
        partner: { type: ObjectId, ref: "partners", default: null },
        distribution: { type: ObjectId, ref: "profit_distributions", default: null },
        payment: { type: ObjectId, ref: "partner_payments", default: null },
        period: { type: String, default: null },
        by: { type: ObjectId, ref: "users", default: null },
        byName: { type: String, required: true },
        details: { type: mongoose.Schema.Types.Mixed, default: null },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "partnership_events" }
);
eventSchema.index({ createdAt: -1 });
eventSchema.index({ partner: 1, createdAt: -1 });
appendOnly(eventSchema, { name: "Partnership" });
export const PartnershipEvent = mongoose.model("partnership_events", eventSchema);
