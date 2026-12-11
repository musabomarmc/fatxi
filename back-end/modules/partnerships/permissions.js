// @ts-check
/** Permissions for Partnerships & profit distribution. Admins and the super admin have all of them. */

/** @type {import("../products/permissions.js").PermissionGroup[]} */
export const PARTNERSHIPS_PERMISSION_GROUPS = [
    {
        id: "partnerships",
        label: "Partners & profit",
        permissions: [
            { id: "partners:view", label: "View partners and profit distribution", description: "Partners, shares, monthly profit, statements and reports" },
            { id: "partners:manage", label: "Manage partners", description: "Add, edit and deactivate partners; change their money; partner sign-in; the shop percentage" },
            { id: "partners:distribute", label: "Finalize monthly profit", description: "Finalize a month's profit distribution, or void one nobody has been paid from" },
            { id: "partners:pay", label: "Approve partners taking profit", description: "Approve that a partner took (part of) their pending profit, and void wrong ones" },
        ],
    },
];

export const PARTNERSHIPS_GRANTABLE = PARTNERSHIPS_PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.id));
