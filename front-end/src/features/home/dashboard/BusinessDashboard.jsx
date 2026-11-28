import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { translateServer } from "../../../i18n/server.js";
import { AnimatePresence, motion } from "motion/react";
import {
    Activity,
    Landmark,
    Send,
    AlertTriangle,
    ArrowDownRight,
    ArrowRight,
    ArrowUpRight,
    BadgeDollarSign,
    Banknote,
    Bell,
    BellOff,
    Boxes,
    CalendarClock,
    CalendarRange,
    Check,
    CheckCheck,
    CircleDollarSign,
    Clock,
    Coins,
    Download,
    Eye,
    FileSpreadsheet,
    FileText,
    Flame,
    GitCompareArrows,
    HandCoins,
    Info,
    Lightbulb,
    Maximize2,
    Minus,
    PackageCheck,
    PackagePlus,
    PackageX,
    PieChart,
    Printer,
    Receipt,
    RefreshCw,
    Scale,
    ShieldCheck,
    ShoppingBag,
    ShoppingCart,
    SlidersHorizontal,
    Snail,
    Sparkles,
    TrendingDown,
    TrendingUp,
    Truck,
    UserPlus,
    Users,
    Wallet,
    Warehouse,
} from "lucide-react";
import { qs } from "../../../lib/api.js";
import { useApiQuery } from "../../../hooks/index.js";
import { useFormat } from "../../../providers/PreferencesProvider.jsx";
import { useNotifications } from "../../../providers/NotificationsProvider.jsx";
import { Badge, BarList, Button, Card, Checkbox, CountUp, Dialog, EmptyState, ErrorState, IconButton, Input, Menu, MenuItem, MenuLabel, Popover, ProgressRing, Segmented, Skeleton, Switch, TechBackdrop, TrendChart } from "../../../components/ui/index.js";
import { cn } from "../../../lib/utils.js";
import { downloadCsv } from "../../../modules/sales/shared.js";
import { useMoney } from "../../../modules/products/shared.js";
import { BarChart, Donut, SegmentBar, Sparkline, VIZ } from "./Viz.jsx";

/**
 * The business-intelligence dashboard (staff). One request per date range: GET /reports/dashboard.
 * The server computes every figure from the records and only returns the sections the viewer may see.
 */

const useT = () => {
    const { t } = useTranslation();
    return (key, opts) => t(`dash.${key}`, opts);
};

const DASH_PERMS = ["sales:view", "reports:finance", "reports:profit", "customers:debts", "suppliers:debts", "inventory:view-stock"];
export const canSeeDashboard = (can) => DASH_PERMS.some((p) => can(p));

/* ─── Date ranges ────────────────────────────────────────────────────────────────────────────── */

const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Range + the comparable stretch before it (week starts on Saturday, like the store's week). */
export function rangeFor(preset, custom) {
    const d = new Date();
    const today = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (preset === "today") return { from: iso(today), to: iso(today), compareFrom: iso(addDays(today, -1)), compareTo: iso(addDays(today, -1)) };
    if (preset === "week") {
        const s = addDays(today, -((today.getDay() + 1) % 7));
        return { from: iso(s), to: iso(today), compareFrom: iso(addDays(s, -7)), compareTo: iso(addDays(today, -7)) };
    }
    if (preset === "month") {
        const s = new Date(today.getFullYear(), today.getMonth(), 1);
        const prevLast = new Date(today.getFullYear(), today.getMonth(), 0).getDate();
        return { from: iso(s), to: iso(today), compareFrom: iso(new Date(today.getFullYear(), today.getMonth() - 1, 1)), compareTo: iso(new Date(today.getFullYear(), today.getMonth() - 1, Math.min(today.getDate(), prevLast))) };
    }
    if (preset === "year") {
        const lastYearDays = new Date(today.getFullYear() - 1, today.getMonth() + 1, 0).getDate();
        return { from: iso(new Date(today.getFullYear(), 0, 1)), to: iso(today), compareFrom: iso(new Date(today.getFullYear() - 1, 0, 1)), compareTo: iso(new Date(today.getFullYear() - 1, today.getMonth(), Math.min(today.getDate(), lastYearDays))) };
    }
    return { from: custom.from, to: custom.to }; // custom: the server compares with the same length just before
}

/* ─── Small persisted preferences (per browser; never business data) ─────────────────────────── */

function useStored(key, initial) {
    const [v, setV] = useState(() => {
        try {
            const raw = localStorage.getItem(key);
            return raw === null ? initial : JSON.parse(raw);
        } catch {
            return initial;
        }
    });
    useEffect(() => {
        try {
            localStorage.setItem(key, JSON.stringify(v));
        } catch {
            /* storage unavailable: keep it for this visit only */
        }
    }, [key, v]);
    return [v, setV];
}

const SECTIONS = ["overview", "sales", "finance", "compare", "inventory", "customers", "suppliers", "cash", "safekeeping", "insights", "activity", "alerts"];

/* ─── Formatting ─────────────────────────────────────────────────────────────────────────────── */

function useAxis(unit) {
    const fmt = useFormat();
    return useMemo(() => {
        const f = (o) => new Intl.DateTimeFormat(fmt.locale, o);
        const hour = f({ hour: "numeric" });
        const day = f({ month: "short", day: "numeric" });
        const dayLong = f({ weekday: "short", month: "short", day: "numeric" });
        const month = f({ month: "short" });
        const monthLong = f({ month: "long", year: "numeric" });
        return (value, long) => {
            const d = new Date(value);
            if (unit === "hour") return long ? `${dayLong.format(d)} · ${hour.format(d)}` : hour.format(d);
            if (unit === "month") return long ? monthLong.format(d) : month.format(d);
            if (unit === "week") return long ? `${day.format(d)} – ${day.format(addDays(d, 6))}` : day.format(d);
            return long ? dayLong.format(d) : day.format(d);
        };
    }, [fmt.locale, unit]);
}

/** ▲ 12.5% chip. `good`: "up" (rising is good), "down" (rising is bad) or "neutral". */
function Change({ value, good = "up", className, isNew }) {
    const t = useT();
    const fmt = useFormat();
    if (isNew) return <span className={cn("inline-flex items-center gap-1 rounded-full bg-info-soft px-2 py-0.5 text-[11px] font-semibold text-info", className)}>{t("new")}</span>;
    if (value === null || value === undefined) return <span className={cn("inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-fg-subtle", className)}>—</span>;
    const up = value > 0;
    const flat = value === 0;
    const tone = flat || good === "neutral" ? "bg-surface-2 text-fg-muted" : up === (good === "up") ? "bg-success-soft text-success" : "bg-danger-soft text-danger";
    const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
    return (
        <span className={cn("inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular", tone, className)} title={up ? t("increase") : flat ? t("noChange") : t("decrease")}>
            <Icon className="size-3" aria-hidden />
            {fmt.number(Math.abs(value), { maximumFractionDigits: 1 })}%
        </span>
    );
}

/* ─── Layout pieces ──────────────────────────────────────────────────────────────────────────── */

function Section({ id, icon: Icon, tone = "brand", title, subtitle, actions, children }) {
    return (
        <motion.section
            id={`dash-${id}`}
            className="scroll-mt-[150px]"
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-60px" }}
            transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
        >
            <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div className="flex items-center gap-3">
                    <span className={cn(`tone-${tone}`, "grid size-10 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white shadow-[0_10px_24px_-12px_var(--tone-2)]")}>
                        <Icon className="size-5" aria-hidden />
                    </span>
                    <div>
                        <h2 className="text-lg font-semibold tracking-tight text-fg">{title}</h2>
                        {subtitle && <p className="text-sm text-fg-muted">{subtitle}</p>}
                    </div>
                </div>
                {actions}
            </header>
            {children}
        </motion.section>
    );
}

/** A card holding one chart: title, interactive legend (show / hide series), full-screen view. */
function ChartCard({ title, subtitle, icon: Icon, series, legend = true, actions, className, children, empty }) {
    const t = useT();
    const [hidden, setHidden] = useState(() => new Set());
    const [full, setFull] = useState(false);
    const visible = series ? series.filter((s) => !hidden.has(s.key)) : null;
    const toggle = (key) =>
        setHidden((h) => {
            const n = new Set(h);
            if (n.has(key)) n.delete(key);
            else if (series.length - n.size > 1) n.add(key); // keep at least one series on
            return n;
        });
    const legendEl =
        legend && series && series.length > 1 ? (
            <ul className="flex flex-wrap gap-1.5" aria-label={t("legend")}>
                {series.map((s) => (
                    <li key={s.key}>
                        <button
                            type="button"
                            aria-pressed={!hidden.has(s.key)}
                            onClick={() => toggle(s.key)}
                            className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition", hidden.has(s.key) ? "border-line text-fg-subtle line-through" : "border-line-strong bg-surface text-fg-muted hover:bg-surface-2")}
                        >
                            <span className="h-2 w-3.5 rounded-full" style={{ background: hidden.has(s.key) ? "var(--line-strong)" : s.color, ...(s.dashed ? { background: `repeating-linear-gradient(90deg, ${s.color} 0 4px, transparent 4px 7px)` } : {}) }} aria-hidden />
                            {s.label}
                        </button>
                    </li>
                ))}
            </ul>
        ) : null;
    const body = (height, fill = false) => (empty ? <EmptyState compact icon={PieChart} title={t("noData")} description={t("noDataHint")} /> : children({ series: visible, height, fill }));
    return (
        <Card className={cn("tech-lift relative flex flex-col overflow-hidden", className)}>
            <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4">
                <div className="flex min-w-0 flex-1 basis-48 items-start gap-2.5">
                    {Icon && (
                        <span className="tone-accent tone-tile mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg">
                            <Icon className="size-4" aria-hidden />
                        </span>
                    )}
                    <div className="min-w-0">
                        <h3 className="font-semibold text-fg">{title}</h3>
                        {subtitle && <p className="text-xs text-fg-muted">{subtitle}</p>}
                    </div>
                </div>
                <div className="flex items-center gap-1.5 print:hidden">
                    {actions}
                    {!empty && <IconButton icon={Maximize2} label={t("fullScreen")} size="sm" variant="ghost" onClick={() => setFull(true)} />}
                </div>
            </div>
            {legendEl && <div className="px-5 pt-3">{legendEl}</div>}
            <div className="flex flex-1 flex-col px-5 pt-3 pb-5">{body(240, true)}</div>
            <Dialog open={full} onClose={() => setFull(false)} title={title} description={subtitle} size="xl" icon={Icon ?? PieChart}>
                {legendEl && <div className="mb-3">{legendEl}</div>}
                {body(420)}
            </Dialog>
        </Card>
    );
}

function Stat({ label, value, hint, icon: Icon, tone = "neutral", to }) {
    const inner = (
        <div className={cn(`tone-${tone}`, "group relative h-full overflow-hidden rounded-2xl border border-line bg-surface p-4 transition duration-200 hover:-translate-y-0.5 hover:border-[color-mix(in_oklch,var(--tone)_45%,transparent)] hover:shadow-pop")}>
            <span className="pointer-events-none absolute -top-8 -right-8 size-24 rounded-full bg-[var(--tone)] opacity-[0.08] blur-xl transition-opacity group-hover:opacity-20" aria-hidden />
            <div className="flex items-center gap-2 text-xs font-medium text-fg-muted">
                {Icon && <Icon className="size-3.5 text-[var(--tone-2)]" aria-hidden />}
                {label}
            </div>
            <div className="mt-1.5 text-xl font-bold tracking-tight text-fg tabular">{value}</div>
            {hint && <div className="mt-0.5 text-xs text-fg-subtle">{hint}</div>}
        </div>
    );
    return to ? (
        <Link to={to} data-no-underline className="block h-full rounded-2xl focus-visible:outline-2 focus-visible:outline-accent">
            {inner}
        </Link>
    ) : (
        inner
    );
}

/* ─── The dashboard ──────────────────────────────────────────────────────────────────────────── */

export default function BusinessDashboard({ before, after }) {
    const t = useT();
    const [preset, setPreset] = useStored("dash.preset", "month");
    const [custom, setCustom] = useStored("dash.custom", { from: iso(addDays(new Date(), -29)), to: iso(new Date()) });
    const [compare, setCompare] = useStored("dash.compare", true);
    const [hiddenSections, setHiddenSections] = useStored("dash.hidden", []);
    const range = rangeFor(preset, custom);
    const validCustom = preset !== "custom" || (custom.from && custom.to && custom.from <= custom.to);
    const path = validCustom ? `/reports/dashboard${qs(range)}` : null;
    const { data, error, fetching, reload } = useApiQuery(path, { staleMs: 60_000 });
    // Keep showing the last figures while a new range loads, so the page doesn't jump.
    const [kept, setKept] = useState(null);
    if (data && data !== kept) setKept(data); // derived state: remember the last figures
    const d = data ?? kept;
    const show = (id) => !hiddenSections.includes(id);

    return (
        <div className="dash-root space-y-8">
            <ControlBar
                preset={preset}
                setPreset={setPreset}
                custom={custom}
                setCustom={setCustom}
                compare={compare}
                setCompare={setCompare}
                hidden={hiddenSections}
                setHidden={setHiddenSections}
                fetching={fetching}
                reload={reload}
                data={d}
                alerts={d?.alerts?.length ?? 0}
            />
            {before}
            {error && !d ? (
                <Card>
                    <ErrorState error={error} onRetry={reload} />
                </Card>
            ) : !d ? (
                <DashboardSkeleton />
            ) : (
                <div className={cn("space-y-10 transition-opacity duration-300", fetching && !data && "opacity-60")} aria-busy={fetching}>
                    {show("overview") && <Overview d={d} compare={compare} />}
                    {show("sales") && d.salesAnalytics && <SalesSection d={d} compare={compare} />}
                    {show("finance") && d.finance && <FinanceSection d={d} compare={compare} />}
                    {show("compare") && <CompareSection d={d} />}
                    {show("inventory") && d.inventory && <InventorySection d={d} />}
                    {show("customers") && d.customers && <CustomersSection d={d} />}
                    {show("suppliers") && d.suppliers && <SuppliersSection d={d} compare={compare} />}
                    {show("cash") && d.cash && <CashSection d={d} compare={compare} />}
                    {show("safekeeping") && d.safekeeping && <SafekeepingSection d={d} />}
                    {show("insights") && <InsightsSection d={d} />}
                    {(show("activity") || show("alerts")) && (
                        <div className="grid gap-6 xl:grid-cols-5">
                            {show("activity") && (
                                <div className={cn(show("alerts") ? "xl:col-span-3" : "xl:col-span-5")}>
                                    <ActivitySection d={d} />
                                </div>
                            )}
                            {show("alerts") && (
                                <div className={cn(show("activity") ? "xl:col-span-2" : "xl:col-span-5")}>
                                    <AlertsSection d={d} />
                                </div>
                            )}
                        </div>
                    )}
                    {!SECTIONS.some(show) && (
                        <Card>
                            <EmptyState icon={Eye} title={t("allHidden")} description={t("allHiddenHint")} action={<Button variant="secondary" onClick={() => setHiddenSections([])}>{t("showAll")}</Button>} />
                        </Card>
                    )}
                </div>
            )}
            {after}
        </div>
    );
}

function DashboardSkeleton() {
    return (
        <div className="space-y-6" aria-hidden>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {Array.from({ length: 8 }, (_, i) => (
                    <Skeleton key={i} className="h-40 rounded-2xl" />
                ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
                <Skeleton className="h-80 rounded-2xl lg:col-span-2" />
                <Skeleton className="h-80 rounded-2xl" />
            </div>
        </div>
    );
}

/* ─── Controls ───────────────────────────────────────────────────────────────────────────────── */

function ControlBar({ preset, setPreset, custom, setCustom, compare, setCompare, hidden, setHidden, fetching, reload, data, alerts }) {
    const t = useT();
    const fmt = useFormat();
    const available = SECTIONS.filter((s) => {
        if (!data) return true;
        return { sales: data.salesAnalytics, finance: data.finance, inventory: data.inventory, customers: data.customers, suppliers: data.suppliers, cash: data.cash, safekeeping: data.safekeeping }[s] ?? true;
    });
    return (
        <div className="z-20 -mx-1 rounded-2xl lg:sticky lg:top-[60px] border border-line/70 bg-surface/80 p-2.5 shadow-card backdrop-blur-md print:static print:border-0 print:shadow-none">
            <div className="flex flex-wrap items-center gap-2">
                <span className="tone-brand hidden size-9 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white sm:grid" aria-hidden>
                    <CalendarRange className="size-4.5" />
                </span>
                <Segmented
                    label={t("period")}
                    size="sm"
                    value={preset}
                    onChange={setPreset}
                    className="print:hidden"
                    options={[
                        { value: "today", label: t("today") },
                        { value: "week", label: t("thisWeek") },
                        { value: "month", label: t("thisMonth") },
                        { value: "year", label: t("thisYear") },
                        { value: "custom", label: t("custom") },
                    ]}
                />
                {preset === "custom" && (
                    <div className="flex items-center gap-1.5 print:hidden">
                        <Input type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} aria-label={t("from")} className="h-9! w-[9.5rem]!" />
                        <span className="text-fg-subtle">–</span>
                        <Input type="date" value={custom.to} min={custom.from} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} aria-label={t("to")} className="h-9! w-[9.5rem]!" />
                    </div>
                )}
                {data && (
                    <span className="hidden text-xs text-fg-muted xl:inline">
                        {fmt.date(data.range.from)} – {fmt.date(data.range.to)}
                        {compare && (
                            <span className="text-fg-subtle">
                                {" "}
                                · {t("vs")} {fmt.date(data.range.compareFrom)} – {fmt.date(data.range.compareTo)}
                            </span>
                        )}
                    </span>
                )}
                <div className="ms-auto flex items-center gap-1.5 print:hidden">
                    <div className="flex items-center gap-2 rounded-xl px-2 py-1 text-sm text-fg-muted">
                        <GitCompareArrows className="size-4" aria-hidden />
                        <span className="hidden 2xl:inline">{t("compare")}</span>
                        <Switch size="sm" checked={compare} onChange={setCompare} label={t("compare")} />
                    </div>
                    {alerts > 0 && (
                        <a href="#dash-alerts" data-no-underline className="relative grid size-9 place-items-center rounded-xl text-fg-muted hover:bg-surface-2" aria-label={t("alertsCount", { count: alerts })}>
                            <Bell className="size-4" aria-hidden />
                            <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">{alerts}</span>
                        </a>
                    )}
                    <IconButton icon={RefreshCw} label={t("refresh")} size="sm" variant="ghost" onClick={reload} className={cn(fetching && "[&_svg]:animate-spin")} />
                    <Popover
                        label={t("sections")}
                        trigger={(p) => <IconButton {...p} icon={SlidersHorizontal} label={t("sections")} size="sm" variant="ghost" />}
                    >
                        <div className="w-64 p-3">
                            <p className="mb-2 text-xs font-semibold tracking-wide text-fg-subtle uppercase">{t("showSections")}</p>
                            <div className="space-y-1.5">
                                {available.map((s) => (
                                    <Checkbox key={s} label={t(`section.${s}`)} checked={!hidden.includes(s)} onChange={(on) => setHidden((h) => (on ? h.filter((x) => x !== s) : [...h, s]))} />
                                ))}
                            </div>
                        </div>
                    </Popover>
                    <Menu width="w-56" trigger={(p) => <IconButton {...p} icon={Download} label={t("export")} size="sm" variant="ghost" disabled={!data} />}>
                        <MenuLabel>{t("export")}</MenuLabel>
                        <MenuItem icon={Printer} onSelect={() => window.print()}>
                            {t("exportPdf")}
                        </MenuItem>
                        <MenuItem icon={FileSpreadsheet} onSelect={() => exportCsv(data, t)}>
                            {t("exportExcel")}
                        </MenuItem>
                    </Menu>
                </div>
            </div>
        </div>
    );
}

/** Everything on screen as rows a spreadsheet opens (Excel reads CSV). */
function exportCsv(d, t) {
    if (!d) return;
    const rows = [];
    const r = (...cells) => rows.push(cells);
    r(t("csv.period"), d.range.from.slice(0, 10), d.range.to.slice(0, 10), t("csv.comparedWith"), d.range.compareFrom.slice(0, 10), d.range.compareTo.slice(0, 10));
    r();
    r(t("csv.metric"), t("csv.value"), t("csv.previous"), t("csv.change"));
    for (const [key, k] of Object.entries(d.kpis)) r(t(`kpi.${key}`), k.value, k.previous ?? "", k.change ?? "");
    if (d.finance) {
        r();
        for (const key of ["revenue", "costOfGoods", "grossProfit", "expenses", "netProfit", "grossMargin", "netMargin"]) r(t(`fin.${key}`), d.finance[key], d.finance.previous[key] ?? "");
    }
    if (d.cash) {
        r();
        for (const key of ["customerPayments", "advances", "supplierRefunds", "moneyIn", "supplierPayments", "expenses", "saleRefunds", "walletRefunds", "moneyOut", "net", "walletBalances", "receivables"]) r(t(`cash.${key}`), d.cash[key]);
    }
    r();
    const keys = Object.keys(d.series[0] ?? {});
    r(t("csv.bucket"), ...keys.map((k) => t(`csv.series.${k}`, { defaultValue: k })));
    d.range.buckets.forEach((b, i) => r(b.slice(0, 16).replace("T", " "), ...keys.map((k) => d.series[i][k])));
    if (d.salesAnalytics) {
        r();
        r(t("bestSellers"), t("csv.quantity"), t("csv.revenue"));
        d.salesAnalytics.topProducts.forEach((p) => r(p.productName, p.quantity, p.revenue));
        r();
        r(t("topCustomers"), t("csv.invoices"), t("csv.revenue"));
        d.salesAnalytics.topCustomers.forEach((c) => r(c.name, c.count, c.revenue));
    }
    if (d.suppliers) {
        r();
        r(t("topSuppliers"), t("csv.purchases"), t("csv.value"), t("csv.due"));
        d.suppliers.topSuppliers.forEach((s) => r(s.name, s.count, s.total, s.due));
    }
    downloadCsv(`dashboard-${d.range.from.slice(0, 10)}-${d.range.to.slice(0, 10)}.csv`, rows[0], rows.slice(1));
}

/* ─── 1. Overview (KPI tiles) ────────────────────────────────────────────────────────────────── */

const KPIS = [
    { key: "sales", icon: ShoppingCart, tone: "accent", good: "up", money: true, to: "/sales" },
    { key: "revenue", icon: CircleDollarSign, tone: "brand", good: "up", money: true, to: "/finance" },
    { key: "profit", icon: TrendingUp, tone: "success", good: "up", money: true, to: "/reports" },
    { key: "expenses", icon: Receipt, tone: "danger", good: "down", money: true, to: "/expenses" },
    { key: "purchases", icon: ShoppingBag, tone: "purple", good: "neutral", money: true, to: "/purchases" },
    { key: "customerDebt", icon: HandCoins, tone: "warning", good: "down", money: true, to: "/customers?status=debt", balance: true },
    { key: "supplierDebt", icon: Truck, tone: "warning", good: "down", money: true, to: "/suppliers?status=owed", balance: true },
    { key: "inventoryValue", icon: Warehouse, tone: "info", good: "neutral", money: true, to: "/products", balance: true },
    { key: "customers", icon: Users, tone: "info", good: "up", to: "/customers", balance: true },
    { key: "products", icon: Boxes, tone: "neutral", good: "up", to: "/products/list", balance: true },
    { key: "salesCount", icon: FileText, tone: "accent", good: "up", to: "/sales" },
    { key: "pendingInvoices", icon: Clock, tone: "warning", good: "down", to: "/sales?status=pending" },
];

function Overview({ d, compare }) {
    const t = useT();
    const tiles = KPIS.filter((k) => d.kpis[k.key]);
    const [hero, ...rest] = tiles;
    if (!tiles.length) return null;
    return (
        <Section id="overview" icon={Sparkles} title={t("section.overview")} subtitle={t("overviewHint")}>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {hero && <KpiTile spec={hero} k={d.kpis[hero.key]} compare={compare} hero />}
                {rest.map((s, i) => (
                    <KpiTile key={s.key} spec={s} k={d.kpis[s.key]} compare={compare} index={i + 1} wide={i === rest.length - 1 && (rest.length + 4) % 4 === 3} />
                ))}
            </div>
        </Section>
    );
}

function KpiTile({ spec, k, compare, hero, wide, index = 0 }) {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    const format = spec.money ? (v) => money(v) : (v) => fmt.number(Math.round(v));
    const Icon = spec.icon;
    const isNew = k.previous === 0 && k.value > 0 && k.change === null;
    return (
        <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.5, delay: index * 0.045, ease: [0.16, 1, 0.3, 1] }}
            className={cn(hero && "sm:col-span-2 xl:row-span-2", wide && "xl:col-span-2")}
        >
            <Link
                to={spec.to}
                data-no-underline
                className={cn(
                    `tone-${spec.tone}`,
                    "group relative flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-surface p-4 shadow-card transition duration-300 hover:-translate-y-1 hover:border-[color-mix(in_oklch,var(--tone)_50%,transparent)] hover:shadow-[0_18px_40px_-22px_var(--tone-2)] focus-visible:outline-2 focus-visible:outline-accent",
                    hero && "brand-panel border-white/10 bg-[linear-gradient(135deg,var(--brand-night),var(--brand-deeper)_50%,#16207a)] p-6 text-fg"
                )}
            >
                {hero && <TechBackdrop />}
                <span className="absolute inset-x-0 top-0 h-[3px] bg-[linear-gradient(90deg,var(--tone),var(--tone-2),var(--tone))] bg-[length:200%_100%] opacity-90 group-hover:animate-[brand-flow_3s_linear_infinite]" aria-hidden />
                <span className="pointer-events-none absolute -top-10 -right-10 size-32 rounded-full bg-[var(--tone)] opacity-[0.10] blur-2xl transition-opacity duration-500 group-hover:opacity-25" aria-hidden />
                <div className="relative flex items-start justify-between gap-2">
                    <span className={cn("grid size-10 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white shadow-[0_8px_20px_-10px_var(--tone-2)] transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-6", hero && "size-12")}>
                        <Icon className={cn("size-5", hero && "size-6")} aria-hidden />
                    </span>
                    {compare && spec.key !== "pendingInvoices" && <Change value={k.change} good={spec.good} isNew={isNew} />}
                </div>
                <p className={cn("relative mt-3 text-sm font-medium text-fg-muted", hero && "mt-5 text-base")}>{t(`kpi.${spec.key}`)}</p>
                <p className={cn("relative mt-0.5 text-2xl font-bold tracking-tight [overflow-wrap:anywhere] text-fg tabular", hero && "text-4xl sm:text-5xl")}>
                    <CountUp value={k.value} format={format} duration={1.1} />
                </p>
                <p className="relative mt-0.5 min-h-4 text-xs text-fg-subtle">
                    {spec.key === "pendingInvoices"
                        ? t("pendingHint", { amount: money(k.amount) })
                        : compare && k.previous !== null && k.previous !== undefined
                          ? t(spec.balance ? "atStart" : "previously", { value: format(k.previous) })
                          : t(`kpiHint.${spec.key}`)}
                </p>
                {k.spark && <Sparkline values={k.spark} className={cn("relative mt-auto pt-3", hero ? "h-24" : "h-11")} />}
                {hero && <ArrowRight className="absolute right-5 bottom-5 size-5 text-fg-subtle transition-transform group-hover:translate-x-1" aria-hidden />}
            </Link>
        </motion.div>
    );
}

/* ─── 2. Sales ───────────────────────────────────────────────────────────────────────────────── */

function SalesSection({ d, compare }) {
    const t = useT();
    const { t: tt } = useTranslation();
    const money = useMoney();
    const fmt = useFormat();
    const axis = useAxis(d.range.unit);
    const [metric, setMetric] = useState("revenue");
    const s = d.salesAnalytics;
    const isMoney = metric !== "count";
    const data = d.series.map((row, i) => ({ x: d.range.buckets[i], cur: row[metric], prev: d.compareSeries[i]?.[metric] ?? null }));
    const series = [{ key: "cur", label: t("thisPeriod"), color: "var(--viz-1)", area: true }, ...(compare ? [{ key: "prev", label: t("previousPeriod"), color: "var(--viz-2)", dashed: true }] : [])];
    const sofar = ["day", "week", "month", "year"].map((k) => ({ k, cur: d.comparisons[k].current.sales, prev: d.comparisons[k].previous.sales }));
    const weekdayNames = useMemo(() => {
        const f = new Intl.DateTimeFormat(fmt.locale, { weekday: "short" });
        return (n) => f.format(new Date(2026, 0, 4 + n)); // 2026-01-04 is a Sunday → n=0 Sunday
    }, [fmt.locale]);
    return (
        <Section id="sales" icon={ShoppingCart} tone="accent" title={t("section.sales")} subtitle={t("salesHint")}>
            <div className="grid gap-4 lg:grid-cols-3">
                <ChartCard
                    className="lg:col-span-2"
                    icon={TrendingUp}
                    title={t(`trend.${metric}`)}
                    subtitle={t(`unit.${d.range.unit}`)}
                    series={series}
                    actions={
                        <Segmented
                            label={t("metric")}
                            size="sm"
                            value={metric}
                            onChange={setMetric}
                            options={[
                                { value: "revenue", label: t("revenue") },
                                { value: "sales", label: t("salesValue") },
                                { value: "count", label: t("invoices") },
                            ]}
                        />
                    }
                    empty={!d.series.some((r) => r.count > 0) && !d.compareSeries.some((r) => r.count > 0)}
                >
                    {({ series: vis, height, fill }) => <TrendChart data={data} x="x" series={vis} format={(v) => (isMoney ? money(v) : fmt.number(v))} formatX={axis} height={height} fill={fill} caption={t(`trend.${metric}`)} />}
                </ChartCard>
                <Card className="tech-lift relative overflow-hidden p-5">
                    <h3 className="font-semibold text-fg">{t("salesSoFar")}</h3>
                    <ul className="mt-3 space-y-2.5">
                        {sofar.map((x) => (
                            <li key={x.k} className="flex items-center justify-between gap-3 rounded-xl bg-surface-2/60 px-3 py-2.5">
                                <span className="text-sm text-fg-muted">{t(`so.${x.k}`)}</span>
                                <span className="flex items-center gap-2">
                                    <span className="font-semibold text-fg tabular">
                                        <CountUp value={x.cur} format={money} />
                                    </span>
                                    <Change value={x.prev ? Math.round(((x.cur - x.prev) / x.prev) * 1000) / 10 : null} isNew={!x.prev && x.cur > 0} />
                                </span>
                            </li>
                        ))}
                    </ul>
                    <div className="mt-4 grid grid-cols-2 gap-2.5">
                        <Stat label={t("avgOrder")} value={money(s.averageOrder)} hint={compare ? t("previously", { value: money(s.averageOrderPrevious) }) : null} icon={Scale} tone="accent" />
                        <Stat label={t("growth")} value={s.growth === null ? "—" : `${s.growth > 0 ? "+" : ""}${fmt.number(s.growth, { maximumFractionDigits: 1 })}%`} icon={s.growth < 0 ? TrendingDown : TrendingUp} tone={s.growth < 0 ? "danger" : "success"} />
                        <Stat label={t("completed")} value={fmt.number(s.completed)} icon={Check} tone="success" to="/sales" />
                        <Stat label={t("cancelled")} value={fmt.number(s.cancelled)} icon={PackageX} tone="neutral" />
                        <Stat label={t("returns")} value={money(s.returns)} icon={ArrowDownRight} tone="warning" />
                        <Stat label={t("discounts")} value={money(s.discounts)} icon={BadgeDollarSign} tone="purple" />
                    </div>
                </Card>
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
                <ChartCard icon={PieChart} title={t("byCategory")} subtitle={t("byCategoryHint")} empty={!s.byCategory.some((c) => c.revenue > 0)}>
                    {() => <Donut items={s.byCategory.map((c, i) => ({ id: c.id ?? `none-${i}`, label: c.name ?? t("uncategorized"), value: c.revenue }))} format={money} centerLabel={t("revenue")} otherLabel={t("other")} caption={t("byCategory")} />}
                </ChartCard>
                <ChartCard icon={Banknote} title={t("byMethod")} subtitle={t("byMethodHint")} empty={!s.byPaymentMethod.length}>
                    {() => <Donut items={s.byPaymentMethod.map((m) => ({ id: m.method, label: tt(`sales.methods.${m.method}`, { defaultValue: m.method }), value: m.total }))} format={money} centerLabel={t("received")} otherLabel={t("other")} caption={t("byMethod")} />}
                </ChartCard>
                <Card className="tech-lift flex flex-col overflow-hidden">
                    <div className="flex items-center gap-2.5 px-5 pt-4">
                        <span className="tone-warning tone-tile grid size-8 place-items-center rounded-lg">
                            <Flame className="size-4" aria-hidden />
                        </span>
                        <h3 className="font-semibold text-fg">{t("bestSellers")}</h3>
                    </div>
                    {!s.topProducts.length ? (
                        <EmptyState compact icon={ShoppingCart} title={t("noSales")} />
                    ) : (
                        <ol className="stagger flex-1 space-y-1 p-3">
                            {s.topProducts.slice(0, 6).map((p, i) => (
                                <li key={p.id}>
                                    <Link to={`/products/${p.id}`} data-no-underline className="flex items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-surface-2/70">
                                        <span className={cn("grid size-7 shrink-0 place-items-center rounded-lg text-xs font-bold", i === 0 ? "bg-[linear-gradient(135deg,#ffd76a,#f59e0b)] text-white" : i === 1 ? "bg-[linear-gradient(135deg,#e5e7eb,#9ca3af)] text-white" : i === 2 ? "bg-[linear-gradient(135deg,#f5c09a,#c2703d)] text-white" : "bg-surface-2 text-fg-muted")}>{i + 1}</span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-sm font-medium text-fg">{p.productName}</span>
                                            <span className="block truncate text-xs text-fg-subtle">{p.quantity}</span>
                                        </span>
                                        <span className="text-right">
                                            <span className="block text-sm font-semibold text-fg tabular">{money(p.revenue)}</span>
                                            {p.profit !== undefined && <span className={cn("block text-[11px] tabular", p.profit >= 0 ? "text-success" : "text-danger")}>{t("profitShort", { value: money(p.profit) })}</span>}
                                        </span>
                                    </Link>
                                </li>
                            ))}
                        </ol>
                    )}
                </Card>
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <ChartCard icon={CalendarClock} title={t("byWeekday")} subtitle={t("byWeekdayHint")} empty={!s.byWeekday.some((w) => w.revenue > 0)}>
                    {({ height }) => <BarChart data={s.byWeekday.map((w) => ({ x: w.day, revenue: w.revenue, count: w.count }))} x="x" series={[{ key: "revenue", label: t("revenue"), color: "var(--viz-1)" }]} format={money} formatX={(n) => weekdayNames(n)} height={height} caption={t("byWeekday")} />}
                </ChartCard>
                <ChartCard icon={Users} title={t("salesByCustomer")} subtitle={t("salesByCustomerHint")} empty={!s.topCustomers.length}>
                    {() => <BarList items={s.topCustomers.map((c, i) => ({ id: c.id, label: c.name, sub: t("invoicesCount", { count: c.count }), value: c.revenue, color: VIZ[i % VIZ.length] }))} format={money} />}
                </ChartCard>
            </div>
        </Section>
    );
}

/* ─── 3. Finance ─────────────────────────────────────────────────────────────────────────────── */

function FinanceSection({ d, compare }) {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    const axis = useAxis(d.range.unit);
    const f = d.finance;
    const steps = [
        { key: "revenue", value: f.revenue, color: "var(--viz-1)" },
        { key: "costOfGoods", value: -f.costOfGoods, color: "var(--viz-2)" },
        { key: "grossProfit", value: f.grossProfit, color: "var(--viz-3)", total: true },
        { key: "expenses", value: -f.expenses, color: "var(--viz-4)" },
        { key: "netProfit", value: f.netProfit, color: f.netProfit >= 0 ? "var(--viz-6)" : "var(--color-danger)", total: true },
    ];
    const base = Math.max(f.revenue, Math.abs(f.netProfit), 1);
    const rows = d.series.map((r, i) => ({ x: d.range.buckets[i], ...r }));
    return (
        <Section id="finance" icon={CircleDollarSign} tone="success" title={t("section.finance")} subtitle={t("financeHint")}>
            <div className="grid gap-4 lg:grid-cols-3">
                <Card className="tech-lift relative overflow-hidden p-5 lg:col-span-2">
                    <div className="relative flex flex-wrap items-start justify-between gap-4">
                        <div>
                            <h3 className="font-semibold text-fg">{t("profitBridge")}</h3>
                            <p className="text-xs text-fg-muted">{t("profitBridgeHint")}</p>
                        </div>
                        <div className="flex gap-4">
                            {[
                                ["grossMargin", f.grossMargin],
                                ["netMargin", f.netMargin],
                            ].map(([k, v]) => (
                                <div key={k} className={cn("flex flex-col items-center", v < 0 ? "tone-danger" : "tone-success")}>
                                    <ProgressRing value={Math.max(0, v)} size={84} stroke={7}>
                                        <span className="text-sm font-bold text-fg tabular">{fmt.number(v, { maximumFractionDigits: 1 })}%</span>
                                    </ProgressRing>
                                    <span className="mt-1 text-[11px] font-medium text-fg-muted">{t(`fin.${k}`)}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                    <ul className="relative mt-4 space-y-3">
                        {steps.map((s, i) => (
                            <li key={s.key}>
                                <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                                    <span className={cn("text-fg-muted", s.total && "font-semibold text-fg")}>
                                        {s.value < 0 && !s.total ? "− " : ""}
                                        {t(`fin.${s.key}`)}
                                    </span>
                                    <span className={cn("font-semibold tabular", s.total ? (s.value < 0 ? "text-danger" : "text-fg") : "text-fg")}>
                                        <CountUp value={Math.abs(s.value)} format={(v) => `${s.value < 0 ? "−" : ""}${money(v)}`} />
                                    </span>
                                </div>
                                <div className={cn("h-3 overflow-hidden rounded-full bg-surface-2", s.total && "h-4")}>
                                    <motion.div className="h-full rounded-full" style={{ background: s.color }} initial={{ width: 0 }} whileInView={{ width: `${Math.min(100, (Math.abs(s.value) / base) * 100)}%` }} viewport={{ once: true }} transition={{ duration: 0.9, delay: i * 0.12, ease: [0.16, 1, 0.3, 1] }} />
                                </div>
                            </li>
                        ))}
                    </ul>
                </Card>
                <Card className="tech-lift overflow-hidden">
                    <div className="px-5 pt-4">
                        <h3 className="font-semibold text-fg">{t("vsPrevious")}</h3>
                        <p className="text-xs text-fg-muted">{t("vsPreviousHint")}</p>
                    </div>
                    <table className="mt-2 w-full text-sm">
                        <thead>
                            <tr className="text-left text-[11px] tracking-wide text-fg-subtle uppercase">
                                <th className="px-5 py-2 font-medium">{t("csv.metric")}</th>
                                <th className="py-2 text-right font-medium">{t("now")}</th>
                                <th className="px-5 py-2 text-right font-medium">{t("change")}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {["revenue", "costOfGoods", "grossProfit", "expenses", "netProfit"].map((k) => {
                                const prev = f.previous[k];
                                const ch = prev ? Math.round(((f[k] - prev) / Math.abs(prev)) * 1000) / 10 : null;
                                return (
                                    <tr key={k}>
                                        <td className="px-5 py-2.5 text-fg-muted">{t(`fin.${k}`)}</td>
                                        <td className="py-2.5 text-right font-semibold text-fg tabular">
                                            {money(f[k])}
                                            <span className="block text-[11px] font-normal text-fg-subtle">{t("was", { value: money(prev) })}</span>
                                        </td>
                                        <td className="px-5 py-2.5 text-right">
                                            <Change value={ch} good={k === "costOfGoods" || k === "expenses" ? "down" : "up"} isNew={!prev && f[k] > 0} />
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </Card>
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
                <ChartCard
                    className="lg:col-span-2"
                    icon={Activity}
                    title={t("revenueVsExpenses")}
                    subtitle={t("revenueVsExpensesHint")}
                    series={[
                        { key: "revenue", label: t("fin.revenue"), color: "var(--viz-1)", area: true },
                        { key: "expenses", label: t("fin.expenses"), color: "var(--viz-2)" },
                        { key: "netProfit", label: t("fin.netProfit"), color: "var(--viz-6)" },
                        ...(compare ? [{ key: "prevNet", label: t("prevNetProfit"), color: "var(--viz-5)", dashed: true }] : []),
                    ]}
                    empty={!rows.some((r) => r.revenue || r.expenses)}
                >
                    {({ series, height }) => <TrendChart data={rows.map((r, i) => ({ ...r, prevNet: d.compareSeries[i]?.netProfit ?? 0 }))} x="x" series={series} format={money} formatX={axis} height={height} caption={t("revenueVsExpenses")} />}
                </ChartCard>
                <ChartCard icon={Receipt} title={t("expenseBreakdown")} subtitle={t("expenseBreakdownHint")} empty={!f.expensesByCategory.length}>
                    {() => <Donut items={f.expensesByCategory.map((e) => ({ id: e.category, label: e.category, value: e.total }))} format={money} centerLabel={t("fin.expenses")} otherLabel={t("other")} caption={t("expenseBreakdown")} />}
                </ChartCard>
            </div>
            <div className="mt-4">
                <ChartCard
                    icon={Coins}
                    title={t("grossVsNet")}
                    subtitle={t("grossVsNetHint")}
                    series={[
                        { key: "grossProfit", label: t("fin.grossProfit"), color: "var(--viz-3)" },
                        { key: "netProfit", label: t("fin.netProfit"), color: "var(--viz-6)" },
                    ]}
                    empty={!rows.some((r) => r.grossProfit || r.netProfit)}
                >
                    {({ series, height }) => <BarChart data={rows} x="x" series={series} format={money} formatX={axis} height={height} caption={t("grossVsNet")} />}
                </ChartCard>
            </div>
        </Section>
    );
}

/* ─── 4. Comparisons ─────────────────────────────────────────────────────────────────────────── */

function CompareSection({ d }) {
    const t = useT();
    const money = useMoney();
    const axis = useAxis(d.range.unit);
    const metrics = ["revenue", "netProfit", "expenses", "purchases", "moneyIn"].filter((k) => d.comparisons.day.current[k] !== undefined);
    return (
        <Section id="compare" icon={GitCompareArrows} tone="purple" title={t("section.compare")} subtitle={t("compareHint")}>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                {["day", "week", "month", "year"].map((p, n) => {
                    const { current: c, previous: pr } = d.comparisons[p];
                    return (
                        <motion.div key={p} initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: n * 0.07, duration: 0.5 }}>
                            <Card className="tech-lift h-full overflow-hidden">
                                <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
                                    <h3 className="text-sm font-semibold text-fg">{t(`cmp.${p}`)}</h3>
                                    <GitCompareArrows className="size-4 text-fg-subtle" aria-hidden />
                                </div>
                                <ul className="space-y-3 p-4">
                                    {metrics.map((k) => {
                                        const a = c[k];
                                        const b = pr[k];
                                        const ch = b ? Math.round(((a - b) / Math.abs(b)) * 1000) / 10 : null;
                                        const max = Math.max(Math.abs(a), Math.abs(b), 1);
                                        const unusual = ch !== null && Math.abs(ch) >= 40;
                                        return (
                                            <li key={k}>
                                                <div className="flex items-center justify-between gap-2 text-xs">
                                                    <span className="text-fg-muted">{t(`cmpMetric.${k}`)}</span>
                                                    <span className="flex items-center gap-1.5">
                                                        {unusual && (
                                                            <span className="rounded-full bg-warning-soft px-1.5 py-px text-[10px] font-semibold text-warning" title={t("unusualHint")}>
                                                                {t("unusual")}
                                                            </span>
                                                        )}
                                                        <Change value={ch} good={k === "expenses" ? "down" : k === "purchases" ? "neutral" : "up"} isNew={!b && a > 0} />
                                                    </span>
                                                </div>
                                                <p className="mt-0.5 text-sm font-semibold text-fg tabular">
                                                    {money(a)} <span className="text-xs font-normal text-fg-subtle">/ {money(b)}</span>
                                                </p>
                                                <div className="mt-1 space-y-0.5">
                                                    <div className="h-1.5 rounded-full bg-surface-2">
                                                        <motion.div className="h-full rounded-full bg-(--viz-1)" initial={{ width: 0 }} whileInView={{ width: `${(Math.abs(a) / max) * 100}%` }} viewport={{ once: true }} transition={{ duration: 0.8 }} />
                                                    </div>
                                                    <div className="h-1.5 rounded-full bg-surface-2">
                                                        <motion.div className="h-full rounded-full bg-(--viz-2) opacity-70" initial={{ width: 0 }} whileInView={{ width: `${(Math.abs(b) / max) * 100}%` }} viewport={{ once: true }} transition={{ duration: 0.8, delay: 0.1 }} />
                                                    </div>
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </Card>
                        </motion.div>
                    );
                })}
            </div>
            <p className="mt-2 flex items-center gap-3 text-xs text-fg-subtle">
                <span className="flex items-center gap-1.5">
                    <span className="h-1.5 w-4 rounded-full bg-(--viz-1)" aria-hidden />
                    {t("currentBar")}
                </span>
                <span className="flex items-center gap-1.5">
                    <span className="h-1.5 w-4 rounded-full bg-(--viz-2) opacity-70" aria-hidden />
                    {t("previousBar")}
                </span>
            </p>
            {d.series[0]?.purchases !== undefined && (
                <div className="mt-4">
                    <ChartCard
                        icon={Scale}
                        title={t("salesVsPurchases")}
                        subtitle={t("salesVsPurchasesHint")}
                        series={[
                            { key: "sales", label: t("salesValue"), color: "var(--viz-1)" },
                            { key: "purchases", label: t("kpi.purchases"), color: "var(--viz-2)" },
                        ]}
                        empty={!d.series.some((r) => r.sales || r.purchases)}
                    >
                        {({ series, height }) => <BarChart data={d.series.map((r, i) => ({ x: d.range.buckets[i], ...r }))} x="x" series={series} format={money} formatX={axis} height={height} caption={t("salesVsPurchases")} />}
                    </ChartCard>
                </div>
            )}
        </Section>
    );
}

/* ─── 5. Inventory ───────────────────────────────────────────────────────────────────────────── */

function InventorySection({ d }) {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    const axis = useAxis(d.range.unit);
    const inv = d.inventory;
    const hasValue = inv.value !== undefined;
    const [list, setList] = useState("restock");
    const items = { restock: inv.needRestock, fast: inv.fastMoving, slow: inv.slowMoving }[list];
    const moveRows = inv.movement.map((r, i) => ({ x: d.range.buckets[i], ...r }));
    return (
        <Section id="inventory" icon={Warehouse} tone="info" title={t("section.inventory")} subtitle={t("inventoryHint")}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
                <Stat label={t("inv.products")} value={fmt.number(inv.products)} hint={t("inv.inStock", { count: inv.inStock })} icon={Boxes} tone="info" to="/products/list" />
                <Stat label={t("inv.units")} value={fmt.number(inv.totalBaseUnits)} hint={t("inv.unitsHint")} icon={PackageCheck} tone="accent" />
                {hasValue && <Stat label={t("kpi.inventoryValue")} value={money(inv.value)} hint={t("atStart", { value: money(inv.valueStart) })} icon={Warehouse} tone="purple" />}
                <Stat label={t("inv.low")} value={fmt.number(inv.low)} icon={AlertTriangle} tone={inv.low ? "warning" : "success"} to="/inventory/low-stock" />
                <Stat label={t("inv.out")} value={fmt.number(inv.out)} icon={PackageX} tone={inv.out ? "danger" : "success"} to="/inventory/low-stock?status=out" />
                <Stat label={t("inv.expiring")} value={fmt.number(inv.expiring)} hint={t("inv.withinDays", { count: inv.expiryWarningDays })} icon={CalendarClock} tone={inv.expiring ? "warning" : "success"} to="/inventory/expiring" />
                <Stat label={t("inv.expired")} value={fmt.number(inv.expired)} icon={PackageX} tone={inv.expired ? "danger" : "success"} to="/inventory/expiring?status=expired" />
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
                <ChartCard
                    className="lg:col-span-2"
                    icon={Activity}
                    title={t("stockInOut")}
                    subtitle={hasValue ? t("stockInOutValue") : t("stockInOutCount")}
                    series={[
                        { key: hasValue ? "inValue" : "inCount", label: t("stockIn"), color: "var(--viz-3)" },
                        { key: hasValue ? "outValue" : "outCount", label: t("stockOut"), color: "var(--viz-2)" },
                    ]}
                    empty={!moveRows.some((r) => r.inCount || r.outCount)}
                >
                    {({ series, height }) => <BarChart data={moveRows} x="x" series={series} format={hasValue ? money : (v) => fmt.number(v)} formatX={axis} height={height} caption={t("stockInOut")} />}
                </ChartCard>
                <ChartCard icon={PieChart} title={t("byCategoryStock")} subtitle={hasValue ? t("byCategoryStockValue") : t("byCategoryStockCount")} empty={!inv.byCategory.length}>
                    {() => <Donut items={inv.byCategory.map((c, i) => ({ id: c.name ?? `none-${i}`, label: c.name ?? t("uncategorized"), value: hasValue ? c.value : c.products }))} format={hasValue ? money : (v) => fmt.number(v)} centerLabel={hasValue ? t("kpi.inventoryValue") : t("inv.products")} otherLabel={t("other")} caption={t("byCategoryStock")} />}
                </ChartCard>
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
                {hasValue && d.kpis.inventoryValue && (
                    <ChartCard icon={TrendingUp} title={t("valueTrend")} subtitle={t("valueTrendHint")}>
                        {({ height }) => <TrendChart data={d.kpis.inventoryValue.spark.map((v, i) => ({ x: d.range.buckets[i], v }))} x="x" series={[{ key: "v", label: t("kpi.inventoryValue"), color: "var(--viz-5)", area: true }]} format={money} formatX={axis} height={height} caption={t("valueTrend")} />}
                    </ChartCard>
                )}
                <Card className={cn("tech-lift overflow-hidden", hasValue ? "lg:col-span-2" : "lg:col-span-3")}>
                    <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
                        <h3 className="font-semibold text-fg">{t("productPerformance")}</h3>
                        <Segmented
                            size="sm"
                            label={t("productPerformance")}
                            value={list}
                            onChange={setList}
                            options={[
                                { value: "restock", label: t("needRestock") },
                                { value: "fast", label: t("fastMoving") },
                                { value: "slow", label: t("slowMoving") },
                            ]}
                        />
                    </div>
                    {!items.length ? (
                        <EmptyState compact icon={PackageCheck} title={list === "restock" ? t("allStocked") : t("noData")} />
                    ) : (
                        <ul className="divide-y divide-line">
                            <AnimatePresence mode="popLayout" initial={false}>
                                {items.map((p) => (
                                    <motion.li key={`${list}-${p.id}`} layout initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}>
                                        <Link to={`/products/${p.id}`} data-no-underline className="flex items-center gap-3 px-5 py-2.5 transition-colors hover:bg-surface-2/60">
                                            <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", list === "fast" ? "bg-success-soft text-success" : list === "slow" ? "bg-surface-2 text-fg-muted" : p.status === "out" ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning")}>
                                                {list === "fast" ? <Flame className="size-4" /> : list === "slow" ? <Snail className="size-4" /> : <AlertTriangle className="size-4" />}
                                            </span>
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-sm font-medium text-fg">{p.productName}</span>
                                                <span className="block truncate text-xs text-fg-muted">
                                                    {t("inv.onHand", { stock: p.stock })} · {t("inv.sold", { sold: p.sold })}
                                                </span>
                                            </span>
                                            <span className="text-right text-xs">
                                                {p.status !== "ok" ? <Badge tone={p.status === "out" ? "danger" : "warning"}>{p.status === "out" ? t("inv.outBadge") : t("inv.lowBadge")}</Badge> : p.daysLeft !== null ? <span className="text-fg-muted">{t("inv.daysLeft", { count: p.daysLeft })}</span> : <span className="text-fg-subtle">{t("inv.noSales")}</span>}
                                                {p.value !== undefined && <span className="mt-0.5 block text-fg-subtle tabular">{money(p.value)}</span>}
                                            </span>
                                        </Link>
                                    </motion.li>
                                ))}
                            </AnimatePresence>
                        </ul>
                    )}
                </Card>
            </div>
        </Section>
    );
}

/* ─── 6. Customers ───────────────────────────────────────────────────────────────────────────── */

function CustomersSection({ d }) {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    const axis = useAxis(d.range.unit);
    const c = d.customers;
    const s = d.salesAnalytics;
    const [who, setWho] = useState("spend");
    const aging = [
        { id: "notDue", color: "var(--viz-3)" },
        { id: "d30", color: "var(--viz-4)" },
        { id: "d60", color: "var(--viz-2)" },
        { id: "d60plus", color: "var(--viz-5)" },
    ].map((a) => ({ ...a, label: t(`aging.${a.id}`), value: c.debtAging.find((x) => x.bucket === a.id)?.amount ?? 0 }));
    const people = s ? (who === "spend" ? s.topCustomers : s.frequentCustomers) : [];
    return (
        <Section id="customers" icon={Users} tone="info" title={t("section.customers")} subtitle={t("customersHint")}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                <Stat label={t("cust.total")} value={fmt.number(c.total)} icon={Users} tone="info" to="/customers" />
                <Stat label={t("cust.active")} value={fmt.number(c.active)} hint={t("cust.activeHint")} icon={Activity} tone="success" />
                <Stat label={t("cust.new")} value={fmt.number(c.new)} hint={t("cust.newHint")} icon={UserPlus} tone="accent" />
                <Stat label={t("cust.withDebt")} value={fmt.number(c.withDebt)} icon={HandCoins} tone="warning" to="/customers?status=debt" />
                <Stat label={t("cust.overdue")} value={fmt.number(c.overdue)} hint={money(c.overdueAmount)} icon={AlertTriangle} tone={c.overdue ? "danger" : "success"} to="/customers?status=overdue" />
                <Stat label={t("cust.withWallet")} value={fmt.number(c.withWallet)} icon={Wallet} tone="purple" />
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
                {d.kpis.customers && (
                    <ChartCard icon={UserPlus} title={t("customerGrowth")} subtitle={t("customerGrowthHint")}>
                        {({ height }) => <TrendChart data={d.kpis.customers.spark.map((v, i) => ({ x: d.range.buckets[i], v }))} x="x" series={[{ key: "v", label: t("cust.total"), color: "var(--viz-3)", area: true }]} format={(v) => fmt.number(Math.round(v))} formatX={axis} height={height} caption={t("customerGrowth")} />}
                    </ChartCard>
                )}
                <Card className="tech-lift overflow-hidden p-5">
                    <h3 className="font-semibold text-fg">{t("debtDistribution")}</h3>
                    <p className="mb-4 text-xs text-fg-muted">{t("debtDistributionHint")}</p>
                    <SegmentBar items={aging} format={money} />
                </Card>
                <Card className="tech-lift tone-success overflow-hidden p-5">
                    <h3 className="font-semibold text-fg">{t("paymentPerformance")}</h3>
                    <p className="text-xs text-fg-muted">{t("paymentPerformanceHint")}</p>
                    <div className="mt-4 flex items-center gap-5">
                        <ProgressRing value={Math.min(100, c.collectionRate ?? 0)} size={108} stroke={9}>
                            <div>
                                <p className="text-lg font-bold text-fg tabular">{c.collectionRate === null ? "—" : `${c.collectionRate}%`}</p>
                                <p className="text-[10px] font-semibold tracking-wide text-fg-muted uppercase">{t("collected")}</p>
                            </div>
                        </ProgressRing>
                        <dl className="space-y-2 text-sm">
                            <div>
                                <dt className="text-xs text-fg-muted">{t("creditGiven")}</dt>
                                <dd className="font-semibold text-fg tabular">{money(c.creditGiven)}</dd>
                            </div>
                            <div>
                                <dt className="text-xs text-fg-muted">{t("debtCollected")}</dt>
                                <dd className="font-semibold text-success tabular">{money(c.debtCollected)}</dd>
                            </div>
                        </dl>
                    </div>
                </Card>
            </div>
            {s && (
                <Card className="tech-lift mt-4 overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
                        <h3 className="font-semibold text-fg">{t("topCustomers")}</h3>
                        <Segmented
                            size="sm"
                            label={t("topCustomers")}
                            value={who}
                            onChange={setWho}
                            options={[
                                { value: "spend", label: t("highestSpending") },
                                { value: "frequent", label: t("mostFrequent") },
                            ]}
                        />
                    </div>
                    {!people.length ? (
                        <EmptyState compact icon={Users} title={t("noSales")} />
                    ) : (
                        <ul className="grid gap-2 p-4 sm:grid-cols-2 xl:grid-cols-4">
                            {people.slice(0, 8).map((p, i) => (
                                <li key={p.id}>
                                    <Link to={`/customers/${p.id}`} data-no-underline className="flex items-center gap-3 rounded-xl border border-line px-3 py-2.5 transition hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-card">
                                        <span className="grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold text-white" style={{ background: VIZ[i % VIZ.length] }}>
                                            {p.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
                                        </span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-sm font-medium text-fg">{p.name}</span>
                                            <span className="block text-xs text-fg-muted tabular">
                                                {money(p.revenue)} · {t("invoicesCount", { count: p.count })}
                                            </span>
                                        </span>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>
            )}
        </Section>
    );
}

/* ─── 7. Suppliers ───────────────────────────────────────────────────────────────────────────── */

function SuppliersSection({ d, compare }) {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    const axis = useAxis(d.range.unit);
    const s = d.suppliers;
    const ch = s.previousValue ? Math.round(((s.purchaseValue - s.previousValue) / s.previousValue) * 1000) / 10 : null;
    return (
        <Section id="suppliers" icon={Truck} tone="purple" title={t("section.suppliers")} subtitle={t("suppliersHint")}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                <Stat label={t("sup.total")} value={fmt.number(s.total)} icon={Truck} tone="purple" to="/suppliers" />
                <Stat label={t("sup.purchases")} value={fmt.number(s.purchases)} icon={ShoppingBag} tone="accent" to="/purchases" />
                <Stat label={t("sup.value")} value={money(s.purchaseValue)} hint={compare ? <Change value={ch} good="neutral" isNew={!s.previousValue && s.purchaseValue > 0} /> : null} icon={Coins} tone="info" />
                <Stat label={t("sup.paid")} value={fmt.number(s.paidPurchases)} icon={Check} tone="success" to="/purchases?status=paid" />
                <Stat label={t("sup.open")} value={fmt.number(s.openPurchases)} icon={Clock} tone="warning" to="/purchases?status=open" />
                <Stat label={t("kpi.supplierDebt")} value={money(s.owed)} hint={s.overdue ? t("sup.overdue", { count: s.overdue, amount: money(s.overdueAmount) }) : t("sup.noOverdue")} icon={HandCoins} tone={s.overdue ? "danger" : "warning"} to="/suppliers?status=owed" />
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
                <ChartCard
                    className="lg:col-span-2"
                    icon={TrendingUp}
                    title={t("purchaseTrend")}
                    subtitle={t(`unit.${d.range.unit}`)}
                    series={[{ key: "cur", label: t("thisPeriod"), color: "var(--viz-5)", area: true }, ...(compare ? [{ key: "prev", label: t("previousPeriod"), color: "var(--viz-2)", dashed: true }] : [])]}
                    empty={!d.series.some((r) => r.purchases) && !d.compareSeries.some((r) => r.purchases)}
                >
                    {({ series, height }) => <TrendChart data={d.series.map((r, i) => ({ x: d.range.buckets[i], cur: r.purchases, prev: d.compareSeries[i]?.purchases ?? null }))} x="x" series={series} format={money} formatX={axis} height={height} caption={t("purchaseTrend")} />}
                </ChartCard>
                <ChartCard icon={Truck} title={t("topSuppliers")} subtitle={t("topSuppliersHint")} empty={!s.topSuppliers.length}>
                    {() => <BarList items={s.topSuppliers.map((x, i) => ({ id: x.id, label: x.name, sub: x.due > 0 ? t("dueShort", { value: money(x.due) }) : t("paidUp"), value: x.total, color: VIZ[i % VIZ.length] }))} format={money} />}
                </ChartCard>
            </div>
        </Section>
    );
}

/* ─── 8. Cash flow ───────────────────────────────────────────────────────────────────────────── */

function CashSection({ d, compare }) {
    const t = useT();
    const money = useMoney();
    const axis = useAxis(d.range.unit);
    const c = d.cash;
    const inflow = [
        { id: "customerPayments", value: c.customerPayments },
        { id: "advances", value: c.advances },
        { id: "supplierRefunds", value: c.supplierRefunds },
    ];
    const outflow = [
        { id: "supplierPayments", value: c.supplierPayments },
        { id: "expenses", value: c.expenses },
        { id: "saleRefunds", value: c.saleRefunds },
        { id: "walletRefunds", value: c.walletRefunds },
    ];
    const netCh = c.previous.net ? Math.round(((c.net - c.previous.net) / Math.abs(c.previous.net)) * 1000) / 10 : null;
    return (
        <Section id="cash" icon={Banknote} tone="success" title={t("section.cash")} subtitle={t("cashHint")}>
            <div className="grid gap-4 lg:grid-cols-3">
                <Card className="brand-panel tone-brand relative overflow-hidden rounded-2xl border-white/10 bg-[linear-gradient(135deg,var(--brand-night),var(--brand-deeper)_55%,#0f3b5c)] p-5">
                    <TechBackdrop variant="finance" />
                    <div className="relative">
                        <p className="text-xs font-semibold tracking-wide text-(--brand-cyan) uppercase">{t("cash.net")}</p>
                        <p className={cn("mt-1 text-4xl font-bold tracking-tight tabular", c.net < 0 ? "text-[#ff8a8a]" : "text-fg")}>
                            <CountUp value={c.net} format={money} duration={1.2} />
                        </p>
                        {compare && (
                            <p className="mt-1 flex items-center gap-2 text-xs text-fg-muted">
                                <Change value={netCh} /> {t("previously", { value: money(c.previous.net) })}
                            </p>
                        )}
                        <div className="mt-5 grid grid-cols-2 gap-3">
                            <div className="rounded-xl bg-white/[0.06] p-3 ring-1 ring-white/10">
                                <p className="flex items-center gap-1.5 text-xs text-fg-muted">
                                    <ArrowDownRight className="size-3.5 text-[#5eead4]" aria-hidden />
                                    {t("cash.moneyIn")}
                                </p>
                                <p className="mt-1 text-lg font-semibold text-fg tabular">{money(c.moneyIn)}</p>
                            </div>
                            <div className="rounded-xl bg-white/[0.06] p-3 ring-1 ring-white/10">
                                <p className="flex items-center gap-1.5 text-xs text-fg-muted">
                                    <ArrowUpRight className="size-3.5 text-[#fda4af]" aria-hidden />
                                    {t("cash.moneyOut")}
                                </p>
                                <p className="mt-1 text-lg font-semibold text-fg tabular">{money(c.moneyOut)}</p>
                            </div>
                        </div>
                        <div className="mt-3 rounded-xl bg-white/[0.06] p-3 ring-1 ring-white/10">
                            <p className="flex items-center gap-1.5 text-xs text-fg-muted">
                                <Wallet className="size-3.5 text-(--brand-cyan)" aria-hidden />
                                {t("cash.walletBalances")}
                            </p>
                            <p className="mt-1 text-lg font-semibold text-fg tabular">{money(c.walletBalances)}</p>
                            <p className="text-[11px] text-fg-subtle">{t("walletNote", { count: c.walletHolders })}</p>
                        </div>
                        <div className="mt-3 flex items-center justify-between text-xs">
                            <span className="text-fg-muted">{t("cash.receivables")}</span>
                            <span className="font-semibold text-fg tabular">{money(c.receivables)}</span>
                        </div>
                    </div>
                </Card>
                <ChartCard
                    className="lg:col-span-2"
                    icon={Activity}
                    title={t("cashFlowChart")}
                    subtitle={t("cashFlowChartHint")}
                    series={[
                        { key: "moneyIn", label: t("cash.moneyIn"), color: "var(--viz-3)" },
                        { key: "moneyOut", label: t("cash.moneyOut"), color: "var(--viz-2)" },
                    ]}
                    empty={!d.series.some((r) => r.moneyIn || r.moneyOut)}
                >
                    {({ series, height }) => <BarChart data={d.series.map((r, i) => ({ x: d.range.buckets[i], ...r }))} x="x" series={series} format={money} formatX={axis} height={height} caption={t("cashFlowChart")} />}
                </ChartCard>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
                <Card className="tech-lift p-5">
                    <h3 className="mb-4 flex items-center gap-2 font-semibold text-fg">
                        <ArrowDownRight className="size-4 text-success" aria-hidden />
                        {t("whereFrom")}
                    </h3>
                    <BarList items={inflow.map((x, i) => ({ id: x.id, label: t(`cash.${x.id}`), value: x.value, color: ["var(--viz-3)", "var(--viz-1)", "var(--viz-6)"][i] }))} format={money} />
                </Card>
                <Card className="tech-lift p-5">
                    <h3 className="mb-4 flex items-center gap-2 font-semibold text-fg">
                        <ArrowUpRight className="size-4 text-danger" aria-hidden />
                        {t("whereTo")}
                    </h3>
                    <BarList items={outflow.map((x, i) => ({ id: x.id, label: t(`cash.${x.id}`), value: x.value, color: ["var(--viz-2)", "var(--viz-4)", "var(--viz-5)", "var(--viz-1)"][i] }))} format={money} />
                </Card>
            </div>
        </Section>
    );
}

/* ─── 8b. Safekeeping funds — held for other people, never business money ──────────── */

function SafekeepingSection({ d }) {
    const t = useT();
    const money = useMoney();
    const s = d.safekeeping;
    const tiles = [
        { key: "liability", value: s.liability, icon: Landmark, tone: "brand" },
        { key: "held", value: s.held, icon: Wallet, tone: "success" },
        { key: "used", value: s.used, icon: ShoppingBag, tone: "warning", hint: t("sk.openUses", { count: s.openUses }) },
        { key: "repayOutstanding", value: s.used, icon: HandCoins, tone: s.used > 0 ? "danger" : "neutral" },
        { key: "withdrawals", value: s.withdrawals, icon: ArrowUpRight, tone: "info" },
        { key: "transfers", value: s.transfers, icon: Send, tone: "purple" },
    ];
    return (
        <Section
            id="safekeeping"
            icon={Landmark}
            tone="info"
            title={t("section.safekeeping")}
            subtitle={t("skHint")}
            actions={
                <Button size="sm" variant="secondary" to="/safekeeping" rightIcon={ArrowRight} className="print:hidden">
                    {t("sk.open")}
                </Button>
            }
        >
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                {tiles.map((x) => (
                    <Stat key={x.key} label={t(`sk.${x.key}`)} value={money(x.value)} hint={x.hint} icon={x.icon} tone={x.tone} to="/safekeeping" />
                ))}
            </div>
        </Section>
    );
}

/* ─── 9. Insights ────────────────────────────────────────────────────────────────────────────── */

const INSIGHT_ICON = { success: TrendingUp, warning: AlertTriangle, danger: AlertTriangle, info: Lightbulb };

function useInsightText() {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    const weekday = useMemo(() => new Intl.DateTimeFormat(fmt.locale, { weekday: "long" }), [fmt.locale]);
    return (id, p) => {
        const params = { ...p };
        for (const k of ["amount", "from", "to"]) if (typeof p[k] === "number") params[k] = money(p[k]);
        if (typeof p.pct === "number") params.pct = fmt.number(p.pct, { maximumFractionDigits: 1 });
        if (typeof p.now === "number") params.now = fmt.number(p.now, { maximumFractionDigits: 1 });
        if (typeof p.before === "number") params.before = fmt.number(p.before, { maximumFractionDigits: 1 });
        if (typeof p.day === "number") params.day = weekday.format(new Date(2026, 0, 4 + p.day));
        if (p.date) params.date = fmt.date(p.date);
        if (id.endsWith("Swing") && p.pct > 0) params.pct = `+${params.pct}`;
        if (id === "insight.restock") return p.out && p.low ? t(id, params) : p.out ? t("insight.restockOut", { count: p.out }) : t("insight.restockLow", { count: p.low });
        return t(id === "alert.upcoming" && p.amount == null ? "alert.upcomingAny" : id, params);
    };
}

function InsightsSection({ d }) {
    const t = useT();
    const text = useInsightText();
    return (
        <Section id="insights" icon={Lightbulb} tone="warning" title={t("section.insights")} subtitle={t("insightsHint")}>
            {!d.insights.length ? (
                <Card>
                    <EmptyState compact icon={Lightbulb} title={t("noInsights")} description={t("noInsightsHint")} />
                </Card>
            ) : (
                <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {d.insights.map((i, n) => {
                        const Icon = INSIGHT_ICON[i.tone] ?? Info;
                        return (
                            <motion.li key={`${i.id}-${n}`} initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: n * 0.05, duration: 0.45 }}>
                                <div className={cn(`tone-${i.tone}`, "group relative flex h-full items-start gap-3 overflow-hidden rounded-2xl border border-line bg-surface p-4 transition hover:-translate-y-0.5 hover:shadow-pop")}>
                                    <span className="absolute inset-y-0 left-0 w-1 bg-[linear-gradient(180deg,var(--tone),var(--tone-2))]" aria-hidden />
                                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white">
                                        <Icon className="size-4" aria-hidden />
                                    </span>
                                    <p className="text-sm leading-relaxed text-fg">{text(`insight.${i.id}`, i.params)}</p>
                                </div>
                            </motion.li>
                        );
                    })}
                </ul>
            )}
        </Section>
    );
}

/* ─── 10. Activity ───────────────────────────────────────────────────────────────────────────── */

const KIND = {
    sale: { icon: ShoppingCart, tone: "accent", group: "sales" },
    payment: { icon: HandCoins, tone: "success", group: "money" },
    debtPayment: { icon: HandCoins, tone: "success", group: "money" },
    deposit: { icon: Wallet, tone: "purple", group: "money" },
    purchase: { icon: ShoppingBag, tone: "purple", group: "stock" },
    supplierPayment: { icon: Truck, tone: "warning", group: "money" },
    stockIn: { icon: PackagePlus, tone: "info", group: "stock" },
    stockAdjust: { icon: SlidersHorizontal, tone: "warning", group: "stock" },
    customer: { icon: UserPlus, tone: "info", group: "people" },
    product: { icon: PackageCheck, tone: "neutral", group: "stock" },
    expense: { icon: Receipt, tone: "danger", group: "money" },
    admin: { icon: ShieldCheck, tone: "neutral", group: "people" },
};

const DOC_KINDS = new Set(["sale", "payment", "debtPayment", "deposit", "purchase", "supplierPayment", "expense"]);

function ActivitySection({ d }) {
    const t = useT();
    const { t: tt } = useTranslation();
    const money = useMoney();
    const fmt = useFormat();
    const [group, setGroup] = useState("all");
    const list = d.activity.filter((a) => group === "all" || KIND[a.kind]?.group === group);
    const statusTone = { pending: "warning", reversed: "danger", voided: "danger", failed: "danger", deleted: "danger", unpaid: "danger", partial: "warning", paid: "success", in: "success", out: "warning" };
    return (
        <Section id="activity" icon={Activity} tone="accent" title={t("section.activity")} subtitle={t("activityHint")}>
            <Card className="overflow-hidden">
                <div className="border-b border-line px-4 py-3">
                    <Segmented
                        size="sm"
                        label={t("section.activity")}
                        value={group}
                        onChange={setGroup}
                        options={["all", "sales", "money", "stock", "people"].map((g) => ({ value: g, label: t(`actGroup.${g}`) }))}
                    />
                </div>
                {!list.length ? (
                    <EmptyState compact icon={Activity} title={t("noActivity")} />
                ) : (
                    <ol className="relative px-4 py-3">
                        <span className="absolute top-5 bottom-5 left-[35px] w-px bg-[linear-gradient(180deg,var(--brand-cyan),var(--brand-violet),transparent)] opacity-50" aria-hidden />
                        <AnimatePresence initial={false}>
                            {list.map((a, i) => {
                                const k = KIND[a.kind] ?? KIND.product;
                                const Icon = k.icon;
                                return (
                                    <motion.li key={a.id} layout initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ delay: Math.min(i * 0.03, 0.3) }}>
                                        <Link to={a.to} data-no-underline className="group relative flex items-start gap-3 rounded-xl px-1.5 py-2 transition-colors hover:bg-surface-2/70">
                                            <span className={cn(`tone-${k.tone}`, "relative z-[1] grid size-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white shadow-[0_6px_14px_-8px_var(--tone-2)] ring-4 ring-surface")}>
                                                <Icon className="size-4" aria-hidden />
                                            </span>
                                            <span className="min-w-0 flex-1">
                                                <span className="flex flex-wrap items-center gap-x-2 text-sm">
                                                    <span className="font-medium text-fg">{t(`act.${a.kind}`)}</span>
                                                    <span className={cn("text-xs text-fg-muted", DOC_KINDS.has(a.kind) && "font-mono")}>{a.kind === "admin" ? translateServer(a.title) : a.title}</span>
                                                    {a.status && a.status !== "ok" && statusTone[a.status] && <Badge tone={statusTone[a.status]}>{t(`actStatus.${a.status}`, { defaultValue: a.status })}</Badge>}
                                                </span>
                                                <span className="block truncate text-xs text-fg-muted">
                                                    {[a.who, a.method && tt(`sales.methods.${a.method}`, { defaultValue: a.method }), a.by && t("by", { name: a.by })].filter(Boolean).join(" · ")}
                                                </span>
                                            </span>
                                            <span className="shrink-0 text-right">
                                                {a.amount !== undefined && <span className="block text-sm font-semibold text-fg tabular">{money(a.amount)}</span>}
                                                <span className="block text-[11px] text-fg-subtle" title={fmt.dateTime(a.at)}>
                                                    {fmt.relative(a.at)}
                                                </span>
                                            </span>
                                        </Link>
                                    </motion.li>
                                );
                            })}
                        </AnimatePresence>
                    </ol>
                )}
            </Card>
        </Section>
    );
}

/* ─── 11. Alerts ─────────────────────────────────────────────────────────────────────────────── */

const SEVERITY = { danger: { icon: AlertTriangle, tone: "danger" }, warning: { icon: AlertTriangle, tone: "warning" }, info: { icon: Info, tone: "info" } };

function AlertsSection({ d }) {
    const t = useT();
    const text = useInsightText();
    const fmt = useFormat();
    const { markRead } = useNotifications();
    const [read, setRead] = useStored("dash.readAlerts", []);
    const [showRead, setShowRead] = useState(false);
    const { data: notes, reload } = useApiQuery(`/notifications${qs({ filter: "unread", limit: 5 })}`, { staleMs: 30_000 });
    const sig = (a) => `${a.id}|${JSON.stringify(a.params)}`; // a changed figure makes the alert unread again
    const computed = d.alerts.map((a) => ({ ...a, key: sig(a), isRead: read.includes(sig(a)) }));
    const visible = computed.filter((a) => showRead || !a.isRead);
    const unreadNotes = notes?.items ?? [];
    const readCount = computed.filter((a) => a.isRead).length;
    const markAll = async () => {
        setRead((r) => [...new Set([...r, ...computed.map((a) => a.key)])].slice(-200));
        await Promise.all(unreadNotes.map((n) => markRead(n, true).catch(() => {})));
        reload();
    };
    return (
        <Section
            id="alerts"
            icon={Bell}
            tone="danger"
            title={t("section.alerts")}
            subtitle={t("alertsHint")}
            actions={
                <div className="flex items-center gap-1.5 print:hidden">
                    {readCount > 0 && (
                        <Button size="sm" variant="ghost" leftIcon={showRead ? BellOff : Eye} onClick={() => setShowRead((v) => !v)}>
                            {showRead ? t("hideRead") : t("showRead", { count: readCount })}
                        </Button>
                    )}
                    {(computed.some((a) => !a.isRead) || unreadNotes.length > 0) && (
                        <Button size="sm" variant="secondary" leftIcon={CheckCheck} onClick={markAll}>
                            {t("markAllRead")}
                        </Button>
                    )}
                </div>
            }
        >
            <Card className="overflow-hidden">
                {!visible.length && !unreadNotes.length ? (
                    <EmptyState compact icon={ShieldCheck} title={t("noAlerts")} description={t("noAlertsHint")} />
                ) : (
                    <ul className="divide-y divide-line">
                        <AnimatePresence initial={false}>
                            {visible.map((a) => {
                                const sv = SEVERITY[a.severity] ?? SEVERITY.info;
                                const Icon = sv.icon;
                                return (
                                    <motion.li key={a.key} layout initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: a.isRead ? 0.55 : 1, y: 0, scale: 1 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.3 }}>
                                        <div className={cn(`tone-${sv.tone}`, "flex items-start gap-3 px-4 py-3")}>
                                            <span className="relative mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-[color-mix(in_oklch,var(--tone)_16%,transparent)] text-[var(--tone-2)]">
                                                <Icon className="size-4" aria-hidden />
                                                {!a.isRead && a.severity === "danger" && <span className="absolute -top-0.5 -right-0.5 size-2.5 animate-ping-soft rounded-full bg-danger" aria-hidden />}
                                            </span>
                                            <div className="min-w-0 flex-1">
                                                <p className="text-sm text-fg">{text(`alert.${a.id}`, a.params)}</p>
                                                <div className="mt-1.5 flex flex-wrap gap-1.5 print:hidden">
                                                    <Button size="xs" variant="secondary" to={a.to} rightIcon={ArrowRight}>
                                                        {t("open")}
                                                    </Button>
                                                    <Button size="xs" variant="ghost" leftIcon={a.isRead ? Bell : Check} onClick={() => setRead((r) => (a.isRead ? r.filter((x) => x !== a.key) : [...r, a.key].slice(-200)))}>
                                                        {a.isRead ? t("markUnread") : t("markRead")}
                                                    </Button>
                                                </div>
                                            </div>
                                            <Badge tone={sv.tone}>{t(`severity.${a.severity}`)}</Badge>
                                        </div>
                                    </motion.li>
                                );
                            })}
                            {unreadNotes.map((n) => (
                                <motion.li key={n.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}>
                                    <div className="tone-accent flex items-start gap-3 px-4 py-3">
                                        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-ink">
                                            <Bell className="size-4" aria-hidden />
                                        </span>
                                        <div className="min-w-0 flex-1">
                                            <p className="text-sm font-medium text-fg">{translateServer(n.title)}</p>
                                            {n.body && <p className="text-xs text-fg-muted">{translateServer(n.body)}</p>}
                                            <div className="mt-1.5 flex flex-wrap gap-1.5 print:hidden">
                                                {n.link && (
                                                    <Button size="xs" variant="secondary" to={n.link} rightIcon={ArrowRight}>
                                                        {t("open")}
                                                    </Button>
                                                )}
                                                <Button size="xs" variant="ghost" leftIcon={Check} onClick={() => markRead(n, true).then(reload)}>
                                                    {t("markRead")}
                                                </Button>
                                            </div>
                                        </div>
                                        <span className="shrink-0 text-[11px] text-fg-subtle">{fmt.relative(n.createdAt)}</span>
                                    </div>
                                </motion.li>
                            ))}
                        </AnimatePresence>
                    </ul>
                )}
            </Card>
        </Section>
    );
}
