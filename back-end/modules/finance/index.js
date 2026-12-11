import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { registerPermissionGroups } from "../products/permissions.js";
import { FinanceEvent, FinanceTransaction } from "./models.js";
import { FINANCE_GRANTABLE, FINANCE_PERMISSION_GROUPS } from "./permissions.js";
import router from "./routes.js";

/**
 * MODULE: Finance (Fatxi Store) — every movement of money, traced to the record that made it: account
 * balances (one per payment method), Money In / Money Out, the ledger, statements, Profit & Loss and
 * period reports; plus the "other transactions" no other module records (capital, loans, advances,
 * refunds, bank charges, opening balances, transfers between accounts).
 * Needs: MODULES=products,sales,...,finance (purchases, expenses, safekeeping and partnerships are
 * included when enabled).
 */
if (!env.modules.includes("products") || !env.modules.includes("sales") || !env.modules.includes("reports")) {
    throw new Error('The "finance" module needs "products", "sales" and "reports". Set MODULES=products,sales,reports,finance');
}

registerPermissionGroups(FINANCE_PERMISSION_GROUPS);

if (mongoose.connection.db) await Promise.all([FinanceTransaction, FinanceEvent].map((m) => m.init()));

export default {
    id: "finance",
    routes: [{ path: "/finance", router }],
    permissions: { admin: FINANCE_GRANTABLE },
    auditActions: {
        "finance.transaction.create": "Financial transaction recorded",
        "finance.transaction.void": "Financial transaction voided",
        "finance.transaction.attachment": "Document added to a financial transaction",
    },
};
