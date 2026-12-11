// @ts-check
/**
 * Permissions for Sales & Customers. Granted to employees individually (Administration →
 * Employees & permissions); admins and the super admin have all of them. Every endpoint re-checks.
 * Selling itself also needs "Make sales" (sales:sell) from the Products module.
 */

/** @type {import("../products/permissions.js").PermissionGroup[]} */
export const SALES_PERMISSION_GROUPS = [
    {
        id: "customers",
        label: "Customers",
        permissions: [
            { id: "customers:view", label: "View customers", description: "Find and select customers (needed to sell to a customer)" },
            { id: "customers:create", label: "Create customers", description: "Including from the sales screen" },
            { id: "customers:edit", label: "Edit customer details", description: "Name, phone, address, notes — never financial history" },
            { id: "customers:debts", label: "View customer debts & balances", description: "Debts, store credit, invoices, payments and statements" },
            { id: "customers:manage", label: "Manage customer accounts", description: "Archive/restore, and confirm possible duplicates with the same phone" },
            { id: "customers:restrict", label: "Manage customer status & credit", description: "Activate, suspend or cancel accounts; allow or deny credit; set debt limits and due dates" },
            { id: "customers:portal", label: "Manage customer permissions", description: "What customers can see and do when they sign in (Administration → Customer permissions)" },
            { id: "customers:override", label: "Override customer restrictions", description: "Sell to a restricted customer or past their credit rules — with a reason, recorded in their history" },
        ],
    },
    {
        id: "selling",
        label: "Sales & payments",
        permissions: [
            { id: "sales:view", label: "View sales & invoices" },
            { id: "sales:credit", label: "Create credit sales", description: "Sell without full payment — the rest becomes customer debt" },
            { id: "sales:discount", label: "Give discounts" },
            { id: "sales:edit", label: "Edit completed invoices", description: "Add or remove products and change quantities after an invoice is completed — the difference waits to be paid or registered as debt" },
            { id: "sales:deliver", label: "Tick products as taken", description: "Mark which products on a completed invoice the customer took" },
            { id: "payments:receive", label: "Receive customer payments" },
            { id: "receipts:print", label: "Print invoices & receipts" },
            { id: "sales:return", label: "Process returns & cancel sales", description: "Take goods back, cancel a wrong sale, give the money back or store credit" },
            { id: "payments:reverse", label: "Reverse payments", description: "Correct mistakes — with a reason, recorded in the history" },
            { id: "wallet:refund", label: "Refund customer wallet money", description: "Give unused advance / wallet money back to a customer" },
            { id: "wallet:adjust", label: "Adjust customer wallets", description: "Correct a wallet balance (+ or −) with a recorded reason" },
            { id: "reports:finance", label: "View financial reports", description: "Payments, credit sales, overdue debts, top debtors" },
        ],
    },
];

export const SALES_GRANTABLE = SALES_PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.id));
// Admin-only: never part of an employee's defaults. customers:discount = set a customer's discount %.
export const SALES_ADMIN_ONLY = ["sales:settings", "customers:discount"];
