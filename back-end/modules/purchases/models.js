import mongoose from "mongoose";
import { appendOnly } from "../products/models/appendOnly.js";

const { ObjectId } = mongoose.Schema.Types;

/*
 * Suppliers & purchases. Money in the currency's minor unit (integers).
 * Supplier balance convention:  balance > 0 → the store owes the supplier
 *                               balance < 0 → the supplier owes the store (an advance / prepayment)
 * Authoritative history: `supplier_ledger` (append-only); running totals updated in the same transaction.
 */

const supplierSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 120 },
        normalizedName: { type: String, required: true },
        phone: { type: String, trim: true, maxlength: 30, default: "" },
        phoneDigits: { type: String, default: "" },
        address: { type: String, trim: true, maxlength: 300, default: "" },
        notes: { type: String, trim: true, maxlength: 1000, default: "" },
        isArchived: { type: Boolean, default: false },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },
        // Permanent system record ("unknown-supplier"): one per database, locked against changes.
        systemKey: { type: String, default: null },
        balance: { type: Number, default: 0 },
        totalPurchases: { type: Number, default: 0 },
        totalPaid: { type: Number, default: 0 },
        purchasesCount: { type: Number, default: 0 },
        lastPurchaseAt: { type: Date, default: null },
        lastPaymentAt: { type: Date, default: null },
    },
    { timestamps: true, collection: "suppliers" }
);
supplierSchema.index({ normalizedName: 1 });
supplierSchema.index({ systemKey: 1 }, { unique: true, partialFilterExpression: { systemKey: { $type: "string" } } });
supplierSchema.index({ phoneDigits: 1 });
supplierSchema.index({ isArchived: 1, balance: -1 });
export const Supplier = mongoose.model("suppliers", supplierSchema);

const purchaseItemSchema = new mongoose.Schema(
    {
        product: { type: ObjectId, ref: "products", required: true },
        productName: { type: String, required: true },
        levelId: { type: ObjectId, required: true },
        levelName: { type: String, required: true },
        conversionToBaseUnit: { type: Number, required: true },
        quantity: { type: Number, required: true, min: 1 },
        quantityBase: { type: Number, required: true, min: 1 },
        unitCost: { type: Number, required: true, min: 0 }, // per purchased packaging, minor units
        lineTotal: { type: Number, required: true, min: 0 },
        expiresAt: { type: Date, default: null },
        batchNumber: { type: String, default: "" },
        // Ticked when the goods were physically checked in (null = not confirmed yet).
        received: { type: Boolean, default: null },
        receivedAt: { type: Date, default: null },
        receivedByName: { type: String, default: null },
        movement: { type: ObjectId, ref: "inventory_movements" },
        returnedQuantity: { type: Number, default: 0, min: 0 }, // sent back to the supplier, in the purchased packaging
    },
    { _id: false }
);
const purchaseSchema = new mongoose.Schema(
    {
        purchaseNumber: { type: String, required: true },
        supplier: { type: ObjectId, ref: "suppliers", required: true },
        supplierName: { type: String, required: true },
        supplierInvoice: { type: String, default: "" }, // the supplier's own invoice number
        // Who it actually was, typed for an Unknown Supplier purchase — on this purchase only, never a supplier record.
        contactName: { type: String, default: "" },
        contactPhone: { type: String, default: "" },
        items: { type: [purchaseItemSchema], required: true },
        subtotal: { type: Number, required: true, min: 0 },
        discount: { type: Number, default: 0, min: 0 },
        total: { type: Number, required: true, min: 0 },
        paidAtPurchase: { type: Number, default: 0, min: 0 },
        advanceApplied: { type: Number, default: 0, min: 0 },
        amountPaid: { type: Number, default: 0, min: 0 },
        balanceDue: { type: Number, default: 0, min: 0 },
        returnedAmount: { type: Number, default: 0, min: 0 }, // value sent back to the supplier (reduces the purchase)
        status: { type: String, enum: ["unpaid", "partial", "paid", "returned"], required: true },
        dueDate: { type: Date, default: null },
        notes: { type: String, default: "" },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },
        idempotencyKey: { type: String, default: null },
    },
    { timestamps: true, collection: "purchases" }
);
purchaseSchema.index({ purchaseNumber: 1 }, { unique: true });
purchaseSchema.index({ supplier: 1, createdAt: -1 });
purchaseSchema.index({ supplier: 1, balanceDue: 1, createdAt: 1 });
purchaseSchema.index({ createdAt: -1 });
purchaseSchema.index({ createdBy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
export const Purchase = mongoose.model("purchases", purchaseSchema);

const supplierPaymentSchema = new mongoose.Schema(
    {
        paymentNumber: { type: String, required: true },
        supplier: { type: ObjectId, ref: "suppliers", required: true },
        supplierName: { type: String, required: true },
        source: { type: String, enum: ["purchase", "payment"], required: true },
        amount: { type: Number, required: true, min: 1 },
        method: { type: String, required: true },
        paidAt: { type: Date, required: true },
        reference: { type: String, default: "" },
        notes: { type: String, default: "" },
        allocations: [{ _id: false, purchase: { type: ObjectId, ref: "purchases" }, purchaseNumber: String, amount: Number }],
        advanceAdded: { type: Number, default: 0, min: 0 },
        paidBy: { type: ObjectId, ref: "users", required: true },
        paidByName: { type: String, required: true },
        idempotencyKey: { type: String, default: null },
        reversedAt: { type: Date, default: null },
        reversedBy: { type: ObjectId, ref: "users", default: null },
        reversedByName: { type: String, default: null },
        reversalReason: { type: String, default: null },
    },
    { timestamps: true, collection: "supplier_payments" }
);
supplierPaymentSchema.index({ paymentNumber: 1 }, { unique: true });
supplierPaymentSchema.index({ supplier: 1, paidAt: -1 });
supplierPaymentSchema.index({ paidAt: -1 });
supplierPaymentSchema.index({ paidBy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
export const SupplierPayment = mongoose.model("supplier_payments", supplierPaymentSchema);

const supplierLedgerSchema = new mongoose.Schema(
    {
        supplier: { type: ObjectId, ref: "suppliers", required: true },
        type: { type: String, enum: ["PURCHASE", "PAYMENT", "PAYMENT_REVERSAL", "RETURN", "REFUND"], required: true },
        amount: { type: Number, required: true }, // + increases what the store owes
        balanceAfter: { type: Number, required: true },
        purchase: { type: ObjectId, ref: "purchases", default: null },
        payment: { type: ObjectId, ref: "supplier_payments", default: null },
        reference: { type: String, default: "" },
        description: { type: String, default: "" },
        actor: { type: ObjectId, ref: "users", required: true },
        actorName: { type: String, required: true },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "supplier_ledger" }
);
supplierLedgerSchema.index({ supplier: 1, createdAt: 1, _id: 1 });
supplierLedgerSchema.index({ payment: 1, type: 1 }, { unique: true, partialFilterExpression: { type: "PAYMENT_REVERSAL" } });
supplierLedgerSchema.plugin(appendOnly, { name: "Supplier ledger" });
export const SupplierLedger = mongoose.model("supplier_ledger", supplierLedgerSchema);

/*
 * Returns to the supplier (and cancelled purchases). Append-only. Stock leaves the delivery it came
 * in with, at that purchase's cost. The value first cancels what the store still owed on that purchase;
 * anything already paid becomes supplier credit (an advance) or is refunded in cash by the supplier.
 */
export const PURCHASE_REFUND_METHODS = ["none", "credit", "cash"];
const purchaseReturnItemSchema = new mongoose.Schema(
    {
        itemIndex: { type: Number, required: true },
        productName: String,
        levelName: String,
        quantity: { type: Number, required: true, min: 1 },
        amount: { type: Number, required: true, min: 0 }, // value returned (minor units)
        movement: { type: ObjectId, ref: "inventory_movements" },
    },
    { _id: false }
);
const purchaseReturnSchema = new mongoose.Schema(
    {
        returnNumber: { type: String, required: true },
        purchase: { type: ObjectId, ref: "purchases", required: true },
        purchaseNumber: { type: String, required: true },
        supplier: { type: ObjectId, ref: "suppliers", required: true },
        supplierName: { type: String, required: true },
        kind: { type: String, enum: ["return", "cancel"], required: true },
        items: { type: [purchaseReturnItemSchema], required: true },
        amount: { type: Number, required: true, min: 0 },
        reducedDebt: { type: Number, default: 0, min: 0 },
        refundAmount: { type: Number, default: 0, min: 0 },
        refundMethod: { type: String, enum: PURCHASE_REFUND_METHODS, default: "none" },
        reason: { type: String, required: true },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },
        idempotencyKey: { type: String, default: null },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "purchase_returns" }
);
purchaseReturnSchema.index({ returnNumber: 1 }, { unique: true });
purchaseReturnSchema.index({ purchase: 1, createdAt: 1 });
purchaseReturnSchema.index({ createdBy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
purchaseReturnSchema.plugin(appendOnly, { name: "Purchase return" });
export const PurchaseReturn = mongoose.model("purchase_returns", purchaseReturnSchema);
