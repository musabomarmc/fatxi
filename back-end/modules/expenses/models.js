import mongoose from "mongoose";
import { appendOnly } from "../products/models/appendOnly.js";

const { ObjectId } = mongoose.Schema.Types;

/*
 * Expenses & the cash register. Money in the currency's minor unit (integers).
 *   - Expenses (EXP-000001) are never deleted: a mistake is VOIDED with a reason.
 *   - Cash sessions (CSH-000001): one open drawer at a time. Opened with a float, closed with the
 *     counted cash; the expected amount is worked out from every cash movement in the session.
 *   - Cash entries: money put into or taken out of the drawer for other reasons (append-only).
 */

export const EXPENSE_METHODS = ["cash", "evc_plus", "edahab", "merchant", "somnet", "bank_transfer", "mobile_money", "other"];
export const DEFAULT_CATEGORIES = ["Rent", "Salaries", "Wages" , "Electricity", "Water", "Transport", "Repairs & maintenance", "Shop supplies", "Taxes & fees", "Other"];

const categorySchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 60 },
        normalizedName: { type: String, required: true },
        isArchived: { type: Boolean, default: false },
    },
    { timestamps: true, collection: "expense_categories" }
);
categorySchema.index({ normalizedName: 1 }, { unique: true });
export const ExpenseCategory = mongoose.model("expense_categories", categorySchema);

const expenseSchema = new mongoose.Schema(
    {
        expenseNumber: { type: String, required: true },
        category: { type: ObjectId, ref: "expense_categories", required: true },
        categoryName: { type: String, required: true },
        amount: { type: Number, required: true, min: 1 },
        method: { type: String, enum: EXPENSE_METHODS, required: true },
        spentAt: { type: Date, required: true },
        description: { type: String, trim: true, maxlength: 300, default: "" },
        payee: { type: String, trim: true, maxlength: 120, default: "" },
        reference: { type: String, trim: true, maxlength: 80, default: "" },
        createdBy: { type: ObjectId, ref: "users", required: true },
        createdByName: { type: String, required: true },
        idempotencyKey: { type: String, default: null },
        voidedAt: { type: Date, default: null },
        voidedBy: { type: ObjectId, ref: "users", default: null },
        voidedByName: { type: String, default: null },
        voidReason: { type: String, default: null },
    },
    { timestamps: true, collection: "expenses" }
);
expenseSchema.index({ expenseNumber: 1 }, { unique: true });
expenseSchema.index({ spentAt: -1 });
expenseSchema.index({ category: 1, spentAt: -1 });
expenseSchema.index({ createdAt: -1 });
expenseSchema.index({ createdBy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
export const Expense = mongoose.model("expenses", expenseSchema);

const cashSessionSchema = new mongoose.Schema(
    {
        sessionNumber: { type: String, required: true },
        status: { type: String, enum: ["open", "closed"], required: true },
        openingFloat: { type: Number, required: true, min: 0 },
        openedAt: { type: Date, required: true },
        openedBy: { type: ObjectId, ref: "users", required: true },
        openedByName: { type: String, required: true },
        openingNotes: { type: String, default: "" },
        closedAt: { type: Date, default: null },
        closedBy: { type: ObjectId, ref: "users", default: null },
        closedByName: { type: String, default: null },
        countedCash: { type: Number, default: null },
        expectedCash: { type: Number, default: null },
        difference: { type: Number, default: null }, // counted − expected (− = short, + = over)
        breakdown: { type: Object, default: null }, // snapshot of the cash movements at closing
        closingNotes: { type: String, default: "" },
    },
    { timestamps: true, collection: "cash_sessions" }
);
cashSessionSchema.index({ sessionNumber: 1 }, { unique: true });
cashSessionSchema.index({ status: 1 }, { unique: true, partialFilterExpression: { status: "open" } });
cashSessionSchema.index({ openedAt: -1 });
export const CashSession = mongoose.model("cash_sessions", cashSessionSchema);

const cashEntrySchema = new mongoose.Schema(
    {
        session: { type: ObjectId, ref: "cash_sessions", required: true },
        direction: { type: String, enum: ["in", "out"], required: true },
        amount: { type: Number, required: true, min: 1 },
        reason: { type: String, required: true, trim: true, maxlength: 200 },
        actor: { type: ObjectId, ref: "users", required: true },
        actorName: { type: String, required: true },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "cash_entries" }
);
cashEntrySchema.index({ session: 1, createdAt: 1 });
cashEntrySchema.index({ createdAt: -1 });
cashEntrySchema.plugin(appendOnly, { name: "Cash entry" });
export const CashEntry = mongoose.model("cash_entries", cashEntrySchema);
