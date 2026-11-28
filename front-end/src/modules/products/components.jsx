import { ArrowDown, ArrowUp, ImagePlus, Package, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Field, IconButton, Input, Select, Skeleton, MetricCard } from "../../components/ui/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { cn } from "../../lib/utils.js";
import { EXPIRY_STATUS, STOCK_STATUS, cost4, derivedCosts, newLevelRow, packedText } from "./shared.js";
import { tx } from "../../i18n/tx.js";

/* Badges & small pieces ──────────────────────────────────────────────────────────────── */

export const StockBadge = ({ status }) => (status ? <Badge tone={STOCK_STATUS[status].tone}>{STOCK_STATUS[status].label}</Badge> : null);

export function ExpiryBadge({ status, date }) {
    const fmt = useFormat();
    if (!status || status === "none") return null;
    const s = EXPIRY_STATUS[status];
    return <Badge tone={s.tone}>{status === "ok" ? fmt.date(date) : `${s.label}${date ? ` · ${fmt.date(date)}` : ""}`}</Badge>;
}

/** Expiry warning for a product row (from its expiry summary). */
export function ProductExpiryBadge({ expiry }) {
    if (!expiry) return null;
    if (expiry.expiredQuantity > 0) return <Badge tone="danger">{tx("Expired stock")}</Badge>;
    if (expiry.expiringQuantity > 0) return <Badge tone="warning">{tx("Expiring soon")}</Badge>;
    return null;
}

export function ProductThumb({ src, name, size = "md" }) {
    const dims = size === "lg" ? "size-24 rounded-2xl" : size === "sm" ? "size-8 rounded-lg" : "size-11 rounded-xl";
    return (
        <span className={cn("relative grid shrink-0 place-items-center overflow-hidden border border-line bg-surface-2", dims)}>
            {src ? <img src={src} alt="" className="absolute inset-0 size-full object-cover" loading="lazy" decoding="async" /> : <Package className="size-1/2 text-fg-subtle" aria-hidden />}
            <span className="sr-only">{name}</span>
        </span>
    );
}

/** A statistic card (the shared colourful MetricCard). */
export function StatCard(props) {
    return <MetricCard {...props} />;
}

/** Current stock in base units, packed into packages, and expressed in every level. */
export function StockBreakdown({ product }) {
    const fmt = useFormat();
    const s = product.stock;
    if (!s) return <p className="text-sm text-fg-muted">{tx("You don't have permission to view stock.")}</p>;
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="text-3xl font-semibold tracking-tight text-fg tabular">{packedText(s)}</p>
                <StockBadge status={s.status} />
            </div>
            {product.levels.length > 1 && (
                <p className="text-sm text-fg-muted">
                    {tx("Total")}: <span className="text-fg tabular">{fmt.number(s.quantity)} {product.baseUnit}</span>
                </p>
            )}
            <ul className="grid gap-2 sm:grid-cols-2">
                {s.equivalents.map((e) => (
                    <li key={e.levelId ?? e.levelName} className="rounded-xl border border-line px-3 py-2 text-sm">
                        <span className="font-medium text-fg tabular">{fmt.number(e.whole)}</span> <span className="text-fg-muted">{e.levelName}</span>
                        {e.remainderBase > 0 && (
                            <span className="text-fg-subtle">
                                {" "}
                                + {fmt.number(e.remainderBase)} {product.baseUnit}
                            </span>
                        )}
                    </li>
                ))}
            </ul>
            {product.minimumStockQuantity > 0 && (
                <p className="text-xs text-fg-subtle">
                    {tx("Low-stock alert below")} {fmt.number(product.minimumStockQuantity)} {product.baseUnit}
                </p>
            )}
        </div>
    );
}

/** The conversion chain as text: "1 Big Carton = 4 Carton = 96 Piece". */
export function PackagingChain({ levels }) {
    const base = levels[0];
    return (
        <ul className="space-y-1.5 text-sm">
            {[...levels].reverse().map((l) => (
                <li key={l.id ?? l.levelName} className="flex flex-wrap items-center gap-x-2">
                    <span className="font-medium text-fg">1 {l.levelName}</span>
                    {l.levelOrder > 0 && (
                        <span className="text-fg-muted">
                            = {l.conversionQuantity} {l.levelQuantityName}
                            {l.levelOrder > 1 && ` = ${l.conversionToBaseUnit} ${base.levelName}`}
                        </span>
                    )}
                    {l.levelOrder === 0 && <Badge>{tx("Base unit — stock is counted in")} {l.levelName}</Badge>}
                </li>
            ))}
        </ul>
    );
}

/* Packaging editor (create / edit) ───────────────────────────────────────────────────── */

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * Pick an image with an instant preview. The file is uploaded after the product is saved
 * (the server re-encodes and validates it). `src` is the current (saved or picked) image.
 */
export function ImagePicker({ src, onPick, onClear, disabled, label = "Image", size = "md", onError }) {
    const dims = size === "lg" ? "size-28 rounded-2xl" : "size-16 rounded-xl";
    return (
        <div className="flex items-center gap-3">
            <span className={cn("relative grid shrink-0 place-items-center overflow-hidden border border-dashed border-line-strong bg-surface-2", dims)}>
                {src ? <img src={src} alt="" className="absolute inset-0 size-full object-cover" /> : <ImagePlus className="size-1/3 text-fg-subtle" aria-hidden />}
            </span>
            {!disabled && (
                <div className="flex flex-col items-start gap-1">
                    <label className="cursor-pointer text-sm font-medium text-accent-ink hover:underline">
                        {src ? tx("Change {{v0}}", { v0: label.toLowerCase() }) : tx("Add {{v0}}", { v0: label.toLowerCase() })}
                        <input
                            type="file"
                            accept={IMAGE_TYPES.join(",")}
                            className="sr-only"
                            onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = "";
                                if (!f) return;
                                if (!IMAGE_TYPES.includes(f.type)) return onError?.("Use a PNG, JPG, WebP or GIF image.");
                                if (f.size > MAX_IMAGE_BYTES) return onError?.("Images can be at most 5 MB.");
                                onPick(f, URL.createObjectURL(f));
                            }}
                        />
                    </label>
                    {src && onClear && (
                        <button type="button" onClick={onClear} className="text-xs text-fg-muted hover:text-danger">
                            {tx("Remove")}
                        </button>
                    )}
                    <span className="text-xs text-fg-subtle">{tx("PNG, JPG or WebP · max 5 MB")}</span>
                </div>
            )}
        </div>
    );
}

/**
 * Packaging levels, shown LARGEST first (Carton → Box → Piece), the way people think about them.
 * Internally `rows` stay smallest-first (index 0 = the base unit stock is counted in); every level
 * above the base says how many of the next smaller level it contains. The server recalculates and
 * validates the whole chain.
 * `can` = { packaging, barcodes, wholesale, cost, images } decides which inputs are editable.
 */
export function PackagingEditor({ rows, onChange, errors = {}, can, baseLocked = false, costLocked = false, onImageError }) {
    const update = (i, patch) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    // Moving "up" on screen = towards larger packaging = higher index.
    const swap = (i, j) => {
        const next = [...rows];
        [next[i], next[j]] = [next[j], next[i]];
        onChange(next);
    };
    const { costs, topCost, toBase } = derivedCosts(rows);
    const topName = rows[rows.length - 1]?.levelName || tx("biggest packaging");
    const base = rows[0]?.levelName || "smallest unit";
    const order = rows.map((_, i) => i).reverse(); // largest first on screen

    return (
        <div className="space-y-3">
            {can.packaging && rows.length < 8 && (
                <Button variant="secondary" size="sm" leftIcon={Plus} onClick={() => onChange([...rows, newLevelRow(rows[0]?.costPrice === undefined ? { costPrice: undefined } : {})])}>
                    {tx("Add bigger packaging")}
                </Button>
            )}
            {order.map((i, pos) => {
                const r = rows[i];
                const err = (f) => errors[`levels.${i}.${f}`];
                const smaller = rows[i - 1]?.levelName || "smaller units";
                const isBase = i === 0;
                return (
                    <div key={r.key} className={cn("rounded-2xl border p-4", isBase ? "border-accent/40 bg-accent-soft/30" : "border-line bg-surface")}>
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-fg">
                                {isBase ? tx("Smallest unit") : pos === 0 ? tx("Biggest packaging") : tx("Packaging")}
                                {isBase ? (
                                    <span className="ml-2 font-normal text-fg-muted">{tx("stock is counted in this")}</span>
                                ) : (
                                    r.levelName &&
                                    toBase[i] > 0 && (
                                        <span className="ml-2 font-normal text-fg-muted">
                                            1 {r.levelName} = {toBase[i]} {base}
                                        </span>
                                    )
                                )}
                            </p>
                            {can.packaging && (
                                <div className="flex gap-1">
                                    <IconButton icon={ArrowUp} label={tx("Move to a bigger position")} size="sm" variant="ghost" disabled={i === rows.length - 1 || (baseLocked && i === 0)} onClick={() => swap(i, i + 1)} />
                                    <IconButton icon={ArrowDown} label={tx("Move to a smaller position")} size="sm" variant="ghost" disabled={i === 0 || (baseLocked && i === 1)} onClick={() => swap(i, i - 1)} />
                                    <IconButton icon={Trash2} label={tx("Remove level")} size="sm" variant="ghost" disabled={rows.length === 1 || (baseLocked && i === 0)} onClick={() => onChange(rows.filter((_, j) => j !== i))} />
                                </div>
                            )}
                        </div>
                        <div className={cn("grid gap-3 sm:grid-cols-2", ["lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)]", "lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)]", "lg:grid-cols-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]"][(r.costPrice !== undefined ? 1 : 0) + (can.stockAt ? 1 : 0)])}>
                            <Field label={tx("Name")} error={err("levelName")}>
                                <Input value={r.levelName} onChange={(e) => update(i, { levelName: e.target.value })} placeholder={isBase ? tx("e.g. Piece") : tx("e.g. Box or Carton")} disabled={!can.packaging} maxLength={40} />
                            </Field>
                            {isBase ? (
                                <Field label={tx("Contains")} hint={tx("The smallest unit")}>
                                    <Input value="1" disabled readOnly />
                                </Field>
                            ) : (
                                <Field label={tx("Contains ({{v0}})", { v0: smaller })} error={err("conversionQuantity")}>
                                    <Input type="number" inputMode="numeric" min={2} step={1} value={r.conversionQuantity} onChange={(e) => update(i, { conversionQuantity: e.target.value })} placeholder="e.g. 12" disabled={!can.packaging} />
                                </Field>
                            )}
                            <Field label={tx("Price")} error={err("wholesalePrice")}>
                                <Input type="number" inputMode="decimal" min={0} step="0.01" value={r.wholesalePrice} onChange={(e) => update(i, { wholesalePrice: e.target.value })} disabled={!can.wholesale} />
                            </Field>
                            {r.costPrice !== undefined &&
                                (i === rows.length - 1 && costLocked ? (
                                    // SYSTEM-CONTROLLED: the moving weighted average of what was paid.
                                    <Field label={tx("Average cost")} hint={tx("Weighted average of purchases · set by the system")}>
                                        <Input value={costs[i] > 0 ? costs[i].toFixed(2) : "—"} disabled readOnly aria-readonly="true" className="tabular" />
                                    </Field>
                                ) : i === rows.length - 1 ? (
                                    // The ONE cost the user enters: the biggest packaging.
                                    <Field label={tx("Starting cost")} error={err("costPrice")} hint={costs[i] > 0 && Number(r.wholesalePrice) > 0 ? tx("Profit {{v0}} each", { v0: (Number(r.wholesalePrice) - costs[i]).toFixed(2) }) : rows.length > 1 ? tx("Smaller units are calculated from this") : undefined}>
                                        <Input type="number" inputMode="decimal" min={0} step="0.0001" value={r.costPrice} placeholder={topCost > 0 ? cost4(topCost) : "0"} onChange={(e) => update(i, { costPrice: e.target.value })} disabled={!can.cost} />
                                    </Field>
                                ) : (
                                    // Calculated by the system — never typed.
                                    <Field label={tx("Cost price")} hint={costs[i] > 0 ? tx("= {{v0}} · from the {{v1}}", { v0: Number(costs[i].toFixed(6)), v1: topName }) : tx("Calculated from the {{v0}}", { v0: topName })}>
                                        <Input value={costs[i] > 0 ? costs[i].toFixed(2) : "—"} disabled readOnly aria-readonly="true" className="tabular" />
                                    </Field>
                                ))}
                            {can.stockAt && (
                                <Field label={tx("Current stock")} optional error={err("stockQty")} hint={Number(r.stockQty) > 0 && r.levelName ? `${r.stockQty} × ${r.levelName}` : undefined}>
                                    <Input type="number" inputMode="numeric" min={0} step={1} value={r.stockQty ?? ""} onChange={(e) => update(i, { stockQty: e.target.value })} disabled={!can.stockAt(i)} placeholder="0" />
                                </Field>
                            )}
                        </div>
                        <div className="mt-3 border-t border-line pt-3">
                            <ImagePicker
                                label={tx("{{v0}} image", { v0: r.levelName || "level" })}
                                src={r.imagePreview || r.imageUrl}
                                disabled={!can.images}
                                onError={onImageError}
                                onPick={(file, preview) => update(i, { imageFile: file, imagePreview: preview })}
                                onClear={r.imageFile ? () => update(i, { imageFile: null, imagePreview: null }) : undefined}
                            />
                        </div>
                    </div>
                );
            })}
            {errors.levels && <p className="text-sm font-medium text-danger">{errors.levels}</p>}
            {can.packaging && rows.length < 8 && !baseLocked && (
                <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={Plus}
                    onClick={() =>
                        // The current smallest unit now needs to say how many of the new one it contains.
                        onChange([newLevelRow(rows[0]?.costPrice === undefined ? { costPrice: undefined } : {}), ...rows.map((r, j) => (j === 0 ? { ...r, conversionQuantity: "" } : r))])
                    }
                >
                    {tx("Add smaller unit")}
                </Button>
            )}
        </div>
    );
}

/* Quantity picker ────────────────────────────────────────────────────────────────────── */

/**
 * Packaging level + whole-number quantity, with a live preview in base units.
 * `levels` can be restricted (e.g. only levels the employee may use for this operation).
 */
export function QuantityPicker({ product, levels = product.levels, levelId, quantity, onLevel, onQuantity, errors = {} }) {
    const fmt = useFormat();
    const level = product.levels.find((l) => l.id === levelId);
    const q = Number(quantity);
    const valid = level && Number.isInteger(q) && q > 0;
    return (
        <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tx("Packaging")} error={errors.levelId}>
                <Select value={levelId ?? ""} onChange={(e) => onLevel(e.target.value)} options={[{ value: "", label: tx("Choose…") }, ...[...levels].reverse().map((l) => ({ value: l.id, label: l.levelOrder === 0 ? tx("{{v0}} (base unit)", { v0: l.levelName }) : `${l.levelName} (${l.conversionToBaseUnit} ${product.baseUnit})` }))]} />
            </Field>
            <Field label={tx("Quantity")} error={errors.quantity} hint={valid ? `= ${fmt.number(q * level.conversionToBaseUnit)} ${product.baseUnit}` : tx("Whole packages; loose items in the base unit")}>
                <Input type="number" inputMode="numeric" min={1} step={1} value={quantity} onChange={(e) => onQuantity(e.target.value)} />
            </Field>
        </div>
    );
}

export function PageSkeleton() {
    return (
        <div className="space-y-4" aria-busy="true">
            <Skeleton className="h-9 w-64" />
            <Skeleton className="h-40" />
            <Skeleton className="h-64" />
        </div>
    );
}
