import mongoose from "mongoose";
import { notFound } from "../../../utils/AppError.js";
import { normalizeName } from "../lib/names.js";
import { Category, Product } from "../models/product.model.js";
import { Activity, InventoryBalance, InventoryBatch, InventoryMovement } from "../models/inventory.model.js";
import { escapeRegex, getSettings } from "./common.js";
import { toActivity, toBatch, toMovement, toProduct } from "./serializers.js";

const DAY = 86_400_000;
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const paged = (items, total, page, limit) => ({ items, total, page, pages: Math.max(1, Math.ceil(total / limit)) });

/** Stock + expiry figures joined onto products (one warehouse today; sums are warehouse-ready). */
function stockStages(now, soon) {
    return [
        {
            $lookup: {
                from: "inventory_balances",
                localField: "_id",
                foreignField: "product",
                as: "_bal",
                pipeline: [{ $group: { _id: null, quantity: { $sum: "$quantity" }, value: { $sum: "$value" } } }],
            },
        },
        {
            $lookup: {
                from: "inventory_batches",
                localField: "_id",
                foreignField: "product",
                as: "_exp",
                pipeline: [
                    { $match: { remainingQuantity: { $gt: 0 }, expiresAt: { $ne: null } } },
                    {
                        $group: {
                            _id: null,
                            expiredQuantity: { $sum: { $cond: [{ $lte: ["$expiresAt", now] }, "$remainingQuantity", 0] } },
                            expiringQuantity: { $sum: { $cond: [{ $and: [{ $gt: ["$expiresAt", now] }, { $lte: ["$expiresAt", soon] }] }, "$remainingQuantity", 0] } },
                            nextExpiry: { $min: { $cond: [{ $gt: ["$expiresAt", now] }, "$expiresAt", null] } },
                        },
                    },
                ],
            },
        },
        {
            $addFields: {
                _stock: { $ifNull: [{ $first: "$_bal.quantity" }, 0] },
                _value: { $ifNull: [{ $first: "$_bal.value" }, 0] },
                _expiredQty: { $ifNull: [{ $first: "$_exp.expiredQuantity" }, 0] },
                _expiringQty: { $ifNull: [{ $first: "$_exp.expiringQuantity" }, 0] },
                _nextExpiry: { $ifNull: [{ $first: "$_exp.nextExpiry" }, null] },
            },
        },
        {
            $addFields: {
                _status: {
                    $switch: {
                        branches: [
                            { case: { $lte: ["$_stock", 0] }, then: "out" },
                            { case: { $and: [{ $gt: ["$minimumStockQuantity", 0] }, { $lt: ["$_stock", "$minimumStockQuantity"] }] }, then: "low" },
                        ],
                        default: "ok",
                    },
                },
            },
        },
    ];
}

const expiryOf = (p) => ({ expiredQuantity: p._expiredQty, expiringQuantity: p._expiringQty, nextExpiry: p._nextExpiry });

async function categoriesById(ids) {
    const list = await Category.find({ _id: { $in: [...new Set(ids.filter(Boolean).map(String))] } }).select("name").lean();
    return new Map(list.map((c) => [String(c._id), { id: String(c._id), name: c.name }]));
}

async function averageCosts(productIds) {
    const rows = await InventoryBalance.aggregate([
        { $match: { product: { $in: productIds } } },
        { $group: { _id: "$product", quantity: { $sum: "$quantity" }, value: { $sum: "$value" }, averageCost: { $max: "$averageCost" } } },
    ]);
    // Single warehouse: averageCost is that balance's. Several: weighted by value / quantity.
    return new Map(rows.map((r) => [String(r._id), r.quantity > 0 ? Math.round(r.value / r.quantity) : r.averageCost]));
}

/**
 * Products list with search, filters, sort and pagination.
 * filters: { search, barcode, categoryId, stock: all|ok|low|out, expiry: all|expired|expiring, archived: active|archived|all, sort }
 */
export async function listProducts(filters, vis, { page = 1, limit = 20 } = {}) {
    const { expiryWarningDays } = await getSettings();
    const now = new Date();
    const soon = new Date(now.getTime() + expiryWarningDays * DAY);
    const match = {};
    if (filters.archived === "active") match.isArchived = false;
    else if (filters.archived === "archived") match.isArchived = true;
    if (filters.categoryId) match.category = oid(filters.categoryId);
    if (filters.barcode) match.barcodes = filters.barcode.trim();
    if (filters.search) {
        const q = filters.search.trim();
        const rx = new RegExp(escapeRegex(normalizeName(q)), "i");
        match.$or = [{ normalizedName: rx }, { keywords: { $regex: escapeRegex(q.toLowerCase()) } }, { barcodes: q }];
    }

    const post = {};
    if (vis.stock && filters.stock && filters.stock !== "all") post._status = filters.stock;
    if (filters.expiry === "expired") post._expiredQty = { $gt: 0 };
    if (filters.expiry === "expiring") post._expiringQty = { $gt: 0 };

    const sorts = {
        name: { productName: 1 },
        "-name": { productName: -1 },
        "-updated": { updatedAt: -1 },
        "-created": { createdAt: -1 },
        stock: { _stock: 1 },
        "-stock": { _stock: -1 },
        expiry: { _nextExpiry: 1 },
        deleted: { archivedAt: -1 },
    };
    const sort = { ...(sorts[filters.sort] ?? sorts.name), _id: 1 };

    const [result] = await Product.aggregate([
        { $match: match },
        ...stockStages(now, soon),
        ...(Object.keys(post).length ? [{ $match: post }] : []),
        { $sort: sort },
        { $facet: { items: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: "n" }] } },
    ]);
    const rows = result.items;
    const cats = await categoriesById(rows.map((r) => r.category));
    const costs = vis.cost ? await averageCosts(rows.map((r) => r._id)) : new Map();
    const items = rows.map((p) =>
        toProduct(p, vis, { stock: p._stock, value: p._value, averageCost: costs.get(String(p._id)) ?? 0, expiry: expiryOf(p), category: p.category ? cats.get(String(p.category)) ?? null : null })
    );
    return { ...paged(items, result.total[0]?.n ?? 0, page, limit), expiryWarningDays };
}

export async function getProduct(productId, vis) {
    const { expiryWarningDays } = await getSettings();
    const now = new Date();
    const [p] = await Product.aggregate([{ $match: { _id: oid(productId) } }, ...stockStages(now, new Date(now.getTime() + expiryWarningDays * DAY))]);
    if (!p) throw notFound("Product not found");
    const cats = await categoriesById([p.category]);
    const costs = vis.cost ? await averageCosts([p._id]) : new Map();
    return toProduct(p, vis, { stock: p._stock, value: p._value, averageCost: costs.get(String(p._id)) ?? 0, expiry: expiryOf(p), category: p.category ? cats.get(String(p.category)) ?? null : null });
}

/** Barcode scan → product, the exact level, its conversion factor, both prices and available stock. */
export async function lookupBarcode(code, vis) {
    const product = await Product.findOne({ barcodes: code.trim() }).lean();
    if (!product) throw notFound("No product has this barcode");
    const level = product.levels.find((l) => l.barcode === code.trim());
    const full = await getProduct(product._id, vis);
    return { product: full, level: full.levels.find((l) => l.id === String(level._id)) };
}

export async function dashboard(vis) {
    const { expiryWarningDays } = await getSettings();
    const now = new Date();
    const soon = new Date(now.getTime() + expiryWarningDays * DAY);
    const [counts] = await Product.aggregate([
        ...stockStages(now, soon),
        {
            $group: {
                _id: null,
                total: { $sum: 1 },
                archived: { $sum: { $cond: ["$isArchived", 1, 0] } },
                low: { $sum: { $cond: [{ $and: [{ $not: ["$isArchived"] }, { $eq: ["$_status", "low"] }] }, 1, 0] } },
                out: { $sum: { $cond: [{ $and: [{ $not: ["$isArchived"] }, { $eq: ["$_status", "out"] }] }, 1, 0] } },
                productsExpiring: { $sum: { $cond: [{ $gt: ["$_expiringQty", 0] }, 1, 0] } },
                productsWithExpired: { $sum: { $cond: [{ $gt: ["$_expiredQty", 0] }, 1, 0] } },
                value: { $sum: "$_value" },
            },
        },
    ]);
    const [expiredBatches, expiringBatches] = await Promise.all([
        InventoryBatch.countDocuments({ remainingQuantity: { $gt: 0 }, expiresAt: { $ne: null, $lte: now } }),
        InventoryBatch.countDocuments({ remainingQuantity: { $gt: 0 }, expiresAt: { $gt: now, $lte: soon } }),
    ]);
    const c = counts ?? { total: 0, archived: 0, low: 0, out: 0, productsExpiring: 0, productsWithExpired: 0, value: 0 };
    const out = {
        totalProducts: c.total - c.archived, // products in the Recycle Bin are not counted
        activeProducts: c.total - c.archived,
        archivedProducts: c.archived,
        expiredBatches,
        expiringBatches,
        productsApproachingExpiry: c.productsExpiring,
        productsWithExpiredStock: c.productsWithExpired,
        expiryWarningDays,
    };
    if (vis.stock) Object.assign(out, { lowStockProducts: c.low, outOfStockProducts: c.out });
    if (vis.valuation) out.inventoryValue = Math.round(c.value) / 10_000;
    return out;
}

/** filters: { productId, status: active|depleted|expired|expiring|all } */
export async function listBatches(filters, vis, { page = 1, limit = 20 } = {}) {
    const { expiryWarningDays } = await getSettings();
    const now = new Date();
    const soon = new Date(now.getTime() + expiryWarningDays * DAY);
    const q = {};
    if (filters.productId) q.product = filters.productId;
    if (filters.status === "active") q.remainingQuantity = { $gt: 0 };
    if (filters.status === "depleted") q.remainingQuantity = 0;
    if (filters.status === "expired") Object.assign(q, { remainingQuantity: { $gt: 0 }, expiresAt: { $ne: null, $lte: now } });
    if (filters.status === "expiring") Object.assign(q, { remainingQuantity: { $gt: 0 }, expiresAt: { $gt: now, $lte: soon } });
    const sort = filters.status === "expired" || filters.status === "expiring" ? { expiresAt: 1, _id: 1 } : { receivedAt: -1, _id: -1 };
    const [rows, total] = await Promise.all([
        InventoryBatch.find(q).sort(sort).skip((page - 1) * limit).limit(limit).populate("product", "productName levels").lean(),
        InventoryBatch.countDocuments(q),
    ]);
    const items = rows.map((b) => {
        const out = toBatch(b, vis, now, expiryWarningDays);
        const base = b.product?.levels?.find((l) => l.levelOrder === 0);
        out.baseUnit = base?.levelName ?? null;
        return out;
    });
    return { ...paged(items, total, page, limit), expiryWarningDays };
}

/** filters: { productId, type, actorId, from, to } */
export async function listMovements(filters, vis, { page = 1, limit = 20 } = {}) {
    const q = {};
    if (filters.productId) q.product = filters.productId;
    if (filters.type) q.type = filters.type;
    if (filters.actorId) q.actor = filters.actorId;
    if (filters.from || filters.to) q.createdAt = { ...(filters.from ? { $gte: new Date(filters.from) } : {}), ...(filters.to ? { $lte: new Date(filters.to) } : {}) };
    const [rows, total] = await Promise.all([InventoryMovement.find(q).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), InventoryMovement.countDocuments(q)]);
    const reversals = await InventoryMovement.find({ reversalOf: { $in: rows.map((r) => r._id) } }).select("reversalOf").lean();
    const reversedBy = new Map(reversals.map((r) => [String(r.reversalOf), r._id]));
    return paged(
        rows.map((m) => toMovement({ ...m, reversedBy: reversedBy.get(String(m._id)) ?? null }, vis)),
        total,
        page,
        limit
    );
}

/** filters: { productId, actorId, targetUserId, action (prefix), status } */
/**
 * Overview of employee activity: totals for today / 7 days, refused attempts, the most active people,
 * activity by kind and a 14-day series. Read-only, from the same append-only history.
 */
export async function activitySummary(now = new Date()) {
    const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const d7 = new Date(day0.getTime() - 6 * 86_400_000);
    const d14 = new Date(day0.getTime() - 13 * 86_400_000);
    const kind = { $arrayElemAt: [{ $split: ["$action", "."] }, 0] };
    const [[t], byActor, byKind, perDay, lastDenied] = await Promise.all([
        Activity.aggregate([
            { $match: { createdAt: { $gte: d14 } } },
            {
                $group: {
                    _id: null,
                    today: { $sum: { $cond: [{ $gte: ["$createdAt", day0] }, 1, 0] } },
                    week: { $sum: { $cond: [{ $gte: ["$createdAt", d7] }, 1, 0] } },
                    denied: { $sum: { $cond: [{ $and: [{ $gte: ["$createdAt", d7] }, { $ne: ["$status", "success"] }] }, 1, 0] } },
                    people: { $addToSet: { $cond: [{ $gte: ["$createdAt", d7] }, "$actor", null] } },
                },
            },
        ]),
        Activity.aggregate([{ $match: { createdAt: { $gte: d7 } } }, { $group: { _id: "$actor", name: { $last: "$actorName" }, n: { $sum: 1 }, denied: { $sum: { $cond: [{ $ne: ["$status", "success"] }, 1, 0] } }, last: { $max: "$createdAt" } } }, { $sort: { n: -1 } }, { $limit: 6 }]),
        Activity.aggregate([{ $match: { createdAt: { $gte: d7 } } }, { $group: { _id: kind, n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
        Activity.aggregate([{ $match: { createdAt: { $gte: d14 } } }, { $group: { _id: { day: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, ok: { $eq: ["$status", "success"] } }, n: { $sum: 1 } } }]),
        Activity.find({ status: { $ne: "success" } }).sort({ createdAt: -1 }).limit(5).lean(),
    ]);
    const days = [];
    for (let i = 13; i >= 0; i--) {
        const key = new Date(day0.getTime() - i * 86_400_000 + 12 * 3_600_000).toISOString().slice(0, 10);
        days.push({ day: key, done: perDay.find((p) => p._id.day === key && p._id.ok)?.n ?? 0, denied: perDay.find((p) => p._id.day === key && !p._id.ok)?.n ?? 0 });
    }
    return {
        today: t?.today ?? 0,
        week: t?.week ?? 0,
        denied: t?.denied ?? 0,
        people: (t?.people ?? []).filter(Boolean).length,
        byActor: byActor.map((a) => ({ id: String(a._id), name: a.name, count: a.n, denied: a.denied, last: a.last })),
        byKind: byKind.map((k) => ({ kind: k._id, count: k.n })),
        perDay: days,
        lastDenied: lastDenied.map(toActivity),
    };
}

export async function listActivity(filters, { page = 1, limit = 20 } = {}) {
    const q = {};
    if (filters.productId) q.product = filters.productId;
    if (filters.actorId) q.actor = filters.actorId;
    if (filters.targetUserId) q.targetUser = filters.targetUserId;
    if (filters.action) q.action = { $regex: `^${escapeRegex(filters.action)}` };
    if (filters.status && filters.status !== "all") q.status = filters.status;
    if (filters.from || filters.to) q.createdAt = { ...(filters.from ? { $gte: new Date(`${filters.from}T00:00:00`) } : {}), ...(filters.to ? { $lte: new Date(`${filters.to}T23:59:59.999`) } : {}) };
    const [rows, total] = await Promise.all([Activity.find(q).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Activity.countDocuments(q)]);
    return paged(rows.map(toActivity), total, page, limit);
}
