// @ts-check
/**
 * Permissions for Suppliers & purchases. Granted to employees individually (Administration →
 * Employees & permissions); admins and the super admin have all of them. Every endpoint re-checks.
 */

/** @type {import("../products/permissions.js").PermissionGroup[]} */
export const PURCHASES_PERMISSION_GROUPS = [
    {
        id: "suppliers",
        label: "Suppliers & purchases",
        permissions: [
            { id: "suppliers:view", label: "View suppliers", description: "Find and select suppliers (needed to record a purchase)" },
            { id: "suppliers:create", label: "Create suppliers" },
            { id: "suppliers:edit", label: "Edit supplier details", description: "Name, phone, address, notes — never financial history" },
            { id: "suppliers:debts", label: "View supplier balances", description: "What the store owes, advances, purchase invoices and statements" },
            { id: "purchases:view", label: "View purchases" },
            { id: "purchases:create", label: "Record purchases", description: "Receive goods from a supplier into stock with their cost" },
            { id: "purchases:credit", label: "Buy on credit", description: "Record a purchase without paying it all — the rest is owed to the supplier" },
            { id: "purchases:return", label: "Return goods to suppliers & cancel purchases", description: "Stock leaves at the purchase's cost; the supplier balance is reduced or refunded" },
            { id: "suppliers:pay", label: "Pay suppliers" },
            { id: "suppliers:reverse", label: "Reverse supplier payments", description: "Correct mistakes — with a reason, recorded in the history" },
        ],
    },
];

export const PURCHASES_GRANTABLE = PURCHASES_PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.id));
export const SUPPLIER_PAYMENT_METHODS = ["cash", "evc_plus", "edahab", "merchant", "somnet", "bank_transfer", "mobile_money", "other"];
