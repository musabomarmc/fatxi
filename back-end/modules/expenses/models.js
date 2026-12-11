import mongoose from "mongoose";
import { ALL_METHODS } from "../../../shared/paymentMethods.js";

const { ObjectId } = mongoose.Schema.Types;

/*
 * Expenses. Money in the currency's minor unit (integers).
 *   - Expenses (EXP-000001) are never deleted: a mistake is VOIDED with a reason.
 */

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
        method: { type: String, enum: ALL_METHODS, required: true },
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

