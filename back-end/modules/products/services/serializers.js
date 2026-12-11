import { publicFileUrl } from "../../../services/file.service.js";
import { breakdown } from "../lib/packaging.js";
import { costExact, costFromUnits, priceFromMinor } from "../lib/money.js";
import { isExpired } from "../lib/allocation.js";
import { autoDeleteAt } from "../lib/recycleBin.js";

const id = (v) => (v ? String(v._id ?? v) : null);

export function stockStatus(quantity, minimum) {
    if (quantity <= 0) return "out";
    if (minimum > 0 && quantity < minimum) return "low";
    return "ok";
}

export const toLevel = (l, vis = {}) => ({
    id: id(l._id),
    levelName: l.levelName,
    levelQuantityName: l.levelQuantityName ?? null,
    conversionQuantity: l.conversionQuantity,
    conversionToBaseUnit: l.conversionToBaseUnit,
    levelOrder: l.levelOrder,
    barcode: l.barcode ?? null,
    wholesalePrice: priceFromMinor(l.wholesalePrice),
    ...(vis.levelCost || vis.cost ? { costPrice: costExact(l.costPrice ?? 0) } : {}),
    imageUrl: publicFileUrl(l.image),
});

/**
 * Product as seen by one user. `extra` carries stock/expiry figures computed by queries; cost and
 * stock fields are only included when the viewer's permissions allow (vis from authz.visibility).
 */
export function toProduct(p, vis, extra = {}) {
    const levels = [...(p.levels ?? [])].sort((a, b) => a.levelOrder - b.levelOrder);
    const out = {
        id: id(p._id),
        productName: p.productName,
        imageUrl: publicFileUrl(p.publicImage),
        keywords: p.keywords ?? [],
        category: extra.category ?? (p.category ? { id: id(p.category), name: p.category.name ?? null } : null),
        description: p.description ?? "",
        minimumStockQuantity: p.minimumStockQuantity ?? 0,
        tracksExpiry: p.tracksExpiry !== false,
        baseUnit: levels[0]?.levelName ?? null,
        levels: levels.map((l) => toLevel(l, vis)),
        retiredLevels: (p.retiredLevels ?? []).map((r) => ({ id: id(r._id), levelName: r.levelName, conversionToBaseUnit: r.conversionToBaseUnit, retiredAt: r.retiredAt })),
        code: String(p._id).slice(-6).toUpperCase(),
        isArchived: Boolean(p.isArchived), // true = in the Recycle Bin
        inRecycleBin: Boolean(p.isArchived),
        archivedAt: p.archivedAt ?? null,
        archivedBy: id(p.archivedBy),
        deletedAt: p.isArchived ? p.archivedAt ?? null : null,
        autoDeleteAt: p.isArchived ? autoDeleteAt(p.archivedAt) : null, // the Recycle Bin empties itself after 30 days
        deletedBy: p.isArchived && p.archivedBy ? { id: id(p.archivedBy), name: p.archivedByName ?? null } : null,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        version: p.__v ?? 0,
    };
    if (extra.expiry) out.expiry = extra.expiry;
    if (vis.stock && extra.stock !== undefined) {
        const qty = extra.stock ?? 0;
        out.stock = { quantity: qty, status: stockStatus(qty, out.minimumStockQuantity), ...breakdown(qty, levels) };
        // What can actually be sold: expired batches are excluded (near-expiry stock still counts).
        const sellable = Math.max(qty - (extra.expiry?.expiredQuantity ?? 0), 0);
        out.stock.sellable = { quantity: sellable, expiredQuantity: qty - sellable, ...breakdown(sellable, levels) };
    }
    if (p.isArchived && p.deletedStock && vis.stock) {
        const q = p.deletedStock.quantity ?? 0;
        out.deletedStock = { quantity: q, ...breakdown(q, levels), ...(vis.valuation ? { value: costFromUnits(p.deletedStock.value ?? 0) } : {}) };
    }
    if (vis.cost && extra.averageCost !== undefined) out.averageCost = costFromUnits(extra.averageCost);
    if (vis.valuation && extra.value !== undefined) out.inventoryValue = costFromUnits(extra.value);
    return out;
}

export function toBatch(b, vis, now = new Date(), warningDays = 30) {
    const soon = new Date(now.getTime() + warningDays * 86_400_000);
    const expired = isExpired(b.expiresAt, now);
    const out = {
        id: id(b._id),
        batchNumber: b.batchNumber,
        product: b.product?.productName ? { id: id(b.product), productName: b.product.productName } : { id: id(b.product) },
        warehouse: id(b.warehouse),
        source: b.source,
        receivedQuantity: b.receivedQuantity,
        remainingQuantity: b.remainingQuantity,
        receivedLevel: b.receivedLevel ? { levelId: id(b.receivedLevel.levelId), levelName: b.receivedLevel.levelName, quantity: b.receivedLevel.quantity, conversionToBaseUnit: b.receivedLevel.conversionToBaseUnit } : null,
        expiresAt: b.expiresAt ?? null,
        expiryStatus: !b.expiresAt ? "none" : expired ? "expired" : b.expiresAt <= soon ? "expiring" : "ok",
        receivedBy: { id: id(b.receivedBy), name: b.receivedByName },
        receivedAt: b.receivedAt,
        supplierName: b.supplierName ?? "",
        referenceNumber: b.referenceNumber ?? "",
        notes: b.notes ?? "",
    };
    if (vis.cost) {
        out.unitCost = costFromUnits(b.unitCost);
        out.totalCost = costFromUnits(b.totalCost);
    }
    return out;
}

export function toMovement(m, vis) {
    const out = {
        id: id(m._id),
        product: { id: id(m.product), productName: m.productName },
        warehouse: id(m.warehouse),
        type: m.type,
        reasonCode: m.reasonCode ?? null,
        operationKind: m.operationKind,
        level: m.level ? { levelId: id(m.level.levelId), levelName: m.level.levelName, conversionToBaseUnit: m.level.conversionToBaseUnit } : null,
        quantity: m.quantity,
        quantityBase: m.quantityBase,
        direction: m.direction,
        previousQuantity: m.previousQuantity,
        newQuantity: m.newQuantity,
        allocations: (m.allocations ?? []).map((a) => ({ batch: id(a.batch), batchNumber: a.batchNumber, quantity: a.quantity, ...(vis.cost ? { unitCost: costFromUnits(a.unitCost) } : {}) })),
        reversalOf: id(m.reversalOf),
        reversedBy: m.reversedBy ? id(m.reversedBy) : null,
        referenceNumber: m.referenceNumber ?? "",
        notes: m.notes ?? "",
        actor: { id: id(m.actor), name: m.actorName },
        createdAt: m.createdAt,
    };
    if (vis.cost) {
        out.unitCost = costFromUnits(m.unitCost);
        out.valueChange = costFromUnits(m.valueChange);
        out.averageCostAfter = costFromUnits(m.averageCostAfter);
    }
    return out;
}

export const toActivity = (a) => ({
    id: id(a._id),
    actor: { id: id(a.actor), name: a.actorName },
    action: a.action,
    status: a.status,
    product: a.product ? { id: id(a.product), productName: a.productName } : null,
    targetUser: a.targetUser ? { id: id(a.targetUser), name: a.targetUserName } : null,
    levelName: a.levelName,
    quantity: a.quantity,
    previousValue: a.previousValue,
    newValue: a.newValue,
    movement: id(a.movement),
    notes: a.notes,
    createdAt: a.createdAt,
});
