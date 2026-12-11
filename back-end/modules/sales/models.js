import mongoose from "mongoose";
import { appendOnly } from "../products/models/appendOnly.js";
import { ALL_METHODS } from "../../../shared/paymentMethods.js";
import { PORTAL_DEFAULTS, PORTAL_KEYS } from "./portal.js";

/** One Boolean per customer-portal permission. `inherit`: null = use the store-wide setting. */
const portalShape = (inherit) => Object.fromEntries(PORTAL_KEYS.map((k) => [k, { type: Boolean, default: inherit ? null : PORTAL_DEFAULTS[k] }]));

const { ObjectId } = mongoose.Schema.Types;

/*
 * All money is in the currency's MINOR unit (e.g. cents) — integers only, see products/lib/money.js.
 *
 * Customer balance convention:  balance > 0  → the customer owes the store (debt)
 *                               balance < 0  → the store owes the customer (store credit)
 * The authoritative history is `customer_ledger` (append-only). The running totals on the customer
 * are updated in the SAME transaction as every ledger entry, so they always match it.
 */

/* Customers — people who buy. NOT system users: no email, password or login. */
/**
 * Account status (independent of credit rules):
 *   active    — can buy (within their credit rules)
 *   pending   — awaiting approval: can't buy unless allowPendingPurchases is on
 *   suspended — temporarily can't buy; existing debt stays payable
 *   cancelled — deactivated; existing debt stays payable; can be reactivated
 */
export const CUSTOMER_STATUSES = ["active", "pending", "suspended", "cancelled"];
const customerSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 120 },
        normalizedName: { type: String, required: true },
        phone: { type: String, trim: true, maxlength: 30, default: "" },
        phoneDigits: { type: String, default: "" }, // digits only, for duplicate checks and search
        address: { type: String, trim: true, maxlength: 300, default: "" },
        notes: { type: String, trim: true, maxlength: 1000, default: "" },
        isArchived: { type: Boolean, default: false },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },

        // Optional sign-in: only when staff give the customer an email. Otherwise a record only.
        user: { type: ObjectId, ref: "users", default: null },
        email: { type: String, trim: true, lowercase: true, maxlength: 200, default: "" },
        loginEnabled: { type: Boolean, default: false },

        accountStatus: { type: String, enum: CUSTOMER_STATUSES, default: "active" },
        statusReason: { type: String, default: "" },
        allowPendingPurchases: { type: Boolean, default: false },
        // Credit rules — each independent of the others and of the account status.
        creditAllowed: { type: Boolean, default: true }, // may new purchases become debt?
        // Permanent system record ("walking-customer"): one per database, locked against changes.
        systemKey: { type: String, default: null },
        debtLimit: { type: Number, default: null, min: 0 }, // max total debt (minor units); null = no limit
        blockWhenOverdue: { type: Boolean, default: false }, // no NEW debt while any debt is overdue
        // Customer discount: this % of each product's PROFIT MARGIN is taken off every line (services/discount.service.js).
        discountPercent: { type: Number, default: 0, min: 0, max: 100 },
        // What this customer may see/do when signed in; null = the store-wide setting.
        portal: { type: new mongoose.Schema(portalShape(true), { _id: false }), default: () => ({}) },

        balance: { type: Number, default: 0 }, // minor units; what the customer owes (debt). Never negative since the wallet.
        // Customer wallet (advance balance), minor units, never negative. Kept apart from debt: money in
        // it only pays an invoice when it is used for one. Every change is a wallet transaction.
        wallet: { type: Number, default: 0, min: 0 },
        totalPurchases: { type: Number, default: 0 },
        totalPaid: { type: Number, default: 0 }, // money actually received
        salesCount: { type: Number, default: 0 },
        lastPurchaseAt: { type: Date, default: null },
        lastPaymentAt: { type: Date, default: null },
    },
    { timestamps: true, collection: "customers" }
);
customerSchema.index({ normalizedName: 1 });
customerSchema.index({ systemKey: 1 }, { unique: true, partialFilterExpression: { systemKey: { $type: "string" } } });
customerSchema.index({ phoneDigits: 1 });
customerSchema.index({ user: 1 }, { unique: true, partialFilterExpression: { user: { $type: "objectId" } } });
customerSchema.index({ isArchived: 1, balance: -1 });
customerSchema.index({ lastPurchaseAt: -1 });
export const Customer = mongoose.model("customers", customerSchema);

/* Sales (invoices) — every sale keeps its original items, prices and discounts forever. */
const saleItemSchema = new mongoose.Schema(
    {
        product: { type: ObjectId, ref: "products", required: true },
        productName: { type: String, required: true },
        levelId: { type: ObjectId, required: true },
        levelName: { type: String, required: true },
        conversionToBaseUnit: { type: Number, required: true },
        quantity: { type: Number, required: true, min: 0 }, // 0 only on a line removed by an edit
        quantityBase: { type: Number, required: true, min: 0 },
        unitPrice: { type: Number, required: true, min: 0 },
        discount: { type: Number, default: 0, min: 0 },
        lineTotal: { type: Number, required: true, min: 0 },
        cost: { type: Number, default: 0, min: 0 }, // cost of goods at sale time (weighted average), minor units
        returnedQuantity: { type: Number, default: 0, min: 0 }, // in the sold packaging
        movement: { type: ObjectId, ref: "inventory_movements" },
        // A line removed when the invoice was edited stays in place (so line numbers in returns and
        // ticks never shift) with quantity 0.
        removed: { type: Boolean, default: false },
        // Did the customer take this product? true = ticked, null = unknown. Only after completion.
        taken: { type: Boolean, default: null },
        takenAt: { type: Date, default: null },
        takenByName: { type: String, default: null },
    },
    { _id: false }
);

/** Payment status. "pending" = never completed yet; "cancelled" = a pending invoice that was dropped. */
export const SALE_STATUSES = ["pending", "unpaid", "partial", "paid", "returned", "cancelled"];
/**
 * Stage: pending → completed. A new invoice is PENDING (stock held, nothing owed yet) until the
 * customer pays or the rest is registered as debt. Editing a completed invoice so its total goes up
 * makes it pending again for the difference (pendingAmount) until that is paid or registered as debt.
 */
export const SALE_STAGES = ["pending", "completed", "cancelled"];
const saleSchema = new mongoose.Schema(
    {
        invoiceNumber: { type: String, required: true },
        customer: { type: ObjectId, ref: "customers", default: null }, // null = walk-in, always fully paid
        customerName: { type: String, default: "Walk-in customer" }, // snapshot
        customerPhone: { type: String, default: "" },
        channel: { type: String, enum: ["retail", "wholesale"], default: "wholesale" }, // history only: one selling price now
        items: { type: [saleItemSchema], required: true },
        subtotal: { type: Number, required: true, min: 0 }, // Σ line totals
        discount: { type: Number, default: 0, min: 0 }, // invoice-level discount
        total: { type: Number, required: true, min: 0 },
        costOfGoods: { type: Number, default: 0, min: 0 },
        returnedAmount: { type: Number, default: 0, min: 0 }, // value of returned goods (reduces the sale)
        returnedCost: { type: Number, default: 0, min: 0 }, // cost of goods that came back into stock
        paidAtSale: { type: Number, default: 0, min: 0 }, // money received at the till
        creditApplied: { type: Number, default: 0, min: 0 }, // store credit used automatically
        amountPaid: { type: Number, default: 0, min: 0 }, // paidAtSale + creditApplied + later allocations
        balanceDue: { type: Number, default: 0, min: 0 },
        status: { type: String, enum: SALE_STATUSES, required: true },
        stage: { type: String, enum: SALE_STAGES, default: "completed" },
        walkIn: { type: Boolean, default: false }, // sold to Walking Customer (paid in full, no account)
        // Who it actually was, typed at the till for a Walking Customer sale — on this invoice only, never a customer record.
        contactName: { type: String, default: "" },
        contactPhone: { type: String, default: "" },
        // Part of `total` not yet paid or registered as debt: not in balanceDue, the ledger or revenue.
        pendingAmount: { type: Number, default: 0, min: 0 },
        pendingCost: { type: Number, default: 0, min: 0 }, // cost of goods belonging to pendingAmount
        completedAt: { type: Date, default: null }, // first completion
        rev: { type: Number, default: 0 }, // bumped on every edit/completion (optimistic concurrency)
        changes: {
            type: [
                new mongoose.Schema(
                    { at: { type: Date, default: Date.now }, byName: String, kind: String, oldTotal: Number, newTotal: Number, summary: [String], note: String },
                    { _id: false }
                ),
            ],
            default: [],
        },
        dueDate: { type: Date, default: null },
        notes: { type: String, default: "" },
        soldBy: { type: ObjectId, ref: "users", required: true },
        soldByName: { type: String, required: true },
        idempotencyKey: { type: String, default: null },
    },
    { timestamps: true, collection: "sales" }
);
saleSchema.index({ invoiceNumber: 1 }, { unique: true });
saleSchema.index({ customer: 1, createdAt: -1 });
saleSchema.index({ customer: 1, balanceDue: 1, createdAt: 1 });
saleSchema.index({ balanceDue: 1, dueDate: 1 });
saleSchema.index({ createdAt: -1 });
saleSchema.index({ stage: 1, createdAt: -1 });
saleSchema.index({ soldBy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
export const Sale = mongoose.model("sales", saleSchema);

/* Payments (receipts) — every amount of money received, including cash paid at the till. */
const paymentSchema = new mongoose.Schema(
    {
        receiptNumber: { type: String, required: true },
        customer: { type: ObjectId, ref: "customers", default: null },
        customerName: { type: String, default: "Walk-in customer" },
        source: { type: String, enum: ["sale", "payment", "deposit"], required: true }, // at the till, later, or an advance into the wallet
        amount: { type: Number, required: true, min: 1 },
        method: { type: String, enum: ALL_METHODS, required: true },
        paidAt: { type: Date, required: true },
        reference: { type: String, default: "" },
        notes: { type: String, default: "" },
        allocations: [{ _id: false, sale: { type: ObjectId, ref: "sales" }, invoiceNumber: String, amount: Number }],
        creditAdded: { type: Number, default: 0, min: 0 }, // part beyond the debt → store credit
        balanceAfter: { type: Number, default: null }, // customer's balance right after this payment (minor units)
        // The next payment agreed when this payment was registered (a promise — not money).
        agreement: { type: ObjectId, ref: "payment_agreements", default: null },
        nextPaymentDate: { type: Date, default: null },
        nextPaymentAmount: { type: Number, default: null },
        receivedBy: { type: ObjectId, ref: "users", required: true },
        receivedByName: { type: String, required: true },
        idempotencyKey: { type: String, default: null },
        // Reversal is the only change ever made to a payment, and only once.
        reversedAt: { type: Date, default: null },
        reversedBy: { type: ObjectId, ref: "users", default: null },
        reversedByName: { type: String, default: null },
        reversalReason: { type: String, default: null },
    },
    { timestamps: true, collection: "payments" }
);
paymentSchema.index({ receiptNumber: 1 }, { unique: true });
paymentSchema.index({ customer: 1, paidAt: -1 });
paymentSchema.index({ paidAt: -1 });
paymentSchema.index({ receivedBy: 1, paidAt: -1 });
paymentSchema.index({ receivedBy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
export const Payment = mongoose.model("payments", paymentSchema);

/* Customer ledger — append-only. amount > 0 increases what the customer owes. */
export const LEDGER_TYPES = ["SALE", "PAYMENT", "PAYMENT_REVERSAL", "RETURN", "REFUND", "WALLET_PAYMENT", "TO_WALLET"];
const ledgerSchema = new mongoose.Schema(
    {
        customer: { type: ObjectId, ref: "customers", required: true },
        type: { type: String, enum: LEDGER_TYPES, required: true },
        amount: { type: Number, required: true }, // signed, minor units
        balanceAfter: { type: Number, required: true },
        sale: { type: ObjectId, ref: "sales", default: null },
        payment: { type: ObjectId, ref: "payments", default: null },
        reference: { type: String, default: "" }, // invoice / receipt number
        description: { type: String, default: "" },
        actor: { type: ObjectId, ref: "users", required: true },
        actorName: { type: String, required: true },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "customer_ledger" }
);
ledgerSchema.index({ customer: 1, createdAt: 1, _id: 1 });
// A payment can be reversed at most once.
ledgerSchema.index({ payment: 1, type: 1 }, { unique: true, partialFilterExpression: { type: "PAYMENT_REVERSAL" } });
ledgerSchema.plugin(appendOnly, { name: "Customer ledger" });
export const LedgerEntry = mongoose.model("customer_ledger", ledgerSchema);

/*
 * Customer wallet transactions — append-only. amount > 0 adds to the wallet, < 0 takes from it.
 *   DEPOSIT       money given in advance (a receipt, no invoice)
 *   OVERPAYMENT   more than an invoice needed — the extra (source invoice + receipt)
 *   RETURN_CREDIT goods returned, refunded into the wallet (source invoice + return)
 *   PURCHASE      wallet money used to pay an invoice
 *   REFUND        wallet money given back to the customer
 *   ADJUSTMENT    authorised correction, with a reason
 *   REVERSAL      a deposit/overpayment taken back because its receipt was reversed
 *   CARRIED_OVER  store credit that existed before the wallet, moved into it
 */
export const WALLET_TYPES = ["DEPOSIT", "OVERPAYMENT", "RETURN_CREDIT", "PURCHASE", "REFUND", "ADJUSTMENT", "REVERSAL", "CARRIED_OVER"];
const walletSchema = new mongoose.Schema(
    {
        customer: { type: ObjectId, ref: "customers", required: true },
        customerName: { type: String, required: true },
        type: { type: String, enum: WALLET_TYPES, required: true },
        amount: { type: Number, required: true }, // signed, minor units
        balanceAfter: { type: Number, required: true, min: 0 },
        sale: { type: ObjectId, ref: "sales", default: null },
        invoiceNumber: { type: String, default: "" },
        payment: { type: ObjectId, ref: "payments", default: null },
        receiptNumber: { type: String, default: "" },
        returnNumber: { type: String, default: "" },
        method: { type: String, default: null }, // how money came in / went out (deposits, refunds)
        cashOut: { type: Number, default: 0 }, // refunds: money paid back to the customer, by any method
        reference: { type: String, default: "" },
        reason: { type: String, default: "" },
        actor: { type: ObjectId, ref: "users", required: true },
        actorName: { type: String, required: true },
        idempotencyKey: { type: String, default: null },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "customer_wallet" }
);
walletSchema.index({ customer: 1, createdAt: -1, _id: -1 });
walletSchema.index({ actor: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
walletSchema.plugin(appendOnly, { name: "Customer wallet" });
export const WalletTransaction = mongoose.model("customer_wallet", walletSchema);

/* Returns & cancellations — append-only. A cancelled sale is a return of everything. */
const returnItemSchema = new mongoose.Schema(
    {
        itemIndex: { type: Number, required: true },
        productName: String,
        levelName: String,
        quantity: { type: Number, required: true, min: 1 },
        amount: { type: Number, required: true, min: 0 }, // value credited, minor units
        cost: { type: Number, default: 0 }, // cost of goods back in stock (0 if not restocked)
        restocked: { type: Boolean, default: true },
        movement: { type: ObjectId, ref: "inventory_movements", default: null },
    },
    { _id: false }
);
export const REFUND_METHODS = ["none", "cash", "store_credit"];
const saleReturnSchema = new mongoose.Schema(
    {
        returnNumber: { type: String, required: true },
        sale: { type: ObjectId, ref: "sales", required: true },
        invoiceNumber: { type: String, required: true },
        customer: { type: ObjectId, ref: "customers", default: null },
        customerName: { type: String, required: true },
        kind: { type: String, enum: ["return", "cancel", "edit"], required: true }, // edit = money given back after an invoice edit
        items: { type: [returnItemSchema], required: true },
        amount: { type: Number, required: true, min: 0 }, // total value returned
        reducedDebt: { type: Number, default: 0, min: 0 }, // part that just cancels what was still owed
        refundAmount: { type: Number, default: 0, min: 0 }, // part already paid → given back
        refundMethod: { type: String, enum: REFUND_METHODS, default: "none" },
        refundPaymentMethod: { type: String, default: null }, // how the money was given back (refundMethod "cash" = money back, by any method)
        reason: { type: String, required: true },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },
        idempotencyKey: { type: String, default: null },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "sale_returns" }
);
saleReturnSchema.index({ returnNumber: 1 }, { unique: true });
saleReturnSchema.index({ sale: 1, createdAt: 1 });
saleReturnSchema.index({ createdAt: -1 });
saleReturnSchema.index({ createdBy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
saleReturnSchema.plugin(appendOnly, { name: "Sale return" });
export const SaleReturn = mongoose.model("sale_returns", saleReturnSchema);

const salesSettingsSchema = new mongoose.Schema(
    {
        _id: { type: String, default: "settings" },
        defaultDueDays: { type: Number, default: 30, min: 0, max: 365 },
        reminderDaysBefore: { type: Number, default: 2, min: 0, max: 30 }, // payment agreements: remind this many days ahead
        portal: { type: new mongoose.Schema(portalShape(false), { _id: false }), default: () => ({}) }, // customer permissions (store-wide)
    },
    { timestamps: true, collection: "sales_settings" }
);
export const SalesSettings = mongoose.model("sales_settings", salesSettingsSchema);

/* Internal notes about a customer (never shown to the customer). Append-only. */
export const NOTE_KINDS = ["general", "agreement", "condition", "restriction", "debt"];
const customerNoteSchema = new mongoose.Schema(
    {
        customer: { type: ObjectId, ref: "customers", required: true },
        kind: { type: String, enum: NOTE_KINDS, default: "general" },
        text: { type: String, required: true, trim: true, maxlength: 2000 },
        sale: { type: ObjectId, ref: "sales", default: null }, // a note about one debt/invoice
        invoiceNumber: { type: String, default: null },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "customer_notes" }
);
customerNoteSchema.index({ customer: 1, createdAt: -1 });
customerNoteSchema.plugin(appendOnly, { name: "Customer note" });
export const CustomerNote = mongoose.model("customer_notes", customerNoteSchema);

/* Everything important that happens to a customer's account: what changed, from what, to what, who, why. */
const customerActivitySchema = new mongoose.Schema(
    {
        customer: { type: ObjectId, ref: "customers", required: true },
        action: { type: String, required: true }, // e.g. status.change, credit.change, payment.received, override
        field: { type: String, default: null },
        previousValue: { type: mongoose.Schema.Types.Mixed, default: null },
        newValue: { type: mongoose.Schema.Types.Mixed, default: null },
        reason: { type: String, default: "" },
        reference: { type: String, default: "" }, // invoice / receipt number
        actor: { type: ObjectId, ref: "users", required: true },
        actorName: { type: String, required: true },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "customer_activity" }
);
customerActivitySchema.index({ customer: 1, createdAt: -1 });
customerActivitySchema.plugin(appendOnly, { name: "Customer activity" });
export const CustomerActivity = mongoose.model("customer_activity", customerActivitySchema);

/**
 * Payment agreements — a customer's PROMISE to pay (next date and/or amount). Never money: only
 * registered payments reduce debt. One active agreement per customer; replaced/closed ones stay as
 * history (status changes only, never deleted).
 */
export const AGREEMENT_STATUSES = ["active", "kept", "partly_kept", "replaced", "cancelled"];
const agreementSchema = new mongoose.Schema(
    {
        customer: { type: ObjectId, ref: "customers", required: true },
        dueDate: { type: Date, default: null }, // null = no date agreed (no reminders)
        expectedAmount: { type: Number, default: null, min: 0 }, // minor units; null = any amount
        notes: { type: String, trim: true, maxlength: 1000, default: "" },
        status: { type: String, enum: AGREEMENT_STATUSES, default: "active" },
        madeWithPayment: { type: ObjectId, ref: "payments", default: null },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },
        closedAt: { type: Date, default: null },
        closedByName: { type: String, default: null },
        closeReason: { type: String, default: "" },
        paidTowards: { type: Number, default: 0 }, // payments registered while it was active (minor units)
        reminders: {
            before: { type: Date, default: null },
            due: { type: Date, default: null },
            lastOverdue: { type: Date, default: null },
        },
    },
    { timestamps: true, collection: "payment_agreements" }
);
agreementSchema.index({ customer: 1, createdAt: -1 });
agreementSchema.index({ customer: 1 }, { unique: true, partialFilterExpression: { status: "active" } }); // one active promise per customer
agreementSchema.index({ status: 1, dueDate: 1 });
export const PaymentAgreement = mongoose.model("payment_agreements", agreementSchema);

/**
 * Order requests — sent by a signed-in customer from their cart. A request holds no stock and owes
 * nothing; staff approve it into a PENDING invoice (stock held) or reject it with a reason.
 */
export const ORDER_STATUSES = ["pending", "approved", "rejected", "cancelled"];
const orderItemSchema = new mongoose.Schema(
    {
        product: { type: ObjectId, ref: "products", required: true },
        productName: { type: String, required: true },
        levelId: { type: ObjectId, required: true },
        levelName: { type: String, required: true },
        quantity: { type: Number, required: true, min: 1 },
        unitPrice: { type: Number, required: true, min: 0 }, // price shown when requested (the invoice uses the price at approval)
        lineTotal: { type: Number, required: true, min: 0 },
    },
    { _id: false }
);
const orderRequestSchema = new mongoose.Schema(
    {
        orderNumber: { type: String, required: true },
        customer: { type: ObjectId, ref: "customers", required: true },
        customerName: { type: String, required: true },
        user: { type: ObjectId, ref: "users", required: true },
        items: { type: [orderItemSchema], required: true },
        total: { type: Number, required: true, min: 0 },
        note: { type: String, trim: true, maxlength: 500, default: "" },
        status: { type: String, enum: ORDER_STATUSES, default: "pending" },
        sale: { type: ObjectId, ref: "sales", default: null },
        invoiceNumber: { type: String, default: null },
        decidedBy: { type: ObjectId, ref: "users", default: null },
        decidedByName: { type: String, default: null },
        decidedAt: { type: Date, default: null },
        reason: { type: String, default: "" },
        idempotencyKey: { type: String, default: null },
    },
    { timestamps: true, collection: "order_requests" }
);
orderRequestSchema.index({ orderNumber: 1 }, { unique: true });
orderRequestSchema.index({ status: 1, createdAt: -1 });
orderRequestSchema.index({ customer: 1, createdAt: -1 });
orderRequestSchema.index({ user: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
export const OrderRequest = mongoose.model("order_requests", orderRequestSchema);
