/**
 * Products overview page: stock health, alerts and expiring stock at a glance.
 */
import { AlertTriangle, Trash2, Boxes, CalendarClock, CalendarX2, Coins, PackageCheck, PackageX, Plus } from "lucide-react";
import { useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Button, Card, ErrorState, ProgressRing, Stagger, Reveal, TechBackdrop } from "../../components/ui/index.js";
import { StatCard } from "./components.jsx";
import { useMoney } from "./shared.js";
import { tx } from "../../i18n/tx.js";

export default function ProductsDashboard() {
    useDocumentTitle(tx("Products"));
    const { can } = useAuth();
    const money = useMoney();
    const { data, error, reload } = useApiQuery("/products/summary", { staleMs: 10_000 });

    return (
        <div>
            <PageHeader
                eyebrow={tx("Products & inventory")}
                title={tx("Overview")}
                description={tx("Stock levels, alerts and expiry at a glance.")}
                actions={
                    <>
                        <Button variant="secondary" to="/products/list">
                            {tx("All products")}
                        </Button>
                        {can("products:create") && (
                            <Button leftIcon={Plus} to="/products/new">
                                {tx("New product")}
                            </Button>
                        )}
                    </>
                }
            />
            {error && !data ? (
                <Card>
                    <ErrorState error={error} onRetry={reload} />
                </Card>
            ) : (
                <Stagger className="space-y-6">
                    {data && can("inventory:view-stock") && (
                        <Reveal>
                            <StockHealthHero data={data} />
                        </Reveal>
                    )}
                    <Reveal className="fit-stats gap-3">
                        <StatCard icon={Boxes} label={tx("Total products")} value={data?.totalProducts} to="/products/list" />
                        <StatCard icon={PackageCheck} tone="success" label={tx("Active products")} value={data?.activeProducts} to="/products/list" />
                        {["products:delete", "products:restore", "products:purge"].some(can) && <StatCard icon={Trash2} label={tx("Recycle Bin")} value={data?.archivedProducts} to="/products/recycle-bin" />}
                        {can("inventory:view-valuation") && <StatCard icon={Coins} tone="accent" label={tx("Inventory value")} value={data && money(data.inventoryValue)} hint={tx("Weighted average cost")} />}
                    </Reveal>
                    <Reveal className="fit-stats gap-3">
                        {can("inventory:view-stock") && <StatCard icon={AlertTriangle} tone="warning" label={tx("Low stock")} value={data?.lowStockProducts} to="/inventory/low-stock" />}
                        {can("inventory:view-stock") && <StatCard icon={PackageX} tone="danger" label={tx("Out of stock")} value={data?.outOfStockProducts} to="/inventory/low-stock?status=out" />}
                        <StatCard icon={CalendarClock} tone="warning" label={tx("Approaching expiry")} value={data?.productsApproachingExpiry} hint={data && tx("{{v0}} batches within {{v1}} days", { v0: data.expiringBatches, v1: data.expiryWarningDays })} to={can("inventory:view-batches") ? "/inventory/expiring" : undefined} />
                        <StatCard icon={CalendarX2} tone="danger" label={tx("Expired batches")} value={data?.expiredBatches} hint={data && tx("{{v0}} products affected", { v0: data.productsWithExpiredStock })} to={can("inventory:view-batches") ? "/inventory/expiring?status=expired" : undefined} />
                    </Reveal>
                </Stagger>
            )}
        </div>
    );
}


/** Stock health at a glance: share of products well stocked, with a low / out split bar and motion graphics. */
function StockHealthHero({ data }) {
    const active = data.activeProducts ?? 0;
    const low = data.lowStockProducts ?? 0;
    const out = data.outOfStockProducts ?? 0;
    const healthy = Math.max(0, active - low - out);
    const rate = active > 0 ? Math.round((healthy / active) * 100) : 0;
    const tone = rate >= 80 ? "brand" : rate >= 50 ? "warning" : "danger";
    const pct = (n) => (active > 0 ? `${(n / active) * 100}%` : "0%");
    return (
        <Card className={`tone-${tone} relative overflow-hidden`}>
            <span className="absolute inset-x-0 top-0 z-10 h-1 bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue),var(--brand-violet))]" aria-hidden />
            <TechBackdrop variant="shop" />
            <div className="relative flex flex-wrap items-center gap-6 p-5 sm:p-6">
                <ProgressRing value={rate} size={132}>
                    <div>
                        <p className="text-2xl font-bold text-fg tabular">{rate}%</p>
                        <p className="text-[11px] font-semibold tracking-wide text-fg-muted uppercase">{tx("Well stocked")}</p>
                    </div>
                </ProgressRing>
                <div className="min-w-0 flex-1 basis-64">
                    <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                        <span className="relative flex size-2" aria-hidden>
                            <span className="absolute inline-flex size-full animate-ping-soft rounded-full bg-[var(--tone)]" />
                            <span className="relative inline-flex size-2 rounded-full bg-[var(--tone-2)]" />
                        </span>
                        {tx("Stock health")}
                    </p>
                    <p className="mt-1 text-3xl font-bold tracking-tight text-fg tabular sm:text-4xl">
                        {healthy} <span className="text-lg font-semibold text-fg-muted">/ {active}</span>
                    </p>
                    <p className="text-sm text-fg-muted">{tx("Products with enough stock")}</p>
                    <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-surface-2">
                        <div className="tech-bar h-full bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue))]" style={{ width: pct(healthy) }} />
                        <div className="tech-bar h-full bg-warning" style={{ width: pct(low) }} />
                        <div className="tech-bar h-full bg-danger" style={{ width: pct(out) }} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold tabular">
                        <span className="text-accent-ink">{tx("In stock")} {healthy}</span>
                        <span className="text-warning">{tx("Low stock")} {low}</span>
                        <span className="text-danger">{tx("Out of stock")} {out}</span>
                    </div>
                </div>
            </div>
        </Card>
    );
}
