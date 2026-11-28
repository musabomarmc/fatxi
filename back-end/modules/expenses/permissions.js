// @ts-check
/** Permissions for Expenses & the cash register. Admins and the super admin have all of them. */

/** @type {import("../products/permissions.js").PermissionGroup[]} */
export const EXPENSES_PERMISSION_GROUPS = [
    {
        id: "expenses",
        label: "Expenses & cash register",
        permissions: [
            { id: "expenses:view", label: "View expenses" },
            { id: "expenses:create", label: "Record expenses", description: "Rent, salaries, electricity, transport…" },
            { id: "expenses:void", label: "Void expenses", description: "Cancel a wrong expense — with a reason, kept in the history" },
            { id: "expenses:categories", label: "Manage expense categories" },
            { id: "cash:register", label: "Use the cash register", description: "Open and close the drawer, count cash, put cash in or take it out" },
            { id: "cash:view", label: "View cash reports", description: "Cash sessions, shortages and the daily cash report" },
        ],
    },
];

export const EXPENSES_GRANTABLE = EXPENSES_PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.id));
