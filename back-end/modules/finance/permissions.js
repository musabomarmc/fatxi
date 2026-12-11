// @ts-check
/** Permissions for Finance. Viewing uses the existing "reports:finance"; admins have all of these. */

/** @type {import("../products/permissions.js").PermissionGroup[]} */
export const FINANCE_PERMISSION_GROUPS = [
    {
        id: "finance",
        label: "Finance",
        permissions: [
            { id: "finance:record", label: "Record other financial transactions", description: "Capital, loans, advances, refunds, bank charges, opening balances and transfers between accounts" },
            { id: "finance:void", label: "Void financial transactions", description: "Void a wrong other transaction, with a reason (it stays in the history)" },
        ],
    },
];

export const FINANCE_GRANTABLE = FINANCE_PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.id));
