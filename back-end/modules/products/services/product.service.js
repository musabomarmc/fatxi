import mongoose from "mongoose";
import { deleteFile, saveImage } from "../../../services/file.service.js";
import { AppError, badRequest, conflict, notFound } from "../../../utils/AppError.js";
import { buildHierarchy, breakdown, deriveCosts, resolveTopCost } from "../lib/packaging.js";
import { costExact, costToUnits, priceToMinor, priceFromMinor } from "../lib/money.js";
import { SIMILARITY_THRESHOLD, cleanName, compactName, nameTokens, normalizeName, similarity } from "../lib/names.js";
import { Category, Product } from "../models/product.model.js";
import { InventoryBalance, InventoryBatch, InventoryMovement } from "../models/inventory.model.js";
import { displayName, escapeRegex, inTransaction, recordActivity } from "./common.js";
import { assertCan } from "./authz.js";

/**
 * Product catalogue rules: duplicate prevention, barcode uniqueness, packaging validation,
 * per-field permissions, and protecting existing stock/history when packaging changes.
 */

/* ─── Duplicate detection ───────────────────────────────────────────────────────────────── */

export async function findSimilarProducts(name, { excludeId = null, limit = 5 } = {}) {
    const normalized = normalizeName(name);
    if (!normalized) return { normalized, exact: null, similar: [] };
    const compact = compactName(normalized);
    const notSelf = excludeId ? { _id: { $ne: excludeId } } : {};
    const exact = await Product.findOne({ normalizedName: normalized, ...notSelf }).select("productName isArchived").lean();
    const tokens = nameTokens(normalized);
    const candidates = await Product.find({
        ...notSelf,
        normalizedName: { $ne: normalized },
        $or: [{ nameTokens: { $in: tokens } }, { compactName: { $regex: `^${escapeRegex(compact.slice(0, 3))}` } }],
    })
        .select("productName normalizedName isArchived")
        .limit(300)
        .lean();
    const similar = candidates
        .map((p) => ({ id: String(p._id), productName: p.productName, isArchived: p.isArchived, score: similarity(normalized, p.normalizedName) }))
        .filter((p) => p.score >= SIMILARITY_THRESHOLD)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((p) => ({ ...p, score: Math.round(p.score * 100) / 100 }));
    return { normalized, exact: exact ? { id: String(exact._id), productName: exact.productName, isArchived: exact.isArchived } : null, similar };
}

async function assertNameAvailable(name, { excludeId, confirmSimilar }) {
    const { exact, similar } = await findSimilarProducts(name, { excludeId });
    if (exact) {
        throw new AppError(409, "DUPLICATE_PRODUCT", exact.isArchived ? `“${exact.productName}” is in the Recycle Bin. Restore it instead of creating a duplicate.` : `“${exact.productName}” already exists. Open it to add stock instead.`, {
            existing: exact,
            fields: { productName: "A product with this name already exists" },
        });
    }
    if (similar.length && !confirmSimilar) {
        throw new AppError(409, "SIMILAR_PRODUCTS", "Products with very similar names already exist. Check them before creating a new one.", { similar });
    }
}

/** Barcodes must be unique across every product (archived products keep theirs reserved). */
async function assertBarcodesAvailable(levels, excludeId) {
    const fields = {};
    const seen = new Map();
    levels.forEach((l, i) => {
        if (!l.barcode) return;
        if (seen.has(l.barcode)) fields[`levels.${i}.barcode`] = `Same barcode as ${levels[seen.get(l.barcode)].levelName}`;
        else seen.set(l.barcode, i);
    });
    const codes = [...seen.keys()];
    if (codes.length) {
        const clashes = await Product.find({ barcodes: { $in: codes }, ...(excludeId ? { _id: { $ne: excludeId } } : {}) })
            .select("productName barcodes")
            .lean();
        for (const p of clashes) {
            for (const code of p.barcodes) {
                if (seen.has(code)) fields[`levels.${seen.get(code)}.barcode`] = `Already used by “${p.productName}”`;
            }
        }
    }
    if (Object.keys(fields).length) throw new AppError(409, "DUPLICATE_BARCODE", "Each barcode can only be used once.", { fields });
}

/* ─── Input shaping ─────────────────────────────────────────────────────────────────────── */

/**
 * Validate the packaging chain and convert prices; keeps existing level ids where given.
 * Cost prices: only the biggest level's entered cost counts; all smaller levels are derived from it.
 * `useCostInput: false` ignores entered costs (what the costs would be from the saved ones alone).
 */
function shapeLevels(input, existingLevels = [], { useCostInput = true } = {}) {
    const known = new Map(existingLevels.map((l) => [String(l._id), l]));
    const fields = {};
    const prepared = input.map((l, i) => {
        if (l.id && !known.has(String(l.id))) fields[`levels.${i}.id`] = "Unknown packaging level";
        const image = (l.id && known.get(String(l.id))?.image) || null; // images are managed by their own endpoint
        let wholesalePrice = 0;
        let costPrice = (l.id && known.get(String(l.id))?.costPrice) || 0;
        // Only the biggest level's cost is taken from the input; smaller ones are always calculated.
        if (useCostInput && i === input.length - 1 && l.costPrice !== undefined && l.costPrice !== null) {
            try {
                costPrice = costToUnits(Number(l.costPrice).toFixed(4)); // entered at up to 4 decimals
            } catch (err) {
                fields[`levels.${i}.costPrice`] = err.message;
            }
        }
        try {
            wholesalePrice = priceToMinor(l.wholesalePrice ?? 0);
        } catch (err) {
            fields[`levels.${i}.wholesalePrice`] = err.message;
        }
        const barcode = l.barcode ? String(l.barcode).trim() : null;
        return { _id: l.id ? new mongoose.Types.ObjectId(String(l.id)) : new mongoose.Types.ObjectId(), levelName: l.levelName, conversionQuantity: l.conversionQuantity, barcode: barcode || null, wholesalePrice, costPrice, image };
    });
    const { levels, errors } = buildHierarchy(prepared);
    Object.assign(fields, errors);
    if (Object.keys(fields).length) throw new AppError(400, "VALIDATION_ERROR", "Please check the packaging levels.", { fields });
    const costs = deriveCosts(levels, resolveTopCost(levels));
    return levels.map((l, i) => ({ ...l, costPrice: costs[i] }));
}

async function resolveCategory(categoryId) {
    if (!categoryId) return null;
    const c = await Category.findById(categoryId).lean();
    if (!c || c.isArchived) throw badRequest("Choose an existing category", { fields: { categoryId: "Unknown category" } });
    return c._id;
}

const cleanKeywords = (list = []) => [...new Set(list.map((k) => String(k).trim().toLowerCase()).filter(Boolean))].slice(0, 30);

/* ─── Create ────────────────────────────────────────────────────────────────────────────── */

export async function createProduct(req, input) {
    const productName = cleanName(input.productName);
    const levels = shapeLevels(input.levels);

    // Creating needs products:create; setting prices or a threshold also needs those permissions.
    const needed = ["products:view", "products:create"];
    if (levels.some((l) => l.wholesalePrice > 0)) needed.push("prices:wholesale");
    if (levels.some((l) => l.costPrice > 0)) needed.push("prices:cost");
    if ((input.minimumStockQuantity ?? 0) > 0) needed.push("products:min-stock");
    await assertCan(req, needed, { action: "product.create", notes: productName });

    await assertNameAvailable(productName, { confirmSimilar: input.confirmSimilar });
    await assertBarcodesAvailable(levels);
    const category = await resolveCategory(input.categoryId);
    const normalized = normalizeName(productName);

    return inTransaction(async (session) => {
        const [product] = await Product.create(
            [
                {
                    productName,
                    normalizedName: normalized,
                    compactName: compactName(normalized),
                    nameTokens: nameTokens(normalized),
                    keywords: cleanKeywords(input.keywords),
                    category,
                    description: input.description ?? "",
                    minimumStockQuantity: input.minimumStockQuantity ?? 0,
                    tracksExpiry: input.tracksExpiry ?? true,
                    levels,
                    createdBy: req.user._id,
                    updatedBy: req.user._id,
                },
            ],
            { session }
        );
        await recordActivity(
            req,
            { action: "product.create", product: product._id, productName, newValue: { levels: levels.map((l) => `${l.levelName} = ${l.conversionToBaseUnit}`), minimumStockQuantity: product.minimumStockQuantity } },
            { session }
        );
        return product.toObject();
    });
}

/* ─── Update ────────────────────────────────────────────────────────────────────────────── */

async function hasStockHistory(productId) {
    const [moved, balance] = await Promise.all([InventoryMovement.exists({ product: productId }), InventoryBalance.findOne({ product: productId, quantity: { $gt: 0 } }).select("_id").lean()]);
    return Boolean(moved || balance);
}

async function currentStock(productId) {
    const rows = await InventoryBalance.find({ product: productId }).select("quantity").lean();
    return rows.reduce((s, r) => s + r.quantity, 0);
}

/** Compare the stored chain with the submitted one. */
function diffLevels(oldLevels, newLevels) {
    const oldById = new Map(oldLevels.map((l) => [String(l._id), l]));
    const newIds = new Set(newLevels.map((l) => String(l._id)));
    const removed = oldLevels.filter((l) => !newIds.has(String(l._id)));
    const added = newLevels.filter((l) => !oldById.has(String(l._id)));
    const structural = [];
    const conversionChanged = [];
    const barcodes = [];
    const wholesale = [];
    const cost = [];
    for (const l of newLevels) {
        const o = oldById.get(String(l._id));
        if (!o) {
            if (l.barcode) barcodes.push({ level: l.levelName, from: null, to: l.barcode });
            if (l.wholesalePrice) wholesale.push({ level: l.levelName, from: null, to: priceFromMinor(l.wholesalePrice) });
            if (l.costPrice) cost.push({ level: l.levelName, from: null, to: costExact(l.costPrice) });
            continue;
        }
        if (o.levelName !== l.levelName) structural.push({ level: l.levelName, field: "levelName", from: o.levelName, to: l.levelName });
        if (o.levelOrder !== l.levelOrder) structural.push({ level: l.levelName, field: "levelOrder", from: o.levelOrder, to: l.levelOrder });
        if (o.conversionQuantity !== l.conversionQuantity) structural.push({ level: l.levelName, field: "conversionQuantity", from: o.conversionQuantity, to: l.conversionQuantity });
        if (o.conversionToBaseUnit !== l.conversionToBaseUnit) conversionChanged.push({ level: l.levelName, from: o.conversionToBaseUnit, to: l.conversionToBaseUnit });
        if ((o.barcode ?? null) !== (l.barcode ?? null)) barcodes.push({ level: l.levelName, from: o.barcode ?? null, to: l.barcode ?? null });
        if (o.wholesalePrice !== l.wholesalePrice) wholesale.push({ level: l.levelName, from: priceFromMinor(o.wholesalePrice), to: priceFromMinor(l.wholesalePrice) });
        if ((o.costPrice ?? 0) !== (l.costPrice ?? 0)) cost.push({ level: l.levelName, from: costExact(o.costPrice ?? 0), to: costExact(l.costPrice ?? 0) });
    }
    for (const r of removed) if (r.barcode) barcodes.push({ level: r.levelName, from: r.barcode, to: null });
    const packaging = structural.length > 0 || added.length > 0 || removed.length > 0;
    const baseChanged = String(oldLevels[0]?._id) !== String(newLevels[0]?._id);
    return { removed, added, structural, conversionChanged, barcodes, wholesale, cost, packaging, baseChanged };
}

/**
 * Partial update. `levels`, when present, is the complete new chain (existing levels keep their id).
 * Each changed group needs its own permission. Packaging changes that alter how existing stock
 * reads require { confirmPackagingChange: true }; history is never rewritten either way.
 */
export async function updateProduct(req, productId, input) {
    const product = await Product.findById(productId).lean();
    if (!product) throw notFound("Product not found");
    if (product.isArchived) throw new AppError(409, "PRODUCT_ARCHIVED", "This product is in the Recycle Bin. Restore it before editing it.");
    if (input.version !== undefined && input.version !== product.__v) {
        throw new AppError(409, "VERSION_CONFLICT", "Someone else changed this product. Reload to see the latest version.");
    }

    const oldLevels = [...product.levels].sort((a, b) => a.levelOrder - b.levelOrder);
    const set = {};
    const general = [];
    if (input.productName !== undefined && cleanName(input.productName) !== product.productName) {
        const name = cleanName(input.productName);
        general.push({ field: "productName", from: product.productName, to: name });
        const normalized = normalizeName(name);
        if (normalized !== product.normalizedName) await assertNameAvailable(name, { excludeId: product._id, confirmSimilar: input.confirmSimilar });
        Object.assign(set, { productName: name, normalizedName: normalized, compactName: compactName(normalized), nameTokens: nameTokens(normalized) });
    }
    if (input.keywords !== undefined) {
        const kw = cleanKeywords(input.keywords);
        if (kw.join("|") !== (product.keywords ?? []).join("|")) {
            general.push({ field: "keywords", from: product.keywords, to: kw });
            set.keywords = kw;
        }
    }
    if (input.categoryId !== undefined) {
        const cat = await resolveCategory(input.categoryId);
        if (String(cat ?? "") !== String(product.category ?? "")) {
            general.push({ field: "category", from: product.category ? String(product.category) : null, to: cat ? String(cat) : null });
            set.category = cat;
        }
    }
    if (input.description !== undefined && input.description !== product.description) {
        general.push({ field: "description", from: product.description, to: input.description });
        set.description = input.description;
    }
    if (input.tracksExpiry !== undefined && input.tracksExpiry !== product.tracksExpiry) {
        general.push({ field: "tracksExpiry", from: product.tracksExpiry, to: input.tracksExpiry });
        set.tracksExpiry = input.tracksExpiry;
    }
    let minStock = null;
    if (input.minimumStockQuantity !== undefined && input.minimumStockQuantity !== product.minimumStockQuantity) {
        minStock = { from: product.minimumStockQuantity, to: input.minimumStockQuantity };
        set.minimumStockQuantity = input.minimumStockQuantity;
    }

    let diff = null;
    let newLevels = null;
    if (input.levels !== undefined) {
        // Once the product has stock, costs are SYSTEM-CONTROLLED by the moving average: an entered cost is
        // ignored and every level follows the stock value (exact value ÷ quantity × the level's units).
        const balance = await InventoryBalance.findOne({ product: product._id }).lean();
        const perBase = balance?.quantity > 0 ? balance.value / balance.quantity : balance?.averageCost > 0 ? balance.averageCost : 0;
        if (perBase > 0) {
            newLevels = shapeLevels(input.levels, oldLevels, { useCostInput: false }).map((l) => ({ ...l, costPrice: perBase * l.conversionToBaseUnit }));
            diff = diffLevels(oldLevels, newLevels);
            diff.cost = [];
        } else {
            newLevels = shapeLevels(input.levels, oldLevels);
            diff = diffLevels(oldLevels, newLevels);
            // No stock yet: the biggest level's cost is the starting cost. A cost change is only that entered
            // cost differing from what the saved costs give; smaller levels following a packaging change are not.
            const fromSaved = shapeLevels(input.levels, oldLevels, { useCostInput: false });
            const top = newLevels[newLevels.length - 1];
            const before = fromSaved[fromSaved.length - 1].costPrice;
            diff.cost = Math.abs(top.costPrice - before) >= 0.5 ? [{ level: top.levelName, from: costExact(before), to: costExact(top.costPrice) }] : [];
        }
    }

    // Permissions for exactly what changed.
    const needed = ["products:view"];
    if (general.length) needed.push("products:edit");
    if (minStock) needed.push("products:min-stock");
    if (diff?.packaging) needed.push("packaging:manage");
    // Barcodes are no longer used in the app; any change to saved ones counts as a packaging change.
    if (diff?.barcodes.length && !diff?.packaging) needed.push("packaging:manage");
    if (diff?.wholesale.length) needed.push("prices:wholesale");
    if (diff?.cost.length) needed.push("prices:cost");
    await assertCan(req, [...new Set(needed)], { action: "product.update", product });

    const nothing = !general.length && !minStock && !(diff && (diff.packaging || diff.barcodes.length || diff.wholesale.length || diff.cost.length));
    if (nothing) return { product, changed: false };

    // Protect existing stock and history.
    let impact = null;
    if (diff && (diff.packaging || diff.conversionChanged.length)) {
        const history = await hasStockHistory(product._id);
        if (history && diff.baseChanged) {
            throw new AppError(409, "BASE_UNIT_LOCKED", `The base unit (“${oldLevels[0].levelName}”) can't change once the product has stock history, because all stock is counted in it. You can still add, rename or remove larger packaging.`);
        }
        if (history && (diff.conversionChanged.length || diff.removed.length)) {
            const stock = await currentStock(product._id);
            impact = {
                conversionChanges: diff.conversionChanged,
                removedLevels: diff.removed.map((l) => l.levelName),
                stockBaseQuantity: stock,
                before: breakdown(stock, oldLevels).packed,
                after: breakdown(stock, newLevels).packed,
                movementCount: await InventoryMovement.countDocuments({ product: product._id }),
                note: "Stock is counted in the base unit, so the total doesn't change. Historical movements and batches keep the conversion factors they were recorded with.",
            };
            if (!input.confirmPackagingChange) throw new AppError(409, "CONFIRMATION_REQUIRED", "This packaging change affects how existing stock is shown. Review and confirm.", { impact });
        }
    }
    if (diff?.barcodes.length) await assertBarcodesAvailable(newLevels, product._id);

    const saved = await inTransaction(async (session) => {
        const doc = await Product.findById(product._id).session(session);
        if (doc.__v !== product.__v) throw new AppError(409, "VERSION_CONFLICT", "Someone else changed this product. Reload to see the latest version.");
        Object.assign(doc, set);
        if (newLevels) {
            doc.levels = newLevels;
            if (diff.removed.length && (await hasStockHistory(product._id))) {
                doc.retiredLevels.push(...diff.removed.map((l) => ({ _id: l._id, levelName: l.levelName, conversionToBaseUnit: l.conversionToBaseUnit, retiredBy: req.user._id })));
            }
        }
        doc.updatedBy = req.user._id;
        doc.increment();
        await doc.save({ session });

        const base = { product: doc._id, productName: doc.productName };
        const log = (action, previousValue, newValue, notes = "") => recordActivity(req, { ...base, action, previousValue, newValue, notes }, { session });
        if (general.length) await log("product.update", Object.fromEntries(general.map((g) => [g.field, g.from])), Object.fromEntries(general.map((g) => [g.field, g.to])));
        if (minStock) await log("product.minstock.change", minStock.from, minStock.to);
        if (diff?.packaging) {
            await log(
                "product.packaging.change",
                oldLevels.map((l) => ({ levelName: l.levelName, conversionToBaseUnit: l.conversionToBaseUnit })),
                newLevels.map((l) => ({ levelName: l.levelName, conversionToBaseUnit: l.conversionToBaseUnit })),
                impact ? "Confirmed change affecting existing stock" : ""
            );
        }
        if (diff?.barcodes.length) await log("product.barcode.change", diff.barcodes.map((b) => ({ level: b.level, barcode: b.from })), diff.barcodes.map((b) => ({ level: b.level, barcode: b.to })));
        if (diff?.wholesale.length) await log("product.price.change", diff.wholesale.map((p) => ({ level: p.level, wholesalePrice: p.from })), diff.wholesale.map((p) => ({ level: p.level, wholesalePrice: p.to })));
        if (diff?.cost.length) await log("product.cost.change", diff.cost.map((p) => ({ level: p.level, costPrice: p.from })), diff.cost.map((p) => ({ level: p.level, costPrice: p.to })));
        return doc.toObject();
    }).catch((err) => {
        if (err?.name === "VersionError") throw new AppError(409, "VERSION_CONFLICT", "Someone else changed this product. Reload to see the latest version.");
        if (err?.code === 11000 && err.keyPattern?.barcodes) throw new AppError(409, "DUPLICATE_BARCODE", "One of these barcodes was just taken by another product.");
        if (err?.code === 11000 && err.keyPattern?.normalizedName) throw new AppError(409, "DUPLICATE_PRODUCT", "A product with this name already exists.");
        throw err;
    });
    return { product: saved, changed: true, impact };
}

/* ─── Recycle Bin: delete → restore, or (super admin) delete permanently ──────────────────────
 * A deleted product sits in the Recycle Bin: isArchived = true (the field keeps its old name),
 * with who/when and the stock it had at that moment. It leaves every search, list and picker, can't
 * be sold, bought or adjusted, and keeps all its history. Restoring flips it back: same id, same
 * packaging, same stock (stock never moves in or out of the bin, so nothing is ever duplicated).
 * Permanent deletion removes the product itself; invoices, purchases, movements and the activity
 * log keep their own name snapshots, so history and reports stay exact.
 */

const baseLevelName = (product) => product.levels.find((l) => l.levelOrder === 0)?.levelName ?? "units";

async function stockSnapshot(productId, session = null) {
    const q = InventoryBalance.find({ product: productId }).select("quantity value");
    const rows = await (session ? q.session(session) : q).lean();
    return { quantity: rows.reduce((s, r) => s + r.quantity, 0), value: rows.reduce((s, r) => s + (r.value ?? 0), 0) };
}

export async function deleteProduct(req, productId, { confirm = false, notes = "" } = {}) {
    const product = await Product.findById(productId).lean();
    if (!product) throw notFound("Product not found");
    if (product.isArchived) throw conflict("This product is already in the Recycle Bin.");
    const stock = await stockSnapshot(product._id);
    const movements = await InventoryMovement.countDocuments({ product: product._id });
    if ((stock.quantity > 0 || movements > 0) && !confirm) {
        const msg =
            stock.quantity > 0
                ? `This product still has ${stock.quantity} ${baseLevelName(product)} in stock. The stock is kept as it is. Move it to the Recycle Bin anyway?`
                : "This product has history (purchases, sales or stock changes). The history is kept. Move it to the Recycle Bin anyway?";
        throw new AppError(409, stock.quantity > 0 ? "STOCK_REMAINS" : "HAS_HISTORY", msg, { stockBaseQuantity: stock.quantity, movements });
    }
    return inTransaction(async (session) => {
        const snap = await stockSnapshot(product._id, session);
        const doc = await Product.findOneAndUpdate(
            { _id: product._id, isArchived: false },
            { $set: { isArchived: true, archivedAt: new Date(), archivedBy: req.user._id, archivedByName: displayName(req.user), deletedStock: snap, updatedBy: req.user._id }, $inc: { __v: 1 } },
            { returnDocument: "after", session }
        ).lean();
        if (!doc) throw conflict("This product is already in the Recycle Bin.");
        await recordActivity(req, { action: "product.delete", product: doc._id, productName: doc.productName, previousValue: { inRecycleBin: false, stock: snap.quantity }, newValue: { inRecycleBin: true }, notes }, { session });
        return doc;
    });
}

export async function restoreProduct(req, productId) {
    // A restored product must land in a live category: if its category is in the Recycle Bin too, say so.
    const current = await Product.findById(productId, { category: 1 }).lean();
    if (current?.category) {
        const cat = await Category.findById(current.category, { name: 1, isArchived: 1 }).lean();
        if (cat?.isArchived) throw new AppError(409, "CATEGORY_IN_RECYCLE_BIN", `Its category “${cat.name}” is in the Recycle Bin. Restore the category first (Recycle Bin → Categories).`, { category: { id: String(cat._id), name: cat.name } });
    }
    return inTransaction(async (session) => {
        const doc = await Product.findOneAndUpdate(
            { _id: productId, isArchived: true },
            { $set: { isArchived: false, archivedAt: null, archivedBy: null, archivedByName: null, deletedStock: null, updatedBy: req.user._id }, $inc: { __v: 1 } },
            { returnDocument: "after", session }
        ).lean();
        if (!doc) {
            if (!(await Product.exists({ _id: productId }))) throw notFound("Product not found — it may have been deleted permanently.");
            throw conflict("This product isn't in the Recycle Bin.");
        }
        await recordActivity(req, { action: "product.restore", product: doc._id, productName: doc.productName, previousValue: { inRecycleBin: true }, newValue: { inRecycleBin: false } }, { session });
        return doc;
    });
}

/**
 * Super admin only (the route also needs a fresh password check and the typed phrase PERMANENTLY DELETE).
 * The product must already be in the Recycle Bin, no stock left (stock is never silently written off: restore it and adjust first),
 * and nothing still waiting on it (pending invoices or customer order requests).
 */
export async function purgeProduct(req, productId, { notes = "" } = {}) {
    const product = await Product.findById(productId).lean();
    if (!product) throw notFound("Product not found — it may already have been deleted permanently.");
    if (!product.isArchived) throw conflict("Move this product to the Recycle Bin first.");
    const stock = await stockSnapshot(product._id);
    if (stock.quantity > 0) {
        throw new AppError(409, "STOCK_REMAINS", `It still has ${stock.quantity} ${baseLevelName(product)} in stock. Restore it and adjust the stock to zero first, so the inventory value stays correct.`, { stockBaseQuantity: stock.quantity });
    }
    const db = mongoose.connection.db;
    const pendingSales = await db.collection("sales").countDocuments({ stage: "pending", "items.product": product._id });
    const pendingOrders = await db.collection("order_requests").countDocuments({ status: "pending", "items.product": product._id });
    if (pendingSales || pendingOrders) {
        throw new AppError(409, "STILL_IN_USE", `It is still on ${pendingSales} pending invoice(s) and ${pendingOrders} pending order request(s). Finish or cancel them first.`, { pendingSales, pendingOrders });
    }
    const files = [product.publicImage, ...product.levels.map((l) => l.image)].filter(Boolean);
    await inTransaction(async (session) => {
        const r = await Product.deleteOne({ _id: product._id, isArchived: true }, { session });
        if (r.deletedCount !== 1) throw conflict("This product was restored or deleted meanwhile.");
        await InventoryBalance.deleteMany({ product: product._id }, { session });
        await InventoryBatch.deleteMany({ product: product._id, remainingQuantity: { $lte: 0 } }, { session });
        await recordActivity(
            req,
            {
                action: "product.purge",
                product: product._id,
                productName: product.productName,
                previousValue: {
                    productName: product.productName,
                    levels: product.levels.map((l) => ({ levelName: l.levelName, conversionToBaseUnit: l.conversionToBaseUnit })),
                    deletedAt: product.archivedAt,
                    deletedBy: product.archivedByName ?? null,
                },
                newValue: { permanentlyDeleted: true },
                notes,
            },
            { session }
        );
    });
    for (const f of files) await deleteFile(f).catch(() => {});
    return { id: String(product._id), productName: product.productName };
}

/* ─── Images ────────────────────────────────────────────────────────────────────────────── */

/**
 * Product images are public files (ids are unguessable) owned by the PRODUCT id, not the uploader,
 * so deleting an employee's account (which removes files they own) never removes product images.
 */
export async function setImage(req, productId, buffer, { levelId = null } = {}) {
    const product = await Product.findById(productId).lean();
    if (!product) throw notFound("Product not found");
    if (product.isArchived) throw new AppError(409, "PRODUCT_ARCHIVED", "This product is in the Recycle Bin. Restore it before editing it.");
    const level = levelId ? product.levels.find((l) => String(l._id) === String(levelId)) : null;
    if (levelId && !level) throw notFound("Packaging level not found");
    const file = await saveImage(buffer, { owner: product._id, purpose: "product", width: 800, height: 800, fit: "inside", visibility: "public" });
    const previous = level ? level.image : product.publicImage;
    const update = level ? { $set: { "levels.$[l].image": file._id } } : { $set: { publicImage: file._id } };
    const doc = await Product.findOneAndUpdate({ _id: product._id }, update, { returnDocument: "after", ...(level ? { arrayFilters: [{ "l._id": level._id }] } : {}) }).lean();
    await deleteFile(previous);
    await recordActivity(req, { action: "product.image.update", product: product._id, productName: product.productName, levelName: level?.levelName ?? null });
    return doc;
}

export async function removeImage(req, productId, { levelId = null } = {}) {
    const product = await Product.findById(productId).lean();
    if (!product) throw notFound("Product not found");
    const level = levelId ? product.levels.find((l) => String(l._id) === String(levelId)) : null;
    if (levelId && !level) throw notFound("Packaging level not found");
    const previous = level ? level.image : product.publicImage;
    const update = level ? { $set: { "levels.$[l].image": null } } : { $set: { publicImage: null } };
    const doc = await Product.findOneAndUpdate({ _id: product._id }, update, { returnDocument: "after", ...(level ? { arrayFilters: [{ "l._id": level._id }] } : {}) }).lean();
    await deleteFile(previous);
    await recordActivity(req, { action: "product.image.remove", product: product._id, productName: product.productName, levelName: level?.levelName ?? null });
    return doc;
}
