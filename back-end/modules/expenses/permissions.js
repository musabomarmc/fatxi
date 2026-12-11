// @ts-check
/** Permissions for Expenses & the daily report. Admins and the super admin have all of them. */

/** @type {import("../products/permissions.js").PermissionGroup[]} */
export const EXPENSES_PERMISSION_GROUPS = [
    {
        id: "expenses",
        label: "Expenses",
        permissions: [
            { id: "expenses:view", label: "View expenses" },
            { id: "expenses:create", label: "Record expenses", description: "Rent, salaries, electricity, transport…" },
            { id: "expenses:void", label: "Void expenses", description: "Cancel a wrong expense — with a reason, kept in the history" },
            { id: "expenses:categories", label: "Manage expense categories" },
            { id: "cash:view", label: "View the daily report", description: "Sales, money received, expenses and purchases for one day" },
        ],
    },
];

export const EXPENSES_GRANTABLE = EXPENSES_PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.id));
