// @ts-check
/** Permissions for Safekeeping Funds . Admins and the super admin have all of them. */

/** @type {import("../products/permissions.js").PermissionGroup[]} */
export const SAFEKEEPING_PERMISSION_GROUPS = [
    {
        id: "safekeeping",
        label: "Safekeeping funds",
        permissions: [
            { id: "safekeeping:view", label: "View safekeeping accounts", description: "Owners, balances and the full activity history" },
            { id: "safekeeping:manage", label: "Add and edit safekeeping owners", description: "Name, phone, ID and address of the people whose money is kept" },
            { id: "safekeeping:deposit", label: "Receive safekeeping money", description: "Register money an owner leaves with the business" },
            { id: "safekeeping:withdraw", label: "Return money to owners", description: "Give owners their money back (partly or fully)" },
            { id: "safekeeping:transfer", label: "Give money to another person", description: "Pay someone on the owner's documented instruction" },
            { id: "safekeeping:use", label: "Use safekeeping money for the business", description: "Temporarily use held money — it stays owed to the owner" },
            { id: "safekeeping:repay", label: "Repay safekeeping money", description: "Return money the business used" },
            { id: "safekeeping:approve", label: "Approve safekeeping transactions", description: "Approve or reject withdrawals, transfers and business use; make adjustments" },
            { id: "safekeeping:reverse", label: "Reverse safekeeping transactions", description: "Correct a wrong entry with a reversing entry — the original is kept" },
            { id: "safekeeping:export", label: "Export safekeeping reports" },
            { id: "safekeeping:settings", label: "Safekeeping settings", description: "Approval rules and the large-amount limit" },
        ],
    },
];

export const SAFEKEEPING_GRANTABLE = SAFEKEEPING_PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.id));
