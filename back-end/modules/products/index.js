import mongoose from "mongoose";
import { ALL_MODULE_PERMISSIONS, grantable } from "./permissions.js";
import { setDefaultEmployeePermissions } from "../../core/registry.js";

// New employees start with everything an employee may do (every module's grantable permissions, read
// when the account is created, so modules loaded later count too). Admins narrow it per employee.
setDefaultEmployeePermissions(() => grantable());
import { Category, Product } from "./models/product.model.js";
import { Activity, Counter, InventoryBalance, InventoryBatch, InventoryMovement, ProductSettings, Warehouse } from "./models/inventory.model.js";
import productsRouter from "./routes/products.routes.js";
import inventoryRouter from "./routes/inventory.routes.js";
import categoriesRouter from "./routes/categories.routes.js";
import staffRouter from "./routes/staff.routes.js";
import { startRecycleBinScheduler } from "./services/recycleBin.service.js";
import { env } from "../../config/env.js";

/**
 * MODULE: Products & Inventory (Fatxi Store).
 *
 * Products with packaging levels, base-unit stock, batches with expiry (FEFO), weighted average
 * cost, barcodes, per-employee permissions and an append-only activity history.
 * Enable with MODULES=products. Requires MongoDB with transactions (a replica set — Atlas, or
 * `mongod --replSet`); the in-memory development database is already one.
 */

// Stock operations are multi-document transactions: refuse to start without support for them
// rather than risk inconsistent balances. (The database is connected before modules load.)
const db = mongoose.connection.db;
if (db) {
    const hello = await db.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== "isdbgrid") {
        throw new Error(
            "The products module needs MongoDB transactions, which require a replica set. " +
                "Use MongoDB Atlas, or start mongod with --replSet rs0 and run rs.initiate() once, then add ?replicaSet=rs0 to MONGODB_URI."
        );
    }
    // Build indexes now (unique barcode/name constraints must exist before the first request).
    await Promise.all([Product, Category, Warehouse, InventoryBalance, InventoryBatch, InventoryMovement, Activity, ProductSettings, Counter].map((m) => m.init()));
}

// Anything in the Recycle Bin for 30 days is deleted permanently (checked hourly).
if (!env.isTest) startRecycleBinScheduler();

export default {
    id: "products",
    routes: [
        { path: "/products", router: productsRouter },
        { path: "/inventory", router: inventoryRouter },
        { path: "/product-categories", router: categoriesRouter },
        { path: "/staff", router: staffRouter },
    ],
    // Admins get everything; employees get nothing by role — the Admin grants each permission individually.
    // Permanent deletion is the super admin's alone: never given to admins, never grantable.
    permissions: { admin: ALL_MODULE_PERMISSIONS, super_admin: ["products:purge"] },
    auditActions: {
        "products.staff.create": "Employee account created",
        "products.staff.permissions": "Employee permissions changed",
    },
    hooks: {
        // Inventory history must survive account deletion: records keep the employee's id and a
        // name snapshot, so nothing is detached or removed here.
        exportData: async (userId) => ({
            productActivity: (await Activity.find({ actor: userId }).sort({ createdAt: -1 }).limit(5000).lean()).map((a) => ({ action: a.action, product: a.productName, quantity: a.quantity, status: a.status, createdAt: a.createdAt })),
        }),
    },
};
