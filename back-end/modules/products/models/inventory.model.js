import mongoose from "mongoose";
import { appendOnly } from "./appendOnly.js";

const { ObjectId } = mongoose.Schema.Types;

/* Warehouses ----------------------------------------------------------------------------------
 * Fatxi Store starts with one (code "MAIN", created on demand). Balances, batches and movements
 * all carry a warehouse reference so more can be added later without reshaping the data. */
const warehouseSchema = new mongoose.Schema(
    {
        code: { type: String, required: true, uppercase: true, trim: true, maxlength: 20 },
        name: { type: String, required: true, trim: true, maxlength: 80 },
        isDefault: { type: Boolean, default: false },
    },
    { timestamps: true, collection: "warehouses" }
);
warehouseSchema.index({ code: 1 }, { unique: true });
export const Warehouse = mongoose.model("warehouses", warehouseSchema);

/* Balances -------------------------------------------------------------------------------------
 * THE authoritative stock figure: one document per product + warehouse, in base units.
 * Invariant (kept by inventory.service in one transaction): quantity === Σ batch.remainingQuantity. */
const balanceSchema = new mongoose.Schema(
    {
        product: { type: ObjectId, ref: "products", required: true },
        warehouse: { type: ObjectId, ref: "warehouses", required: true },
        quantity: { type: Number, default: 0, min: 0 }, // base units, never negative
        value: { type: Number, default: 0, min: 0 }, // cost units (1/10,000 of the currency)
        averageCost: { type: Number, default: 0, min: 0 }, // cost units per base unit
        lastMovementAt: { type: Date, default: null },
    },
    { timestamps: true, collection: "inventory_balances" }
);
balanceSchema.index({ product: 1, warehouse: 1 }, { unique: true });
export const InventoryBalance = mongoose.model("inventory_balances", balanceSchema);

/* Batches --------------------------------------------------------------------------------------
 * Every stock arrival (receipt, positive adjustment, return) is a batch with its own expiry date
 * and cost. Only remainingQuantity changes after creation; original quantities and costs are kept. */
const batchSchema = new mongoose.Schema(
    {
        batchNumber: { type: String, required: true },
        product: { type: ObjectId, ref: "products", required: true },
        warehouse: { type: ObjectId, ref: "warehouses", required: true },
        source: { type: String, enum: ["receipt", "adjustment", "return"], required: true },
        receivedQuantity: { type: Number, required: true, min: 1 }, // base units
        remainingQuantity: { type: Number, required: true, min: 0 },
        receivedLevel: {
            levelId: ObjectId,
            levelName: String,
            quantity: Number, // in that level
            conversionToBaseUnit: Number, // snapshot at receipt time
        },
        unitCost: { type: Number, required: true, min: 0 }, // cost units per base unit
        totalCost: { type: Number, required: true, min: 0 }, // cost units
        expiresAt: { type: Date, default: null },
        receivedBy: { type: ObjectId, ref: "users", required: true },
        receivedByName: { type: String, required: true },
        receivedAt: { type: Date, required: true },
        supplierName: { type: String, default: "" }, // free text until the Suppliers module exists
        supplier: { type: ObjectId, default: null }, // future: ref to suppliers
        referenceNumber: { type: String, default: "" },
        notes: { type: String, default: "" },
        movement: { type: ObjectId, ref: "inventory_movements" },
    },
    { timestamps: true, collection: "inventory_batches" }
);
batchSchema.index({ batchNumber: 1 }, { unique: true });
batchSchema.index({ product: 1, warehouse: 1, remainingQuantity: 1, expiresAt: 1 });
batchSchema.index({ expiresAt: 1, remainingQuantity: 1 });
batchSchema.index({ product: 1, receivedAt: -1 });
export const InventoryBatch = mongoose.model("inventory_batches", batchSchema);

/* Movements ------------------------------------------------------------------------------------
 * Append-only ledger. Every change to a balance writes exactly one movement in the same
 * transaction, with the level and conversion factor used AT THAT TIME (never recalculated). */
export const MOVEMENT_TYPES = ["STOCK_RECEIPT", "STOCK_REMOVAL", "STOCK_ADJUSTMENT_IN", "STOCK_ADJUSTMENT_OUT", "STOCK_RETURN", "PACKAGE_OPEN", "REVERSAL", "STOCK_TRANSFER", "SALE", "SALE_RETURN", "PURCHASE", "PURCHASE_RETURN"];
export const REASON_CODES = ["DAMAGED", "EXPIRED", "LOST", "COUNT_CORRECTION", "INTERNAL_USE", "OTHER"];

const movementSchema = new mongoose.Schema(
    {
        product: { type: ObjectId, ref: "products", required: true },
        productName: { type: String, required: true }, // snapshot
        warehouse: { type: ObjectId, ref: "warehouses", required: true },
        type: { type: String, enum: MOVEMENT_TYPES, required: true },
        reasonCode: { type: String, enum: [...REASON_CODES, null], default: null },
        operationKind: { type: String, enum: ["whole", "partial"], required: true },
        level: {
            levelId: ObjectId,
            levelName: String,
            conversionToBaseUnit: Number, // snapshot — the factor actually used
        },
        quantity: { type: Number, required: true }, // in the selected level
        quantityBase: { type: Number, required: true, min: 0 }, // base units moved
        direction: { type: Number, enum: [-1, 0, 1], required: true }, // +1 in, -1 out, 0 no stock change
        previousQuantity: { type: Number, required: true },
        newQuantity: { type: Number, required: true },
        // Inventory valuation ledger: stock value (cost units) before and after this movement.
        previousValue: { type: Number, default: null },
        newValue: { type: Number, default: null },
        allocations: [{ _id: false, batch: { type: ObjectId, ref: "inventory_batches" }, batchNumber: String, quantity: Number, unitCost: Number }],
        unitCost: { type: Number, default: 0 }, // cost units per base unit applied to this movement
        valueChange: { type: Number, default: 0 }, // signed, cost units
        averageCostAfter: { type: Number, default: 0 },
        reversalOf: { type: ObjectId, ref: "inventory_movements", default: null },
        returnOf: { type: ObjectId, ref: "inventory_movements", default: null }, // SALE_RETURN → the SALE / PURCHASE_RETURN → the PURCHASE it returns
        referenceNumber: { type: String, default: "" },
        notes: { type: String, default: "" },
        actor: { type: ObjectId, ref: "users", required: true }, // ALWAYS from the authenticated session
        actorName: { type: String, required: true }, // snapshot
        idempotencyKey: { type: String, default: null },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "inventory_movements" }
);
movementSchema.index({ product: 1, createdAt: -1 });
movementSchema.index({ createdAt: -1 });
movementSchema.index({ actor: 1, createdAt: -1 });
movementSchema.index({ type: 1, createdAt: -1 });
movementSchema.index({ returnOf: 1 }, { partialFilterExpression: { returnOf: { $type: "objectId" } } });
// A movement can be reversed at most once.
movementSchema.index({ reversalOf: 1 }, { unique: true, partialFilterExpression: { reversalOf: { $type: "objectId" } } });
// A retried request (same key from the same employee) never posts twice.
movementSchema.index({ actor: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
movementSchema.plugin(appendOnly, { name: "Inventory movement" });
export const InventoryMovement = mongoose.model("inventory_movements", movementSchema);

/* Activity -------------------------------------------------------------------------------------
 * Append-only, never expires (unlike the core security audit log). Records who did what to which
 * product (or employee), with before/after values and name snapshots. */
const activitySchema = new mongoose.Schema(
    {
        actor: { type: ObjectId, ref: "users", required: true },
        actorName: { type: String, required: true },
        action: { type: String, required: true },
        status: { type: String, enum: ["success", "denied", "failed"], default: "success" },
        product: { type: ObjectId, ref: "products", default: null },
        productName: { type: String, default: null },
        targetUser: { type: ObjectId, ref: "users", default: null },
        targetUserName: { type: String, default: null },
        levelName: { type: String, default: null },
        quantity: { type: Number, default: null },
        previousValue: { type: mongoose.Schema.Types.Mixed, default: null },
        newValue: { type: mongoose.Schema.Types.Mixed, default: null },
        movement: { type: ObjectId, ref: "inventory_movements", default: null },
        notes: { type: String, default: "" },
        ip: { type: String, default: null },
    },
    { timestamps: { createdAt: true, updatedAt: false }, collection: "product_activity" }
);
activitySchema.index({ createdAt: -1 });
activitySchema.index({ actor: 1, createdAt: -1 });
activitySchema.index({ product: 1, createdAt: -1 });
activitySchema.index({ targetUser: 1, createdAt: -1 });
activitySchema.index({ action: 1, createdAt: -1 });
activitySchema.plugin(appendOnly, { name: "Activity" });
export const Activity = mongoose.model("product_activity", activitySchema);

/* Settings & counters ------------------------------------------------------------------------- */
const settingsSchema = new mongoose.Schema(
    { _id: { type: String, default: "settings" }, expiryWarningDays: { type: Number, default: 30, min: 1, max: 365 } },
    { timestamps: true, collection: "product_settings" }
);
export const ProductSettings = mongoose.model("product_settings", settingsSchema);

const counterSchema = new mongoose.Schema({ _id: String, seq: { type: Number, default: 0 } }, { collection: "product_counters", versionKey: false });
export const Counter = mongoose.model("product_counters", counterSchema);
