import { useApiQuery } from "../../hooks/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { translated, tx } from "../../i18n/tx.js";

/** Display helpers for the Products module. All inventory maths happens on the server. */

export const STOCK_STATUS = translated({
    ok: { tone: "success", label: "In stock" },
    low: { tone: "warning", label: "Low stock" },
    out: { tone: "danger", label: "Out of stock" },
});

export const EXPIRY_STATUS = translated({
    expired: { tone: "danger", label: "Expired" },
    expiring: { tone: "warning", label: "Expiring soon" },
    ok: { tone: "success", label: "OK" },
    none: { tone: "neutral", label: "No expiry" },
});

export const MOVEMENT_LABELS = translated({
    STOCK_RECEIPT: "Stock received",
    STOCK_REMOVAL: "Stock removed",
    STOCK_ADJUSTMENT_IN: "Adjustment in",
    STOCK_ADJUSTMENT_OUT: "Adjustment out",
    STOCK_RETURN: "Return",
    PACKAGE_OPEN: "Package opened",
    REVERSAL: "Reversal",
    STOCK_TRANSFER: "Transfer",
    SALE: "Sold",
    SALE_RETURN: "Returned by customer",
    PURCHASE: "Purchased",
});

export const REASONS = translated([
    { value: "DAMAGED", label: "Damaged" },
    { value: "EXPIRED", label: "Expired" },
    { value: "LOST", label: "Lost / missing" },
    { value: "COUNT_CORRECTION", label: "Stock count correction" },
    { value: "INTERNAL_USE", label: "Internal use" },
    { value: "OTHER", label: "Other" },
]);
export const reasonLabel = (code) => REASONS.find((r) => r.value === code)?.label ?? code;

export const ACTION_LABELS = translated({
    "product.create": "Created product",
    "product.update": "Edited product details",
    "product.archive": "Archived product",
    "product.delete": "Moved to the Recycle Bin",
    "product.purge": "Deleted permanently",
    "product.restore": "Restored product",
    "product.price.change": "Changed prices",
    "product.cost.change": "Changed cost prices",
    "product.barcode.change": "Changed barcodes",
    "product.packaging.change": "Changed packaging",
    "product.minstock.change": "Changed minimum stock",
    "product.image.update": "Updated image",
    "product.image.remove": "Removed image",
    "stock.receive": "Received stock",
    "stock.return": "Recorded a return",
    "stock.remove": "Removed stock",
    "stock.adjust.in": "Adjusted stock in",
    "stock.adjust.out": "Adjusted stock out",
    "stock.open": "Opened packages",
    "stock.reverse": "Reversed a movement",
    "stock.sale": "Sold stock",
    "stock.purchase": "Received from a purchase",
    "stock.reversal": "Reversed a movement",
    "staff.permissions.update": "Changed employee permissions",
    "staff.employee.create": "Created employee account",
    "category.create": "Created category",
    "category.update": "Updated category",
    "category.delete": "Moved category to the Recycle Bin",
    "category.restore": "Restored category",
    "category.purge": "Deleted category permanently",
    "product.category.change": "Moved to another category",
    "products.settings.update": "Changed product settings",
});
export const actionLabel = (a) => ACTION_LABELS[a] ?? a;

/** Currency and precision configured on the server. */
export function useProductsMeta() {
    const { data } = useApiQuery("/products/meta", { staleMs: 5 * 60_000 });
    return data ?? { currency: "USD", priceDecimals: 2, expiryWarningDays: 30 };
}

/** Money formatter bound to the store currency and the user's locale. */
export function useMoney() {
    const fmt = useFormat();
    const meta = useProductsMeta();
    return (value, { cost = false } = {}) =>
        value === undefined || value === null
            ? "—"
            : fmt.number(value, { style: "currency", currency: meta.currency, minimumFractionDigits: meta.priceDecimals, maximumFractionDigits: cost ? 4 : meta.priceDecimals });
}

/**
 * Stock as the store counts it: largest packages first, e.g. 276 Piece → "5 Carton · 3 Box".
 * Stock is stored in the base unit, so it is always normalized — 34 Piece can only ever read "2 Box · 10 Piece".
 */
export function packedText(stock) {
    if (!stock) return "";
    const parts = stock.packed.filter((p) => p.count > 0).map((p) => `${p.count} ${p.levelName}`);
    return parts.length ? parts.join(" · ") : tx("Empty");
}

export const baseOf = (product) => product?.levels?.[0];

/** Unique key per submitted operation, so a retried request never posts twice. */
export const newIdempotencyKey = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);

/** YYYY-MM-DD n days from today (for date inputs). */
export const isoDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

/** Whole vs partial for a level of a product (mirrors the server rule, for showing the right actions). */
export const operationKind = (product, levelId) => {
    const level = product.levels.find((l) => l.id === levelId);
    return level && level.levelOrder === 0 && product.levels.length > 1 ? "partial" : "whole";
};

/* Packaging editor rows (create / edit forms) ─────────────────────────────────────────── */

let keySeq = 0;
export const newLevelRow = (patch = {}) => ({ key: `new-${++keySeq}`, id: undefined, levelName: "", conversionQuantity: "", barcode: "", wholesalePrice: "0", costPrice: "", ...patch });

export const levelRowsFrom = (levels) =>
    levels.map((l) => ({ key: l.id, id: l.id, levelName: l.levelName, conversionQuantity: String(l.conversionQuantity), barcode: l.barcode ?? "", wholesalePrice: String(l.wholesalePrice), costPrice: l.costPrice === undefined ? undefined : String(l.costPrice), imageUrl: l.imageUrl ?? null }));

/**
 * Cost prices are SYSTEM-CONTROLLED: only the biggest packaging's cost is entered; every smaller level is
 * calculated from it (mirrors the server, lib/packaging.js). If the biggest has no cost yet, it is scaled
 * up from the biggest smaller level that has one. Rows are smallest-first; returns exact (unrounded) costs.
 */
export function derivedCosts(rows) {
    const toBase = rows.reduce((acc, r, i) => [...acc, i === 0 ? 1 : acc[i - 1] * (Number(r.conversionQuantity) || 0)], []);
    const top = rows.length - 1;
    let topCost = Number(rows[top]?.costPrice) > 0 ? Number(rows[top].costPrice) : 0;
    if (!topCost) {
        for (let i = top - 1; i >= 0; i--) {
            const v = Number(rows[i].costPrice);
            if (v > 0 && toBase[i] > 0 && toBase[top] > 0) {
                topCost = (v * toBase[top]) / toBase[i];
                break;
            }
        }
    }
    const costs = rows.map((_, i) => (topCost > 0 && toBase[top] > 0 && toBase[i] > 0 ? (topCost * toBase[i]) / toBase[top] : 0));
    return { topCost, costs, toBase };
}

/** A cost rounded to 4 decimals (what the server accepts for an entered/stock cost). */
export const cost4 = (v) => (v > 0 ? String(Number(Number(v).toFixed(4))) : "0");

/** Rows → API payload. */
export const levelsPayload = (rows) => {
    const { topCost } = derivedCosts(rows);
    const last = rows.length - 1;
    return rows.map((r, i) => ({
        ...(r.id ? { id: r.id } : {}),
        levelName: r.levelName.trim(),
        ...(i > 0 ? { conversionQuantity: Number(r.conversionQuantity) } : {}),
        barcode: r.barcode.trim() || null,
        wholesalePrice: r.wholesalePrice === "" ? 0 : r.wholesalePrice,
        // Only the biggest level's cost is sent (smaller ones are calculated), and only when the
        // person can see costs; otherwise the saved cost is kept.
        ...(i === last && r.costPrice !== undefined ? { costPrice: cost4(topCost) } : {}),
    }));
};
