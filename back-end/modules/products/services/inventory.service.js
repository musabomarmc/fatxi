import mongoose from "mongoose";
import { AppError, badRequest, conflict, notFound } from "../../../utils/AppError.js";
import { allocateFefo, isExpired } from "../lib/allocation.js";
import { addAtCost, costToUnits, removeAtAverage, removeAtCost, roundHalf } from "../lib/money.js";
import { classifyOperation, toBaseUnits } from "../lib/packaging.js";
import { Product } from "../models/product.model.js";
import { InventoryBalance, InventoryBatch, InventoryMovement } from "../models/inventory.model.js";
import { defaultWarehouse, displayName, ensureCounter, inTransaction, nextSequence, recordActivity } from "./common.js";

/**
 * Inventory engine. Every public function here:
 *   1. runs in ONE transaction that updates the balance, the batches, writes the movement and the
 *      activity record — all or nothing;
 *   2. takes the operator from req.user (never from input);
 *   3. stores the level and conversion factor it used on the movement, so later packaging edits
 *      never change what history says.
 *
 * Invariant: balance.quantity === Σ batch.remainingQuantity for each product + warehouse.
 */

const IN_TYPES = ["STOCK_RECEIPT", "STOCK_ADJUSTMENT_IN", "STOCK_RETURN"];
const SESSION_IN_TYPES = [...IN_TYPES, "PURCHASE"];
const OUT_TYPES = ["STOCK_REMOVAL", "STOCK_ADJUSTMENT_OUT"];
const ACTIONS = {
    STOCK_RECEIPT: "stock.receive",
    STOCK_RETURN: "stock.return",
    STOCK_ADJUSTMENT_IN: "stock.adjust.in",
    STOCK_ADJUSTMENT_OUT: "stock.adjust.out",
    STOCK_REMOVAL: "stock.remove",
    PACKAGE_OPEN: "stock.open",
    REVERSAL: "stock.reverse",
    SALE: "stock.sale",
    SALE_RETURN: "stock.sale-return",
    PURCHASE: "stock.purchase",
    PURCHASE_RETURN: "stock.purchase-return",
};

const stockConflict = () => new AppError(409, "STOCK_CHANGED", "Stock changed while saving. Please try again.");

/**
 * Resolve product + level + base quantity, and work out whether this is a whole- or partial-package
 * operation (which decides the permissions needed). Runs BEFORE authorization and the transaction.
 */
export async function planOperation({ productId, levelId, quantity }) {
    const product = await Product.findById(productId).lean();
    if (!product) throw notFound("Product not found");
    if (product.isArchived) throw new AppError(409, "PRODUCT_ARCHIVED", "This product is in the Recycle Bin. Restore it before changing its stock.");
    const levels = [...product.levels].sort((a, b) => a.levelOrder - b.levelOrder);
    const level = levels.find((l) => String(l._id) === String(levelId));
    if (!level) throw badRequest("Choose a packaging level of this product", { fields: { levelId: "Unknown packaging level" } });
    let quantityBase;
    try {
        quantityBase = toBaseUnits(quantity, level);
    } catch (err) {
        throw badRequest(err.message, { fields: { quantity: err.message } });
    }
    return { product, level, quantityBase, kind: classifyOperation(level, levels.length) };
}

/** Re-read the product inside the transaction and make sure the level wasn't changed meanwhile. */
async function verifyPlan(plan, session) {
    const fresh = await Product.findById(plan.product._id).session(session).lean();
    if (!fresh || fresh.isArchived) throw new AppError(409, "PRODUCT_ARCHIVED", "This product is in the Recycle Bin. Restore it before changing its stock.");
    const level = fresh.levels.find((l) => String(l._id) === String(plan.level._id));
    if (!level || level.conversionToBaseUnit !== plan.level.conversionToBaseUnit) {
        throw new AppError(409, "PACKAGING_CHANGED", "This product's packaging changed while you were working. Reload and try again.");
    }
    return fresh;
}

async function prepareBalance(productId) {
    const warehouse = await defaultWarehouse();
    await InventoryBalance.updateOne({ product: productId, warehouse: warehouse._id }, { $setOnInsert: { quantity: 0, value: 0, averageCost: 0 } }, { upsert: true });
    return warehouse;
}

async function writeBalance(balance, next, session) {
    const r = await InventoryBalance.updateOne(
        { _id: balance._id, quantity: balance.quantity, value: balance.value },
        { $set: { quantity: next.quantity, value: next.value, averageCost: next.averageCost, lastMovementAt: new Date() } },
        { session }
    );
    if (r.matchedCount !== 1) throw stockConflict();
    await syncLevelCosts(balance.product, next, session);
}

/**
 * COST PRICES ARE SYSTEM-CONTROLLED: every level's cost = the moving average cost per base unit
 * (exact: stock value ÷ quantity, never rounded first) × the level's units. The biggest unit gets the
 * average; smaller units follow. With no stock left, the last costs are kept for reference.
 */
export async function syncLevelCosts(productId, balance, session = null) {
    const perBase = balance.quantity > 0 ? balance.value / balance.quantity : 0;
    if (!(perBase > 0)) return;
    const q = Product.findById(productId).select("levels");
    const product = await (session ? q.session(session) : q).lean();
    if (!product) return;
    const set = Object.fromEntries(product.levels.map((l, i) => [`levels.${i}.costPrice`, perBase * l.conversionToBaseUnit]));
    await Product.updateOne({ _id: productId }, { $set: set }, { session });
}

async function replay(user, idempotencyKey) {
    if (!idempotencyKey) return null;
    return InventoryMovement.findOne({ actor: user._id, idempotencyKey }).lean();
}

const levelSnapshot = (level) => ({ levelId: level._id, levelName: level.levelName, conversionToBaseUnit: level.conversionToBaseUnit });

/* ─── Stock in: receipt, adjustment in, return ─────────────────────────────────────────── */

/**
 * @param {object} input { type, quantity, unitCost?|totalCost? (major units, per selected level / total),
 *                         expiresAt?, supplierName?, referenceNumber?, notes?, idempotencyKey? }
 */
export async function stockIn(req, plan, input) {
    const { type } = input;
    if (!IN_TYPES.includes(type)) throw badRequest("Invalid movement type");
    const existing = await replay(req.user, input.idempotencyKey);
    if (existing) return { movement: existing, replayed: true };

    const prepared = validateStockIn(plan, input);
    const warehouse = await prepareBalance(plan.product._id);
    await ensureCounter("batch");
    const movement = await inTransaction((session) => receiveStockInSession(req, plan, input, session, warehouse._id, prepared)).catch(async (err) => {
        if (err?.code === 11000 && input.idempotencyKey) {
            const prior = await replay(req.user, input.idempotencyKey);
            if (prior) return prior;
        }
        throw err;
    });
    return { movement };
}

/** Validate an incoming delivery (expiry, cost) BEFORE any transaction. Returns { totalCost, expiresAt }. */
export function validateStockIn(plan, input) {
    const { type } = input;
    const { product } = plan;
    const now = new Date();
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (product.tracksExpiry && !expiresAt) throw badRequest("This product tracks expiry dates", { fields: { expiresAt: "Enter the expiry date of this stock" } });
    const isDelivery = type === "STOCK_RECEIPT" || type === "PURCHASE";
    if (isDelivery && expiresAt && isExpired(expiresAt, now)) throw badRequest("This stock has already expired", { fields: { expiresAt: "The expiry date is in the past" } });

    // Cost of the incoming stock, in cost units.
    let totalCost = null;
    try {
        if (input.totalCost !== undefined && input.totalCost !== null) totalCost = costToUnits(input.totalCost);
        else if (input.unitCost !== undefined && input.unitCost !== null) totalCost = costToUnits(input.unitCost) * input.quantity;
    } catch (err) {
        throw badRequest(err.message, { fields: { unitCost: err.message } });
    }
    if (totalCost === null && isDelivery) throw badRequest("Enter the purchase cost", { fields: { unitCost: "Enter the cost per package or the total cost" } });
    if (totalCost !== null && !Number.isSafeInteger(totalCost)) throw badRequest("Cost is too large", { fields: { unitCost: "Cost is too large" } });
    return { totalCost, expiresAt };
}

/** Ensure balance + batch counter exist (call before a transaction that receives stock). */
export const prepareStockIn = async (productId) => {
    const w = await prepareBalance(productId);
    await ensureCounter("batch");
    return w._id;
};

/**
 * Receive stock INSIDE the caller's transaction: a new batch (own cost and expiry), the balance at
 * weighted average cost, the movement and the activity record. Used by stockIn() and by Purchases.
 */
export async function receiveStockInSession(req, plan, input, session, warehouseId, { totalCost, expiresAt }) {
    const { type } = input;
    if (!SESSION_IN_TYPES.includes(type)) throw badRequest("Invalid movement type");
    const { product, level, quantityBase } = plan;
    const now = new Date();
    await verifyPlan(plan, session);
    const balance = await InventoryBalance.findOne({ product: product._id, warehouse: warehouseId }).session(session).lean();

    // Adjustments in / returns without a cost enter at the current average cost.
    let value = totalCost;
    if (value === null) {
        if (!balance.averageCost) throw badRequest("There is no average cost yet — enter a unit cost", { fields: { unitCost: "Enter a unit cost" } });
        value = balance.averageCost * quantityBase;
    }
    const unitCost = roundHalf(value / quantityBase);
    const next = addAtCost(balance, { quantity: quantityBase, value });

    const movementId = new mongoose.Types.ObjectId();
    const batchNumber = `B${String(await nextSequence("batch", session)).padStart(6, "0")}`;
    const [batch] = await InventoryBatch.create(
        [
            {
                batchNumber,
                product: product._id,
                warehouse: warehouseId,
                source: type === "STOCK_RECEIPT" || type === "PURCHASE" ? "receipt" : type === "STOCK_RETURN" ? "return" : "adjustment",
                receivedQuantity: quantityBase,
                remainingQuantity: quantityBase,
                receivedLevel: { ...levelSnapshot(level), quantity: input.quantity },
                unitCost,
                totalCost: value,
                expiresAt,
                receivedBy: req.user._id,
                receivedByName: displayName(req.user),
                receivedAt: now,
                supplierName: input.supplierName ?? "",
                supplier: input.supplierId ?? null,
                referenceNumber: input.referenceNumber ?? "",
                notes: input.notes ?? "",
                movement: movementId,
            },
        ],
        { session }
    );

    await writeBalance(balance, next, session);
    const [m] = await InventoryMovement.create(
        [
            {
                _id: movementId,
                product: product._id,
                productName: product.productName,
                warehouse: warehouseId,
                type,
                reasonCode: input.reasonCode ?? null,
                operationKind: plan.kind,
                level: levelSnapshot(level),
                quantity: input.quantity,
                quantityBase,
                direction: 1,
                previousQuantity: balance.quantity,
                newQuantity: next.quantity,
                previousValue: balance.value,
                newValue: next.value,
                allocations: [{ batch: batch._id, batchNumber, quantity: quantityBase, unitCost }],
                unitCost,
                valueChange: value,
                averageCostAfter: next.averageCost,
                referenceNumber: input.referenceNumber ?? "",
                notes: input.notes ?? "",
                actor: req.user._id,
                actorName: displayName(req.user),
                idempotencyKey: input.idempotencyKey ?? null,
            },
        ],
        { session }
    );
    await recordActivity(
        req,
        {
            action: ACTIONS[type],
            product: product._id,
            productName: product.productName,
            levelName: level.levelName,
            quantity: input.quantity,
            previousValue: { quantity: balance.quantity },
            newValue: { quantity: next.quantity, batchNumber, expiresAt },
            movement: movementId,
            notes: input.notes ?? "",
        },
        { session }
    );
    return m.toObject();
}

/* ─── Stock out: removal, adjustment out ──────────────────────────────────────────────── */

/** @param {object} input { type, quantity, reasonCode?, batchId?, referenceNumber?, notes?, idempotencyKey? } */
export async function stockOut(req, plan, input) {
    const { type } = input;
    if (!OUT_TYPES.includes(type)) throw badRequest("Invalid movement type");
    if (type === "STOCK_ADJUSTMENT_OUT" && !input.reasonCode) throw badRequest("Choose a reason", { fields: { reasonCode: "Choose a reason for this adjustment" } });
    const existing = await replay(req.user, input.idempotencyKey);
    if (existing) return { movement: existing, replayed: true };

    const warehouse = await prepareBalance(plan.product._id);
    const movement = await inTransaction((session) => removeStockInSession(req, plan, input, session, warehouse._id)).catch(async (err) => {
        if (err?.code === 11000 && input.idempotencyKey) {
            const prior = await replay(req.user, input.idempotencyKey);
            if (prior) return prior;
        }
        throw err;
    });
    return { movement };
}

/** Ensure the product's balance document exists (call before a transaction that removes stock). */
export const prepareStockOut = async (productId) => (await prepareBalance(productId))._id;

/**
 * Take stock out INSIDE the caller's transaction (FEFO, never expired stock unless written off as
 * EXPIRED, never below zero). Used by stockOut() and by the Sales module, so a sale with several
 * items deducts all of them atomically together with the invoice and the customer's ledger.
 */
export async function removeStockInSession(req, plan, input, session, warehouseId) {
    const { type } = input;
    if (!OUT_TYPES.includes(type) && type !== "SALE") throw badRequest("Invalid movement type");
    const { product, level, quantityBase } = plan;
    const writeOffExpired = input.reasonCode === "EXPIRED";
    const baseName = product.levels.find((l) => l.levelOrder === 0)?.levelName ?? "units";
    await verifyPlan(plan, session);
    const now = new Date();
    const balance = await InventoryBalance.findOne({ product: product._id, warehouse: warehouseId }).session(session).lean();
    if (balance.quantity < quantityBase) {
        throw new AppError(409, "INSUFFICIENT_STOCK", `Only ${balance.quantity} ${baseName} in stock.`, { available: balance.quantity });
    }

    // Choose batches: an explicitly chosen batch, or FEFO.
    const batches = await InventoryBatch.find({ product: product._id, warehouse: warehouseId, remainingQuantity: { $gt: 0 } }).session(session).lean();
    let allocations;
    if (input.batchId) {
        const batch = batches.find((b) => String(b._id) === String(input.batchId));
        if (!batch) throw badRequest("That batch has no stock left", { fields: { batchId: "Choose a batch with stock" } });
        if (isExpired(batch.expiresAt, now) !== writeOffExpired) {
            throw badRequest(writeOffExpired ? "That batch hasn't expired" : "That batch has expired — remove it with the “Expired” reason", { fields: { batchId: "Choose another batch" } });
        }
        if (batch.remainingQuantity < quantityBase) throw new AppError(409, "INSUFFICIENT_STOCK", `Batch ${batch.batchNumber} only has ${batch.remainingQuantity} left.`, { available: batch.remainingQuantity });
        allocations = [{ batch, quantity: quantityBase }];
    } else {
        const result = allocateFefo(batches, quantityBase, { now, onlyExpired: writeOffExpired });
        if (result.shortfall > 0) {
            const message = writeOffExpired
                ? `Only ${result.available} ${baseName} of expired stock are in stock.`
                : `Only ${result.available} ${baseName} of unexpired stock are available${balance.quantity > result.available ? " (expired stock is excluded — remove it with the “Expired” reason)" : ""}.`;
            throw new AppError(409, "INSUFFICIENT_STOCK", message, { available: result.available });
        }
        allocations = result.allocations;
    }

    for (const a of allocations) {
        const r = await InventoryBatch.updateOne({ _id: a.batch._id, remainingQuantity: { $gte: a.quantity } }, { $inc: { remainingQuantity: -a.quantity } }, { session });
        if (r.modifiedCount !== 1) throw stockConflict();
    }

    const next = removeAtAverage(balance, quantityBase);
    await writeBalance(balance, next, session);
    const movementId = new mongoose.Types.ObjectId();
    const [m] = await InventoryMovement.create(
        [
            {
                _id: movementId,
                product: product._id,
                productName: product.productName,
                warehouse: warehouseId,
                type,
                reasonCode: input.reasonCode ?? null,
                operationKind: plan.kind,
                level: levelSnapshot(level),
                quantity: input.quantity,
                quantityBase,
                direction: -1,
                previousQuantity: balance.quantity,
                newQuantity: next.quantity,
                previousValue: balance.value,
                newValue: next.value,
                allocations: allocations.map((a) => ({ batch: a.batch._id, batchNumber: a.batch.batchNumber, quantity: a.quantity, unitCost: a.batch.unitCost })),
                unitCost: balance.averageCost,
                valueChange: -next.valueOut,
                averageCostAfter: next.averageCost,
                referenceNumber: input.referenceNumber ?? "",
                notes: input.notes ?? "",
                actor: req.user._id,
                actorName: displayName(req.user),
                idempotencyKey: input.idempotencyKey ?? null,
            },
        ],
        { session }
    );
    await recordActivity(
        req,
        {
            action: ACTIONS[type],
            product: product._id,
            productName: product.productName,
            levelName: level.levelName,
            quantity: input.quantity,
            previousValue: { quantity: balance.quantity },
            newValue: { quantity: next.quantity, reasonCode: input.reasonCode ?? null, batches: allocations.map((a) => a.batch.batchNumber) },
            movement: movementId,
            notes: input.notes ?? "",
        },
        { session }
    );
    return m.toObject();
}

/* ─── Sale returns ──────────────────────────────────────────────────────────────────────── */

/**
 * Put sold stock back INSIDE the caller's transaction (used by the Sales module for returns and
 * cancelled sales). The units go back into the same batches the sale took them from (so expiry dates
 * stay true), never more than was taken from each batch, at the cost they left with.
 * @param {{ saleMovementId: any, quantity: number, referenceNumber?: string, notes?: string, logActivity?: boolean }} input quantity = units of the sold packaging; logActivity: false skips the staff activity log
 */
export async function returnSaleStockInSession(req, input, session) {
    const original = await InventoryMovement.findById(input.saleMovementId).session(session).lean();
    if (!original || original.type !== "SALE") throw badRequest("The original sale movement wasn't found");
    if (!(await Product.exists({ _id: original.product }).session(session))) throw new AppError(409, "PRODUCT_DELETED", `“${original.productName}” was deleted permanently, so its stock can't be returned.`);
    const quantityBase = input.quantity * original.level.conversionToBaseUnit;
    const earlier = await InventoryMovement.find({ returnOf: original._id }).session(session).lean();
    const returnedTo = new Map();
    for (const e of earlier) for (const a of e.allocations) returnedTo.set(String(a.batch), (returnedTo.get(String(a.batch)) ?? 0) + a.quantity);
    // Latest-expiring batches first, so the stock most likely to be sold soon is the first to come back.
    const allocations = [];
    let left = quantityBase;
    for (const a of [...original.allocations].reverse()) {
        if (left <= 0) break;
        const room = a.quantity - (returnedTo.get(String(a.batch)) ?? 0);
        if (room <= 0) continue;
        const take = Math.min(room, left);
        allocations.push({ batch: a.batch, batchNumber: a.batchNumber, quantity: take, unitCost: a.unitCost });
        left -= take;
    }
    if (left > 0) throw new AppError(409, "RETURN_EXCEEDS_SALE", "More is being returned than was sold.");
    for (const a of allocations) {
        const r = await InventoryBatch.updateOne({ _id: a.batch }, { $inc: { remainingQuantity: a.quantity } }, { session });
        if (r.matchedCount !== 1) throw new AppError(409, "BATCH_MISSING", `Batch ${a.batchNumber} no longer exists.`);
    }
    const balance = await InventoryBalance.findOne({ product: original.product, warehouse: original.warehouse }).session(session).lean();
    // Back at exactly the cost it left with: this return's share of the value the sale took out.
    const value = roundHalf((Math.abs(original.valueChange) * quantityBase) / original.quantityBase);
    const next = addAtCost(balance, { quantity: quantityBase, value });
    await writeBalance(balance, next, session);
    const movementId = new mongoose.Types.ObjectId();
    const [m] = await InventoryMovement.create(
        [
            {
                _id: movementId,
                product: original.product,
                productName: original.productName,
                warehouse: original.warehouse,
                type: "SALE_RETURN",
                operationKind: original.operationKind,
                level: original.level,
                quantity: input.quantity,
                quantityBase,
                direction: 1,
                previousQuantity: balance.quantity,
                newQuantity: next.quantity,
                previousValue: balance.value,
                newValue: next.value,
                allocations,
                unitCost: original.unitCost,
                valueChange: value,
                averageCostAfter: next.averageCost,
                returnOf: original._id,
                referenceNumber: input.referenceNumber ?? "",
                notes: input.notes ?? "",
                actor: req.user._id,
                actorName: displayName(req.user),
            },
        ],
        { session }
    );
    if (input.logActivity !== false) await recordActivity(
        req,
        { action: ACTIONS.SALE_RETURN, product: original.product, productName: original.productName, levelName: original.level.levelName, quantity: input.quantity, previousValue: { quantity: balance.quantity }, newValue: { quantity: next.quantity }, movement: movementId, notes: input.notes ?? "" },
        { session }
    );
    return m.toObject();
}

/* ─── Purchase returns ─────────────────────────────────────────────────────────────────── */

/**
 * Send purchased stock back to the supplier INSIDE the caller's transaction (Purchases module: returns
 * and cancelled purchases). The units leave the exact batch that purchase created, at that batch's cost,
 * so the returned value is what was paid — the average of the remaining stock is recalculated from it.
 * Units of that delivery that were already sold can't be returned.
 * @param {{ purchaseMovementId: any, quantity: number, referenceNumber?: string, notes?: string }} input quantity = units of the purchased packaging
 */
export async function returnPurchaseStockInSession(req, input, session) {
    const original = await InventoryMovement.findById(input.purchaseMovementId).session(session).lean();
    if (!original || original.type !== "PURCHASE") throw badRequest("The original purchase movement wasn't found");
    if (!(await Product.exists({ _id: original.product }).session(session))) throw new AppError(409, "PRODUCT_DELETED", `“${original.productName}” was deleted permanently, so its stock can't be returned.`);
    const quantityBase = input.quantity * original.level.conversionToBaseUnit;
    const batchRef = original.allocations[0];
    const batch = batchRef ? await InventoryBatch.findById(batchRef.batch).session(session).lean() : null;
    if (!batch) throw new AppError(409, "BATCH_MISSING", "The delivery this purchase created no longer exists.");
    if (batch.remainingQuantity < quantityBase) {
        const left = Math.floor(batch.remainingQuantity / original.level.conversionToBaseUnit);
        throw new AppError(409, "ALREADY_SOLD", `Only ${left} ${original.level.levelName} of this delivery are still in stock — the rest was already sold or used.`, { available: left });
    }
    const r = await InventoryBatch.updateOne({ _id: batch._id, remainingQuantity: { $gte: quantityBase } }, { $inc: { remainingQuantity: -quantityBase } }, { session });
    if (r.modifiedCount !== 1) throw stockConflict();
    const balance = await InventoryBalance.findOne({ product: original.product, warehouse: original.warehouse }).session(session).lean();
    if (balance.quantity < quantityBase) throw new AppError(409, "INSUFFICIENT_STOCK", "Not enough stock to return.");
    const next = removeAtCost(balance, quantityBase, batch.unitCost);
    await writeBalance(balance, next, session);
    const movementId = new mongoose.Types.ObjectId();
    const [m] = await InventoryMovement.create(
        [
            {
                _id: movementId,
                product: original.product,
                productName: original.productName,
                warehouse: original.warehouse,
                type: "PURCHASE_RETURN",
                operationKind: original.operationKind,
                level: original.level,
                quantity: input.quantity,
                quantityBase,
                direction: -1,
                previousQuantity: balance.quantity,
                newQuantity: next.quantity,
                previousValue: balance.value,
                newValue: next.value,
                allocations: [{ batch: batch._id, batchNumber: batch.batchNumber, quantity: quantityBase, unitCost: batch.unitCost }],
                unitCost: batch.unitCost,
                valueChange: -next.valueOut,
                averageCostAfter: next.averageCost,
                returnOf: original._id,
                referenceNumber: input.referenceNumber ?? "",
                notes: input.notes ?? "",
                actor: req.user._id,
                actorName: displayName(req.user),
            },
        ],
        { session }
    );
    await recordActivity(
        req,
        { action: ACTIONS.PURCHASE_RETURN, product: original.product, productName: original.productName, levelName: original.level.levelName, quantity: input.quantity, previousValue: { quantity: balance.quantity }, newValue: { quantity: next.quantity }, movement: movementId, notes: input.notes ?? "" },
        { session }
    );
    return m.toObject();
}

/* ─── Opening packages ─────────────────────────────────────────────────────────────────── */

/**
 * Record that packages were opened (e.g. a Box broken into loose Pieces). Total stock is unchanged —
 * stock is always counted in base units — so this is an audit event: who opened what, and when.
 */
export async function openPackage(req, plan, input) {
    const { product, level, quantityBase } = plan;
    if (level.levelOrder === 0) throw badRequest("Choose a package level to open (not the base unit)", { fields: { levelId: "The base unit can't be opened" } });
    const warehouse = await prepareBalance(product._id);

    return inTransaction(async (session) => {
        await verifyPlan(plan, session);
        const balance = await InventoryBalance.findOne({ product: product._id, warehouse: warehouse._id }).session(session).lean();
        if (balance.quantity < quantityBase) throw new AppError(409, "INSUFFICIENT_STOCK", `There isn't enough stock to open ${input.quantity} ${level.levelName}.`, { available: balance.quantity });
        const movementId = new mongoose.Types.ObjectId();
        const [m] = await InventoryMovement.create(
            [
                {
                    _id: movementId,
                    product: product._id,
                    productName: product.productName,
                    warehouse: warehouse._id,
                    type: "PACKAGE_OPEN",
                    operationKind: "partial",
                    level: levelSnapshot(level),
                    quantity: input.quantity,
                    quantityBase,
                    direction: 0,
                    previousQuantity: balance.quantity,
                    newQuantity: balance.quantity,
                    previousValue: balance.value,
                    newValue: balance.value,
                    unitCost: balance.averageCost,
                    averageCostAfter: balance.averageCost,
                    notes: input.notes ?? "",
                    actor: req.user._id,
                    actorName: displayName(req.user),
                },
            ],
            { session }
        );
        await recordActivity(
            req,
            { action: ACTIONS.PACKAGE_OPEN, product: product._id, productName: product.productName, levelName: level.levelName, quantity: input.quantity, previousValue: { quantity: balance.quantity }, newValue: { quantity: balance.quantity }, movement: movementId, notes: input.notes ?? "" },
            { session }
        );
        return { movement: m.toObject() };
    });
}

/* ─── Reversal (the only way to "edit" history) ────────────────────────────────────────── */

/** Load the movement to reverse and validate it can be reversed (before authorization). */
export async function planReversal(movementId) {
    const original = await InventoryMovement.findById(movementId).lean();
    if (!original) throw notFound("Movement not found");
    if (original.type === "REVERSAL") throw badRequest("A reversal can't be reversed. Record a new movement instead.");
    if (original.type === "PACKAGE_OPEN" || original.direction === 0) throw badRequest("Opening a package doesn't change stock, so there's nothing to reverse.");
    if (["SALE", "SALE_RETURN", "PURCHASE"].includes(original.type)) throw badRequest("This movement belongs to a sale or purchase — correct it there, not from the stock history.");
    if (await InventoryMovement.exists({ reversalOf: original._id })) throw conflict("This movement was already reversed.");
    const product = await Product.findById(original.product).lean();
    if (!product) throw notFound("Product not found");
    if (product.isArchived) throw new AppError(409, "PRODUCT_ARCHIVED", "This product is in the Recycle Bin. Restore it before changing its stock.");
    return { original, product, kind: original.operationKind };
}

export async function reverseMovement(req, { original, product }, { notes = "" } = {}) {
    await prepareBalance(product._id);
    return inTransaction(async (session) => {
        const balance = await InventoryBalance.findOne({ product: product._id, warehouse: original.warehouse }).session(session).lean();
        let next;
        const allocations = [];

        if (original.direction === 1) {
            // Undo stock that came in: take it back out of the batch it created — only if untouched.
            const a = original.allocations[0];
            const batch = await InventoryBatch.findById(a.batch).session(session).lean();
            if (!batch || batch.remainingQuantity < a.quantity) {
                throw new AppError(409, "BATCH_USED", `Some of batch ${a.batchNumber} has already been used, so this can't be reversed. Record an adjustment instead.`);
            }
            if (balance.quantity < a.quantity) throw new AppError(409, "INSUFFICIENT_STOCK", "There isn't enough stock to reverse this movement.");
            const r = await InventoryBatch.updateOne({ _id: batch._id, remainingQuantity: { $gte: a.quantity } }, { $inc: { remainingQuantity: -a.quantity } }, { session });
            if (r.modifiedCount !== 1) throw stockConflict();
            next = removeAtCost(balance, a.quantity, batch.unitCost);
            allocations.push({ batch: batch._id, batchNumber: batch.batchNumber, quantity: a.quantity, unitCost: batch.unitCost });
        } else {
            // Undo stock that went out: put it back into the same batches, at the value it left with.
            for (const a of original.allocations) {
                const r = await InventoryBatch.updateOne({ _id: a.batch }, { $inc: { remainingQuantity: a.quantity } }, { session });
                if (r.matchedCount !== 1) throw new AppError(409, "BATCH_MISSING", `Batch ${a.batchNumber} no longer exists.`);
                allocations.push({ batch: a.batch, batchNumber: a.batchNumber, quantity: a.quantity, unitCost: a.unitCost });
            }
            const r = addAtCost(balance, { quantity: original.quantityBase, value: Math.abs(original.valueChange) });
            next = { ...r, valueOut: 0 };
        }

        await writeBalance(balance, next, session);
        const movementId = new mongoose.Types.ObjectId();
        const valueChange = original.direction === 1 ? -next.valueOut : Math.abs(original.valueChange);
        const [m] = await InventoryMovement.create(
            [
                {
                    _id: movementId,
                    product: product._id,
                    productName: product.productName,
                    warehouse: original.warehouse,
                    type: "REVERSAL",
                    reasonCode: null,
                    operationKind: original.operationKind,
                    level: original.level, // the ORIGINAL level and conversion factor, never today's
                    quantity: original.quantity,
                    quantityBase: original.quantityBase,
                    direction: -original.direction,
                    previousQuantity: balance.quantity,
                    newQuantity: next.quantity,
                    previousValue: balance.value,
                    newValue: next.value,
                    allocations,
                    unitCost: original.unitCost,
                    valueChange,
                    averageCostAfter: next.averageCost,
                    reversalOf: original._id,
                    notes,
                    actor: req.user._id,
                    actorName: displayName(req.user),
                },
            ],
            { session }
        );
        await recordActivity(
            req,
            {
                action: ACTIONS.REVERSAL,
                product: product._id,
                productName: product.productName,
                levelName: original.level?.levelName ?? null,
                quantity: original.quantity,
                previousValue: { quantity: balance.quantity },
                newValue: { quantity: next.quantity, reversed: original.type },
                movement: movementId,
                notes,
            },
            { session }
        );
        return { movement: m.toObject() };
    }).catch((err) => {
        if (err?.code === 11000) throw conflict("This movement was already reversed.");
        throw err;
    });
}
