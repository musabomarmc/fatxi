import { ArrowRight, Boxes, Coins, Layers3, Package, Tag, TrendingUp } from "lucide-react";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { Badge, Card, CardHeader, MetricCard } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { ProductExpiryBadge, ProductThumb, StockBadge } from "./components.jsx";
import { packedText, useMoney } from "./shared.js";
import { tx } from "../../i18n/tx.js";

/**
 * Building blocks of the product profile page: the stat strip, the stock panel, prices with profit,
 * and the packaging ladder. Display only — every figure comes from the product the server sent.
 */

const STATUS_TONE = { ok: "success", low: "warning", out: "danger" };
const TILE_TONES = ["tone-accent", "tone-info", "tone-purple", "tone-warning", "tone-success"];

/** Cost of one of this level: the moving average once there is stock, else the starting cost. */
export function levelCost(product, level) {
    if (product.averageCost > 0) return product.averageCost * level.conversionToBaseUnit;
    return level.costPrice > 0 ? level.costPrice : null;
}

/** Profit and margin of one level, or null when its cost isn't visible/known. */
export function levelProfit(product, level) {
    const cost = levelCost(product, level);
    if (cost === null || !(level.wholesalePrice > 0)) return null;
    const profit = level.wholesalePrice - cost;
    return { cost, profit, margin: (profit / level.wholesalePrice) * 100 };
}

export function MarginBadge({ margin }) {
    return <Badge tone={margin >= 15 ? "success" : margin >= 0 ? "warning" : "danger"}>{`${margin >= 0 ? "+" : ""}${margin.toFixed(1)}%`}</Badge>;
}

/* ─── Stat strip ─────────────────────────────────────────────────────────────── */

export function ProfileStats({ product: p }) {
    const money = useMoney();
    const top = p.levels[p.levels.length - 1];
    const profit = top ? levelProfit(p, top) : null;
    const chain = p.levels.length > 1 ? `1 ${top.levelName} = ${top.conversionToBaseUnit} ${p.baseUnit}` : p.baseUnit;
    return (
        <div className="fit-stats mb-6 gap-3">
            {p.stock && <MetricCard icon={Boxes} tone={STATUS_TONE[p.stock.status] ?? "neutral"} label={tx("In stock")} value={p.stock.quantity > 0 ? packedText(p.stock) : tx("Empty")} hint={p.levels.length > 1 && p.stock.quantity > 0 ? `${p.stock.quantity.toLocaleString()} ${p.baseUnit}` : undefined} attention={p.stock.status !== "ok"} />}
            {top && <MetricCard icon={Tag} tone="accent" label={tx("Selling price")} value={money(top.wholesalePrice)} hint={`/ ${top.levelName}`} />}
            {profit && <MetricCard icon={TrendingUp} tone={profit.profit >= 0 ? "info" : "danger"} label={tx("Profit per {{v0}}", { v0: top.levelName })} value={money(profit.profit)} hint={tx("{{v0}} margin", { v0: `${profit.margin.toFixed(1)}%` })} />}
            <MetricCard icon={Layers3} tone="purple" label={tx("Packaging")} value={tx("{{v0}} levels", { v0: p.levels.length })} hint={chain} />
        </div>
    );
}

/* ─── Current stock ──────────────────────────────────────────────────────────── */

export function StockPanel({ product: p }) {
    const fmt = useFormat();
    const s = p.stock;
    if (!s) {
        return (
            <Card>
                <CardHeader icon={Boxes} title={tx("Current stock")} />
                <p className="p-5 text-sm text-fg-muted">{tx("You don't have permission to view stock.")}</p>
            </Card>
        );
    }
    const min = p.minimumStockQuantity ?? 0;
    // The bar runs to 3× the minimum (or the stock itself, whichever is larger); the marker is the minimum.
    const scale = Math.max(min * 3, s.quantity, 1);
    const fill = Math.min(100, (s.quantity / scale) * 100);
    const markerAt = Math.min(100, (min / scale) * 100);
    const barTone = { ok: "tone-success", low: "tone-warning", out: "tone-danger" }[s.status] ?? "tone-neutral";
    const units = [...s.equivalents].reverse();
    return (
        <Card>
            <CardHeader
                icon={Boxes}
                title={tx("Current stock")}
                action={
                    <div className="flex flex-wrap justify-end gap-1.5">
                        <StockBadge status={s.status} />
                        <ProductExpiryBadge expiry={p.expiry} />
                    </div>
                }
            />
            <div className="space-y-6 p-5">
                <div>
                    <p className="text-3xl font-bold tracking-tight [overflow-wrap:anywhere] text-fg tabular sm:text-4xl">{s.quantity > 0 ? packedText(s) : tx("Empty")}</p>
                    {p.levels.length > 1 && (
                        <p className="mt-1 text-sm text-fg-muted">
                            {tx("Total")}: <span className="font-semibold text-fg tabular">{fmt.number(s.quantity)} {p.baseUnit}</span>
                        </p>
                    )}
                </div>

                {min > 0 && (
                    <div className={barTone}>
                        <div className="relative h-2.5 overflow-hidden rounded-full bg-surface-2">
                            <div className="h-full rounded-full bg-[linear-gradient(90deg,var(--tone),var(--tone-2))] transition-[width] duration-700" style={{ width: `${fill}%` }} />
                        </div>
                        <div className="relative mt-1.5 h-4 text-xs text-fg-muted">
                            <span className={cn("absolute whitespace-nowrap", markerAt < 15 ? "" : markerAt > 85 ? "-translate-x-full rtl:translate-x-full" : "-translate-x-1/2 rtl:translate-x-1/2")} style={{ insetInlineStart: `${markerAt}%` }}>
                                ▲ {tx("Minimum")} {fmt.number(min)} {p.baseUnit}
                            </span>
                        </div>
                    </div>
                )}

                <div>
                    <p className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">{tx("Same stock counted in each unit")}</p>
                    <ul className="fit-tiles gap-3">
                        {units.map((e, i) => (
                            <li key={e.levelId ?? e.levelName} className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
                                <span className={cn("tone-tile grid size-10 shrink-0 place-items-center rounded-xl", TILE_TONES[i % TILE_TONES.length])}>
                                    <Package className="size-[18px]" aria-hidden />
                                </span>
                                <div className="min-w-0">
                                    <p className="text-lg leading-tight font-bold text-fg tabular">{fmt.number(e.whole)}</p>
                                    <p className="truncate text-sm text-fg-muted">
                                        {e.levelName}
                                        {e.remainderBase > 0 && <span className="text-fg-subtle"> + {fmt.number(e.remainderBase)} {p.baseUnit}</span>}
                                    </p>
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
        </Card>
    );
}

/* ─── Prices per unit, with profit ───────────────────────────────────────────── */

export function PricesCard({ product: p }) {
    const money = useMoney();
    const showCost = "averageCost" in p || p.levels.some((l) => "costPrice" in l);
    return (
        <Card>
            <CardHeader icon={Coins} title={tx("Prices per unit")} description={showCost ? tx("Selling price, cost and profit for each packaging.") : tx("Selling price for each packaging.")} />
            <ul className="divide-y divide-line">
                {[...p.levels].reverse().map((l) => {
                    const pr = showCost ? levelProfit(p, l) : null;
                    return (
                        <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
                            <div className="flex min-w-0 flex-1 basis-40 items-center gap-3">
                                <ProductThumb src={l.imageUrl} name={l.levelName} size="sm" />
                                <div className="min-w-0">
                                    <p className="truncate font-semibold text-fg">{l.levelName}</p>
                                    <p className="text-xs text-fg-muted">{l.levelOrder === 0 ? tx("Base unit") : `= ${l.conversionToBaseUnit} ${p.baseUnit}`}</p>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                                <div className="text-end">
                                    <p className="text-xs text-fg-muted">{tx("Price")}</p>
                                    <p className="font-bold text-fg tabular">{money(l.wholesalePrice)}</p>
                                </div>
                                {showCost && (
                                    <div className="text-end">
                                        <p className="text-xs text-fg-muted">{tx("Cost")}</p>
                                        <p className="font-medium text-fg-muted tabular">{pr ? money(pr.cost, { cost: l.levelOrder === 0 }) : "—"}</p>
                                    </div>
                                )}
                                {showCost && (
                                    <div className="min-w-20 text-end">
                                        <p className="text-xs text-fg-muted">{tx("Profit")}</p>
                                        {pr ? (
                                            <p className={cn("flex items-center justify-end gap-1.5 font-semibold tabular", pr.profit >= 0 ? "text-success" : "text-danger")}>
                                                {money(pr.profit, { cost: l.levelOrder === 0 })}
                                            </p>
                                        ) : (
                                            <p className="text-fg-subtle">—</p>
                                        )}
                                    </div>
                                )}
                                {pr && <MarginBadge margin={pr.margin} />}
                            </div>
                        </li>
                    );
                })}
            </ul>
        </Card>
    );
}

/* ─── Packaging ladder: biggest → base, with the factor between each step ────── */

export function PackagingLadder({ product: p }) {
    const levels = [...p.levels].reverse();
    return (
        <ol className="flex flex-wrap items-stretch gap-2">
            {levels.map((l, i) => (
                <li key={l.id} className="flex items-center gap-2">
                    <div className={cn("flex min-w-36 items-center gap-3 rounded-2xl border p-3", l.levelOrder === 0 ? "border-accent/40 bg-accent-soft/50" : "border-line bg-surface")}>
                        <span className={cn("tone-tile grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl", TILE_TONES[i % TILE_TONES.length])}>
                            {l.imageUrl ? <img src={l.imageUrl} alt="" className="size-full object-cover" /> : <Package className="size-[18px]" aria-hidden />}
                        </span>
                        <div className="min-w-0">
                            <p className="font-semibold text-fg">{l.levelName}</p>
                            <p className="text-xs text-fg-muted">{l.levelOrder === 0 ? tx("Base unit") : `= ${l.conversionToBaseUnit} ${p.baseUnit}`}</p>
                        </div>
                    </div>
                    {i < levels.length - 1 && (
                        <span className="flex flex-col items-center px-1 text-fg-subtle" aria-label={tx("contains {{v0}}", { v0: l.conversionQuantity })}>
                            <span className="text-xs font-bold text-fg-muted tabular">× {l.conversionQuantity}</span>
                            <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
                        </span>
                    )}
                </li>
            ))}
        </ol>
    );
}
