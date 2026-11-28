import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { registerPermissionGroups } from "../products/permissions.js";
import { SafekeepingEvent, SafekeepingLedger, SafekeepingOwner, SafekeepingSettings, SafekeepingTransaction } from "./models.js";
import { SAFEKEEPING_GRANTABLE, SAFEKEEPING_PERMISSION_GROUPS } from "./permissions.js";
import router from "./routes.js";

/**
 * MODULE: Safekeeping funds — money people leave with the business to keep for them.
 * Owners need not be customers. Deposits, returns to the owner, payments to other people on the owner's
 * instruction, temporary business use and its repayment — each a traceable transaction with approvals,
 * a double-entry ledger (append-only) and a full activity history. Never revenue or profit.
 * Needs: MODULES=products,...,safekeeping
 */
if (!env.modules.includes("products")) {
    throw new Error('The "safekeeping" module needs the "products" module. Set MODULES=products,safekeeping');
}

registerPermissionGroups(SAFEKEEPING_PERMISSION_GROUPS);

if (mongoose.connection.db) {
    await Promise.all([SafekeepingOwner, SafekeepingTransaction, SafekeepingLedger, SafekeepingEvent, SafekeepingSettings].map((m) => m.init()));
}

export default {
    id: "safekeeping",
    routes: [{ path: "/safekeeping", router }],
    permissions: { admin: SAFEKEEPING_GRANTABLE },
    auditActions: {
        "safekeeping.owner.create": "Safekeeping owner added",
        "safekeeping.owner.update": "Safekeeping owner details changed",
        "safekeeping.deposit": "Safekeeping money received",
        "safekeeping.withdrawal": "Safekeeping money returned to the owner",
        "safekeeping.transfer": "Safekeeping money given to another person",
        "safekeeping.business_use": "Business used safekeeping money",
        "safekeeping.business_repay": "Business repaid safekeeping money",
        "safekeeping.adjustment": "Safekeeping balance adjusted",
        "safekeeping.approve": "Safekeeping transaction approved",
        "safekeeping.reject": "Safekeeping transaction rejected",
        "safekeeping.cancel": "Safekeeping transaction cancelled",
        "safekeeping.complete": "Safekeeping money handed over",
        "safekeeping.reverse": "Safekeeping transaction reversed",
        "safekeeping.settings": "Safekeeping settings changed",
    },
    hooks: {},
};
