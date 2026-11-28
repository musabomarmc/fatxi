import mongoose from "mongoose";

/**
 * Role templates ("job roles") for employees: a named set of permissions an administrator applies to an
 * employee in one step — Manager, Accountant, Inventory manager, Salesperson, or a custom one. Applying a
 * template only fills the employee's permissions (the normal, audited permission change); every permission
 * is still checked one by one on the server. Built-in templates can be edited but not deleted.
 */
const roleTemplateSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 60 },
        normalizedName: { type: String, required: true },
        description: { type: String, trim: true, maxlength: 300, default: "" },
        permissions: { type: [String], default: [] },
        builtIn: { type: String, default: null }, // "manager" | "accountant" | "inventory" | "sales"
        updatedByName: { type: String, default: null },
    },
    { timestamps: true, collection: "role_templates" }
);
roleTemplateSchema.index({ normalizedName: 1 }, { unique: true });
export const RoleTemplate = mongoose.model("role_templates", roleTemplateSchema);

const SALES = ["products:view", "prices:wholesale", "inventory:view-stock", "sales:sell", "sales:view", "sales:deliver", "receipts:print", "customers:view", "customers:create", "payments:receive", "partial:open"];
const ACCOUNTING = [
    "products:view",
    "sales:view",
    "customers:view",
    "customers:debts",
    "payments:receive",
    "payments:reverse",
    "wallet:refund",
    "purchases:view",
    "suppliers:view",
    "suppliers:debts",
    "suppliers:pay",
    "expenses:view",
    "expenses:create",
    "expenses:void",
    "cash:view",
    "cash:register",
    "reports:finance",
    "reports:profit",
    "reports:stock",
    "inventory:view-valuation",
];
const INVENTORY = [
    "products:view",
    "products:create",
    "products:edit",
    "products:images",
    "products:min-stock",
    "categories:manage",
    "packaging:manage",
    "prices:cost",
    "inventory:receive",
    "inventory:remove",
    "inventory:adjust",
    "inventory:view-stock",
    "inventory:view-batches",
    "inventory:view-movements",
    "inventory:view-cost",
    "inventory:view-valuation",
    "whole:add",
    "whole:remove",
    "whole:edit",
    "whole:modify",
    "partial:add",
    "partial:remove",
    "partial:edit",
    "partial:modify",
    "partial:open",
    "purchases:view",
    "purchases:create",
    "purchases:return",
    "suppliers:view",
    "suppliers:create",
    "reports:stock",
];

/** Built-in templates (permissions that don't exist on this server are left out when used). */
export const BUILT_IN = [
    { builtIn: "manager", name: "Manager", description: "Runs the shop day to day: sales, customers, purchases, stock and reports. Can't manage staff or delete permanently.", permissions: [...new Set([...SALES, ...ACCOUNTING, ...INVENTORY, "sales:credit", "sales:discount", "sales:edit", "sales:return", "customers:edit", "customers:manage", "customers:restrict", "customers:portal", "customers:override", "purchases:credit", "suppliers:edit", "products:delete", "products:restore", "wallet:adjust"])] },
    { builtIn: "accountant", name: "Accountant", description: "Money: payments, debts, expenses, the cash register and financial reports. Read-only on stock and sales.", permissions: ACCOUNTING },
    { builtIn: "inventory", name: "Inventory manager", description: "Products, packaging, stock in and out, batches and purchases from suppliers.", permissions: INVENTORY },
    { builtIn: "sales", name: "Salesperson", description: "Sells at the till, adds customers and takes payments. Sees stock but not costs.", permissions: SALES },
];

/** Create the built-in templates once (idempotent). */
export async function ensureBuiltIns() {
    for (const t of BUILT_IN) {
        await RoleTemplate.updateOne({ builtIn: t.builtIn }, { $setOnInsert: { ...t, normalizedName: t.name.toLowerCase() } }, { upsert: true }).catch((err) => {
            if (err?.code !== 11000) throw err; // a custom template already uses the name
        });
    }
}
