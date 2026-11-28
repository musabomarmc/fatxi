import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { registerPermissionGroups } from "../products/permissions.js";
import { CashEntry, CashSession, Expense, ExpenseCategory } from "./models.js";
import { EXPENSES_GRANTABLE, EXPENSES_PERMISSION_GROUPS } from "./permissions.js";
import { cashRouter, expensesRouter } from "./routes.js";

/**
 * MODULE: Expenses & cash register (Fatxi Store) — business expenses by category (voided, never
 * deleted), and the cash drawer: open with a float, close with the counted cash, see shortages.
 * Expected cash counts cash sales, debt payments, refunds, supplier payments and expenses from the
 * other modules when they are enabled. Needs: MODULES=products,...,expenses
 */
if (!env.modules.includes("products")) {
    throw new Error('The "expenses" module needs the "products" module. Set MODULES=products,expenses');
}

registerPermissionGroups(EXPENSES_PERMISSION_GROUPS);

if (mongoose.connection.db) {
    await Promise.all([ExpenseCategory, Expense, CashSession, CashEntry].map((m) => m.init()));
}

export default {
    id: "expenses",
    routes: [
        { path: "/expenses", router: expensesRouter },
        { path: "/cash", router: cashRouter },
    ],
    permissions: { admin: EXPENSES_GRANTABLE },
    auditActions: {
        "expenses.create": "Expense recorded",
        "expenses.void": "Expense voided",
        "expenses.category.create": "Expense category created",
        "expenses.category.update": "Expense category changed",
        "cash.open": "Cash drawer opened",
        "cash.close": "Cash drawer closed",
        "cash.in": "Cash put into the drawer",
        "cash.out": "Cash taken from the drawer",
    },
    hooks: {},
};
