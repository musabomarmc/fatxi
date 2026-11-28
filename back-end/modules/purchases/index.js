import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { registerPermissionGroups } from "../products/permissions.js";
import { Purchase, PurchaseReturn, Supplier, SupplierLedger, SupplierPayment } from "./models.js";
import { PURCHASES_GRANTABLE, PURCHASES_PERMISSION_GROUPS } from "./permissions.js";
import { purchasesRouter, supplierPaymentsRouter, suppliersRouter } from "./routes.js";

/**
 * MODULE: Suppliers & purchases (Fatxi Store) — supplier records, purchase invoices that receive
 * stock (cost, expiry, supplier) through the Products stock engine, money owed to suppliers,
 * supplier payments/advances and an append-only supplier ledger. Needs: MODULES=products,...,purchases
 */
if (!env.modules.includes("products")) {
    throw new Error('The "purchases" module needs the "products" module. Set MODULES=products,purchases');
}

registerPermissionGroups(PURCHASES_PERMISSION_GROUPS);

if (mongoose.connection.db) {
    await Promise.all([Supplier, Purchase, SupplierPayment, SupplierLedger, PurchaseReturn].map((m) => m.init()));
}

export default {
    id: "purchases",
    routes: [
        { path: "/suppliers", router: suppliersRouter },
        { path: "/purchases", router: purchasesRouter },
        { path: "/supplier-payments", router: supplierPaymentsRouter },
    ],
    permissions: { admin: PURCHASES_GRANTABLE },
    auditActions: {
        "suppliers.create": "Supplier created",
        "suppliers.update": "Supplier details changed",
        "suppliers.archive": "Supplier archived",
        "suppliers.restore": "Supplier restored",
        "purchases.create": "Purchase recorded",
        "purchases.item.received": "Purchase line ticked as received",
        "purchases.item.unreceived": "Purchase line un-ticked",
        "purchases.return": "Goods returned to a supplier",
        "purchases.cancel": "Purchase cancelled",
        "suppliers.pay": "Supplier paid",
        "suppliers.pay.reverse": "Supplier payment reversed",
    },
    hooks: {},
};
