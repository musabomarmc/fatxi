import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { registerPermissionGroups } from "../products/permissions.js";
import { Expense, ExpenseCategory } from "./models.js";
import { EXPENSES_GRANTABLE, EXPENSES_PERMISSION_GROUPS } from "./permissions.js";
import { expensesRouter } from "./routes.js";

/**
 * MODULE: Expenses (Fatxi Store) — business expenses by category (voided, never deleted) and the
 * daily report. Needs: MODULES=products,...,expenses
 */
if (!env.modules.includes("products")) {
    throw new Error('The "expenses" module needs the "products" module. Set MODULES=products,expenses');
}

registerPermissionGroups(EXPENSES_PERMISSION_GROUPS);

if (mongoose.connection.db) {
    await Promise.all([ExpenseCategory, Expense].map((m) => m.init()));
}

export default {
    id: "expenses",
    routes: [
        { path: "/expenses", router: expensesRouter },
    ],
    permissions: { admin: EXPENSES_GRANTABLE },
    auditActions: {
        "expenses.create": "Expense recorded",
        "expenses.void": "Expense voided",
        "expenses.category.create": "Expense category created",
        "expenses.category.update": "Expense category changed",
    },
    hooks: {},
};
