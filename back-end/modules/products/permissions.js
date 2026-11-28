// @ts-check
/**
 * Permission catalogue for the Products module.
 *
 * Employees ("user" role, labelled "Employee" in the UI) get NOTHING by role: the Admin grants each
 * permission individually (stored in users.permissions). The admin role receives every permission.
 * The server re-checks these on every request — the client only uses them to decide what to show.
 */

/** @typedef {{ id: string, label: string, description?: string }} PermissionDef */
/** @typedef {{ id: string, label: string, permissions: PermissionDef[] }} PermissionGroup */

/** @type {PermissionGroup[]} */
export const PERMISSION_GROUPS = [
    {
        id: "sales",
        label: "Sales",
        permissions: [
            { id: "sales:sell", label: "Make sales", description: "Sell products at their price" },
        ],
    },
    {
        id: "inventory",
        label: "Inventory",
        permissions: [
            { id: "products:view", label: "View products", description: "Required for every page of this module" },
            { id: "inventory:view-stock", label: "View stock", description: "Current quantities, low-stock and out-of-stock status" },
            { id: "inventory:receive", label: "Add stock", description: "Receive stock and record returns" },
            { id: "inventory:view-batches", label: "View inventory batches", description: "Batches and expiration dates" },
            { id: "inventory:view-movements", label: "View movement history" },
            { id: "inventory:adjust", label: "Adjust inventory", description: "Adjustments in/out and reversing earlier movements" },
            { id: "inventory:remove", label: "Remove stock" },
            { id: "inventory:view-cost", label: "View inventory costs", description: "Batch costs and average cost per unit" },
            { id: "inventory:view-valuation", label: "View inventory valuation", description: "Total value of stock on hand" },
        ],
    },
    {
        id: "partial",
        label: "Partial packaging",
        permissions: [
            { id: "partial:add", label: "Add partial quantities", description: "Add stock counted in the smallest unit" },
            { id: "partial:edit", label: "Edit partial quantities", description: "Reverse/correct earlier partial movements" },
            { id: "partial:remove", label: "Remove partial quantities", description: "Remove stock counted in the smallest unit" },
            { id: "partial:open", label: "Open packaging", description: "Record opening a package (doesn't change total stock)" },
            { id: "partial:modify", label: "Modify partial stock quantities", description: "Adjustments in/out counted in the smallest unit" },
        ],
    },
    {
        id: "whole",
        label: "Whole packaging",
        permissions: [
            { id: "whole:add", label: "Add complete packages" },
            { id: "whole:edit", label: "Edit complete package quantities", description: "Reverse/correct earlier whole-package movements" },
            { id: "whole:remove", label: "Remove complete packages" },
            { id: "whole:modify", label: "Modify whole packaging stock", description: "Adjustments in/out counted in complete packages" },
        ],
    },
    {
        id: "products",
        label: "Product management",
        permissions: [
            { id: "products:create", label: "Create products" },
            { id: "products:edit", label: "Edit products", description: "Name, keywords, category and description" },
            { id: "products:delete", label: "Delete products", description: "Moves them to the Recycle Bin (they can be restored)" },
            { id: "products:restore", label: "Restore products", description: "Bring products back from the Recycle Bin" },
            { id: "products:images", label: "Manage product images" },
            { id: "categories:manage", label: "Manage categories" },
            { id: "packaging:manage", label: "Manage packaging levels", description: "Add, remove, rename and change conversion factors" },
            { id: "prices:wholesale", label: "Edit selling prices" },
            { id: "prices:cost", label: "Edit cost prices", description: "The purchase cost of each packaging level" },
            { id: "products:min-stock", label: "Edit minimum stock thresholds" },
        ],
    },
];

/**
 * Other modules (e.g. Sales & customers) add their permission groups here so they appear on the same
 * Employees & permissions page and are validated by the same rules.
 * @param {PermissionGroup[]} groups
 */
export function registerPermissionGroups(groups) {
    for (const g of groups) if (!PERMISSION_GROUPS.some((x) => x.id === g.id)) PERMISSION_GROUPS.push(g);
}

/** Permissions the Admin can grant to employees (read at call time: modules may add groups). */
export const grantable = () => PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.id));
/** @deprecated snapshot of this module's own permissions — use grantable(). */
export const GRANTABLE = grantable();

/** Admin-only permissions — never grantable to employees. */
export const ADMIN_ONLY = ["staff:manage", "staff:activity", "products:settings"];

export const ALL_MODULE_PERMISSIONS = [...GRANTABLE, ...ADMIN_ONLY];
