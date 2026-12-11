import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { registerPermissionGroups } from "../products/permissions.js";
import { Partner, PartnerCapital, PartnerPayment, PartnershipEvent, PartnershipSettings, ProfitDistribution } from "./models.js";
import { PARTNERSHIPS_GRANTABLE, PARTNERSHIPS_PERMISSION_GROUPS } from "./permissions.js";
import router from "./routes.js";
import { startAutoFinalizeScheduler } from "./services.js";

/**
 * MODULE: Partnerships & monthly profit distribution (Fatxi Store) — the business partners and their
 * shares, each month's net profit, the shop reserve, each partner's profit, payments to partners,
 * statements and reports. Profit figures come from the same calculation as Finance reports.
 * Needs: MODULES=products,sales,...,partnerships (expenses are included when that module is enabled).
 */
if (!env.modules.includes("products") || !env.modules.includes("sales")) {
    throw new Error('The "partnerships" module needs "products" and "sales". Set MODULES=products,sales,partnerships');
}

registerPermissionGroups(PARTNERSHIPS_PERMISSION_GROUPS);

if (mongoose.connection.db) {
    await Promise.all([Partner, PartnerCapital, PartnershipSettings, ProfitDistribution, PartnerPayment, PartnershipEvent].map((m) => m.init()));
}

if (!env.isTest) startAutoFinalizeScheduler();

export default {
    id: "partnerships",
    routes: [{ path: "/partnerships", router }],
    // A signed-in partner (role "partner") may only open their own page.
    permissions: { admin: PARTNERSHIPS_GRANTABLE, partner: ["partner:self"] },
    notificationCategories: [
        {
            id: "partnerships",
            label: "Partners & profit",
            description: "A month's profit was distributed automatically, or could not be",
            defaults: { inApp: true, email: false, push: false },
        },
    ],
    auditActions: {
        "partnerships.partner.create": "Partner added",
        "partnerships.partner.update": "Partner details changed",
        "partnerships.partner.activate": "Partner activated",
        "partnerships.partner.deactivate": "Partner deactivated",
        "partnerships.capital": "Partner money changed",
        "partnerships.login.enable": "Partner sign-in turned on",
        "partnerships.login.disable": "Partner sign-in turned off",
        "partnerships.settings": "Partnership settings changed",
        "partnerships.finalize": "Monthly profit finalized",
        "partnerships.void": "Profit distribution voided",
        "partnerships.pay": "Profit paid to a partner",
        "partnerships.payment.void": "Partner payment voided",
    },
    hooks: {},
};
