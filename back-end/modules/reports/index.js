import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { requireAuth } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { registerPermissionGroups } from "../products/permissions.js";
import { allow } from "../products/services/authz.js";
import { ok } from "../products/services/common.js";
import { monthlySummary, profitReport, stockReport } from "./services.js";
import { dashboard } from "./dashboard.js";
import { can } from "../../config/permissions.js";
import { AppError, badRequest } from "../../utils/AppError.js";

/**
 * MODULE: Profit & business reports (Fatxi Store) — profit by period, day, product, employee and
 * channel; monthly summary; stock value and slow sellers. Read-only. Needs products + sales;
 * expenses and purchases are included when those modules are enabled.
 */
if (!env.modules.includes("products") || !env.modules.includes("sales")) {
    throw new Error('The "reports" module needs "products" and "sales". Set MODULES=products,sales,reports');
}

const PERMISSIONS = [
    { id: "reports:profit", label: "View profit & business reports", description: "Profit, margins, cost of goods, best sellers, employee sales, monthly summary" },
    { id: "reports:stock", label: "View stock value report", description: "Value of stock at cost and selling price, slow-selling products" },
];
registerPermissionGroups([{ id: "reports", label: "Business reports", permissions: PERMISSIONS }]);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().or(z.literal("").transform(() => undefined));
const router = Router();
router.use(requireAuth);

router.get("/profit", allow("reports:profit"), validate({ query: z.object({ from: day, to: day }) }), async (req, res) => {
    const { from, to } = req.valid.query;
    ok(res, await profitReport({ from: from ? new Date(`${from}T00:00:00`) : null, to: to ? new Date(`${to}T23:59:59.999`) : null }));
});
router.get("/monthly", allow("reports:profit"), validate({ query: z.object({ months: z.coerce.number().int().min(1).max(36).default(12) }) }), async (req, res) => {
    ok(res, { items: await monthlySummary(req.valid.query.months) });
});
router.get("/stock", allow("reports:stock"), validate({ query: z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }) }), async (req, res) => {
    ok(res, await stockReport({ days: req.valid.query.days }));
});

/**
 * The business-intelligence dashboard. Each section is computed only for what the viewer may see:
 *   sales (sales:view | reports:finance) · profit (reports:profit) · cash flow (reports:finance)
 *   customers (customers:debts | reports:finance) · suppliers (suppliers:debts) · stock (inventory:view-stock)
 *   inventory value (inventory:view-valuation)
 */
const mods = env.modules;
const accessFor = (u) => {
    const has = (p) => can(u, p);
    return {
        sales: has("sales:view") || has("reports:finance"),
        profit: has("reports:profit"),
        cash: has("reports:finance"),
        customers: has("customers:debts") || has("reports:finance"),
        suppliers: mods.includes("purchases") && has("suppliers:debts"),
        purchases: mods.includes("purchases") && has("purchases:view"),
        stock: has("inventory:view-stock"),
        valuation: has("inventory:view-valuation"),
        movements: has("inventory:view-movements"),
        customersList: has("customers:view"),
        products: has("products:view"),
        expenses: mods.includes("expenses") && has("expenses:view"),
        safekeeping: mods.includes("safekeeping") && has("safekeeping:view"),
    };
};
const startOf = (s) => new Date(`${s}T00:00:00`);
const endOf = (s) => new Date(`${s}T23:59:59.999`);
router.get(
    "/dashboard",
    validate({ query: z.object({ from: day, to: day, compareFrom: day, compareTo: day }) }),
    async (req, res) => {
        const access = accessFor(req.user);
        if (!["sales", "profit", "cash", "customers", "suppliers", "stock"].some((k) => access[k])) throw new AppError(403, "FORBIDDEN", "You don't have permission to see the business dashboard.");
        const q = req.valid.query;
        const now = new Date();
        const to = q.to ? endOf(q.to) : now;
        const from = q.from ? startOf(q.from) : new Date(now.getFullYear(), now.getMonth(), 1);
        if (from > to) throw badRequest("The start date must be before the end date.");
        if (to - from > 3 * 366 * 86_400_000) throw badRequest("Choose a range of three years or less.");
        // Comparison range: as given, otherwise the same length just before.
        let cfrom = q.compareFrom ? startOf(q.compareFrom) : null;
        let cto = q.compareTo ? endOf(q.compareTo) : null;
        if (!cfrom || !cto || cfrom > cto) {
            cto = new Date(from.getTime() - 1);
            cfrom = new Date(from.getTime() - (to.getTime() - from.getTime() + 1));
        }
        ok(res, await dashboard({ from, to, cfrom, cto, access, isAdmin: ["admin", "super_admin"].includes(req.user.role), now }));
    }
);

export default {
    id: "reports",
    routes: [{ path: "/reports", router }],
    permissions: { admin: PERMISSIONS.map((p) => p.id) },
    auditActions: {},
    hooks: {},
};
