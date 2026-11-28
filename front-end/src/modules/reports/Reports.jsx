/**
 * Profit & business reports page: profit, monthly summary and stock value tabs.
 */
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BarChart3, Boxes, CalendarRange, Download, Printer, TrendingUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { qs } from "../../lib/api.js";
import { useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Button, Card, CardHeader, EmptyState, ErrorState, Input, Segmented, Skeleton, Table, TabPanel, Tabs } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { StatCard } from "../products/components.jsx";
import { useMoney } from "../products/shared.js";
import { downloadCsv, presetRange } from "../sales/shared.js";

const useT = () => {
    const { t } = useTranslation();
    return (key, opts) => t(`reports.${key}`, opts);
};
const pct = (v) => `${Number(v ?? 0).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;

export default function BusinessReports() {
    const t = useT();
    useDocumentTitle(t("title"));
    const { can } = useAuth();
    const [params, setParams] = useSearchParams();
    const tabs = [
        ...(can("reports:profit") ? [{ value: "profit", label: t("tabs.profit"), icon: TrendingUp }, { value: "monthly", label: t("tabs.monthly"), icon: CalendarRange }] : []),
        ...(can("reports:stock") ? [{ value: "stock", label: t("tabs.stock"), icon: Boxes }] : []),
    ];
    const tab = tabs.some((x) => x.value === params.get("tab")) ? params.get("tab") : tabs[0]?.value;
    return (
        <div>
            <PageHeader
                eyebrow={t("eyebrow")}
                title={t("title")}
                description={t("subtitle")}
                actions={
                    <Button variant="secondary" leftIcon={Printer} onClick={() => window.print()} className="print:hidden">
                        {t("print")}
                    </Button>
                }
            />
            <Tabs items={tabs} value={tab} onChange={(v) => setParams({ tab: v }, { replace: true })} idBase="reports" label={t("title")} className="mb-4 print:hidden" />
            <TabPanel idBase="reports" value={tab}>
                {tab === "profit" && <ProfitTab />}
                {tab === "monthly" && <MonthlyTab />}
                {tab === "stock" && <StockTab />}
            </TabPanel>
        </div>
    );
}

/* ─── Profit ────────────────────────────────────────────────────────────────── */

function ProfitTab() {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    const [preset, setPreset] = useState("month");
    const [range, setRange] = useState(() => presetRange("month"));
    const [productSort, setProductSort] = useState("profit");
    const { data, error, reload, fetching } = useApiQuery(`/reports/profit${qs(range)}`, { staleMs: 10_000 });
    const choose = (p) => {
        setPreset(p);
        if (p !== "custom") setRange(presetRange(p));
    };
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    const s = data?.summary;
    const products = data ? [...data.byProduct].sort((a, b) => (productSort === "quantity" ? b.quantity - a.quantity : productSort === "revenue" ? b.revenue - a.revenue : b.grossProfit - a.grossProfit)) : [];
    const maxDay = Math.max(1, ...(data?.byDay ?? []).map((d) => d.revenue));
    const exportProducts = () =>
        downloadCsv(`profit-by-product-${range.from || "all"}-${range.to || "all"}.csv`, [t("product"), t("quantity"), t("revenue"), t("cost"), t("grossProfit"), t("margin")], products.map((p) => [p.productName, `${p.quantity} ${p.unit}`, p.revenue, p.cost, p.grossProfit, p.margin]));

    return (
        <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center print:hidden">
                <Segmented
                    label={t("period")}
                    size="sm"
                    value={preset}
                    onChange={choose}
                    options={[
                        { value: "today", label: t("today") },
                        { value: "week", label: t("week") },
                        { value: "month", label: t("month") },
                        { value: "all", label: t("allTime") },
                        { value: "custom", label: t("custom") },
                    ]}
                />
                {preset === "custom" && (
                    <div className="flex gap-2">
                        <Input type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} className="h-9 w-40!" aria-label={t("from")} />
                        <Input type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} className="h-9 w-40!" aria-label={t("to")} />
                    </div>
                )}
            </div>
            <p className="hidden text-sm text-fg-muted print:block">{range.from || range.to ? `${range.from || "…"} → ${range.to || "…"}` : t("allTime")}</p>
            {!data ? (
                <Skeleton className="h-96" />
            ) : (
                <div className={cn("space-y-6", fetching && "opacity-70")}>
                    <div className="fit-stats gap-3">
                        <StatCard icon={BarChart3} tone="accent" label={t("revenue")} value={money(s.revenue)} hint={t("salesCount", { count: s.salesCount })} />
                        <StatCard icon={Boxes} label={t("cost")} value={money(s.costOfGoods)} />
                        <StatCard icon={TrendingUp} tone={s.grossProfit >= 0 ? "success" : "danger"} label={t("grossProfit")} value={money(s.grossProfit)} hint={`${t("margin")}: ${pct(s.grossMargin)}`} />
                        <StatCard icon={TrendingUp} tone={s.netProfit >= 0 ? "success" : "danger"} label={t("netProfit")} value={money(s.netProfit)} hint={`${t("expenses")}: ${money(s.expenses)}`} />
                    </div>
                    <Card>
                        <CardHeader icon={TrendingUp} title={t("statement")} />
                        <dl className="space-y-2 p-5 text-sm">
                            <Line label={t("grossSales")} value={money(s.grossSales + s.discounts)} />
                            <Line label={t("discounts")} value={`− ${money(s.discounts)}`} muted />
                            <Line label={t("returns")} value={`− ${money(s.returns)}`} muted />
                            <Line label={t("revenue")} value={money(s.revenue)} strong />
                            <Line label={t("cost")} value={`− ${money(s.costOfGoods)}`} muted />
                            <Line label={t("grossProfit")} value={money(s.grossProfit)} strong />
                            <Line label={t("expenses")} value={`− ${money(s.expenses)}`} muted />
                            <Line label={t("netProfit")} value={money(s.netProfit)} strong big tone={s.netProfit >= 0 ? "text-success" : "text-danger"} />
                        </dl>
                    </Card>

                    <div className="grid gap-6 xl:grid-cols-2">
                        <Card>
                            <CardHeader icon={CalendarRange} title={t("byDay")} />
                            {data.byDay.length ? (
                                <ul className="max-h-96 divide-y divide-line overflow-y-auto">
                                    {[...data.byDay].reverse().map((d) => (
                                        <li key={d.day} className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-3 px-5 py-2 text-sm">
                                            <span className="text-fg-muted">{fmt.date(`${d.day}T12:00:00`)}</span>
                                            <span className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                                                <span className="block h-full rounded-full bg-accent" style={{ width: `${(d.revenue / maxDay) * 100}%` }} />
                                            </span>
                                            <span className="text-right tabular">
                                                {money(d.revenue)} <span className={cn("block text-xs", d.grossProfit >= 0 ? "text-success" : "text-danger")}>{money(d.grossProfit)}</span>
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <EmptyState compact icon={CalendarRange} title={t("noSales")} />
                            )}
                        </Card>
                        <div className="space-y-6">
                            <Card>
                                <CardHeader title={t("byEmployee")} />
                                <Table
                                    caption={t("byEmployee")}
                                    columns={[
                                        { key: "n", header: t("employee"), render: (e) => e.name },
                                        { key: "c", header: t("sales"), className: "text-right", render: (e) => e.count },
                                        { key: "r", header: t("revenue"), className: "text-right", render: (e) => <span className="tabular">{money(e.revenue)}</span> },
                                        { key: "p", header: t("grossProfit"), className: "text-right", render: (e) => <span className="tabular text-success">{money(e.grossProfit)}</span> },
                                    ]}
                                    rows={data.byEmployee}
                                    empty={<EmptyState compact title={t("noSales")} />}
                                />
                            </Card>
                            <Card>
                                <CardHeader title={t("expensesByCategory")} />
                                {data.expensesByCategory.length ? (
                                    <dl className="space-y-1.5 p-5 text-sm">
                                        {data.expensesByCategory.map((c) => (
                                            <Line key={c.category} label={c.category} value={money(c.total)} />
                                        ))}
                                    </dl>
                                ) : (
                                    <EmptyState compact title={t("noExpenses")} />
                                )}
                            </Card>
                        </div>
                    </div>

                    <Card>
                        <CardHeader
                            icon={Boxes}
                            title={t("byProduct")}
                            action={
                                <div className="flex items-center gap-2 print:hidden">
                                    <Segmented
                                        label={t("sortBy")}
                                        size="sm"
                                        value={productSort}
                                        onChange={setProductSort}
                                        options={[
                                            { value: "profit", label: t("mostProfit") },
                                            { value: "quantity", label: t("bestSellers") },
                                            { value: "revenue", label: t("revenue") },
                                        ]}
                                    />
                                    <Button size="sm" variant="secondary" leftIcon={Download} onClick={exportProducts}>
                                        CSV
                                    </Button>
                                </div>
                            }
                        />
                        <Table
                            caption={t("byProduct")}
                            columns={[
                                { key: "n", header: t("product"), render: (p) => <span className="font-medium text-fg">{p.productName}</span> },
                                { key: "q", header: t("quantity"), className: "text-right", render: (p) => `${p.quantity} ${p.unit}` },
                                { key: "r", header: t("revenue"), className: "text-right", render: (p) => <span className="tabular">{money(p.revenue)}</span> },
                                { key: "c", header: t("cost"), hideBelow: "md", className: "text-right", render: (p) => <span className="tabular">{money(p.cost)}</span> },
                                { key: "g", header: t("grossProfit"), className: "text-right", render: (p) => <span className={cn("font-semibold tabular", p.grossProfit >= 0 ? "text-success" : "text-danger")}>{money(p.grossProfit)}</span> },
                                { key: "m", header: t("margin"), hideBelow: "sm", className: "text-right", render: (p) => pct(p.margin) },
                            ]}
                            rows={products.slice(0, 100)}
                            empty={<EmptyState compact icon={Boxes} title={t("noSales")} />}
                        />
                    </Card>

                    <Card>
                        <CardHeader icon={Boxes} title={t("byUnit")} description={t("byUnitHint")} />
                        <Table
                            caption={t("byUnit")}
                            columns={[
                                { key: "n", header: t("product"), render: (u) => <span className="font-medium text-fg">{u.productName}</span> },
                                { key: "u", header: t("unit"), render: (u) => u.unit },
                                { key: "q", header: t("quantity"), className: "text-right", render: (u) => <span className="tabular">{u.quantity}</span> },
                                { key: "r", header: t("revenue"), className: "text-right", render: (u) => <span className="tabular">{money(u.revenue)}</span> },
                                { key: "c", header: t("cost"), hideBelow: "md", className: "text-right", render: (u) => <span className="tabular">{money(u.cost)}</span> },
                                { key: "g", header: t("grossProfit"), className: "text-right", render: (u) => <span className={cn("font-semibold tabular", u.grossProfit >= 0 ? "text-success" : "text-danger")}>{money(u.grossProfit)}</span> },
                                { key: "p", header: t("profitPerUnit"), hideBelow: "sm", className: "text-right", render: (u) => <span className="tabular">{money(u.profitPerUnit)}</span> },
                            ]}
                            rows={(data.byUnit ?? []).slice(0, 200)}
                            empty={<EmptyState compact icon={Boxes} title={t("noSales")} />}
                        />
                    </Card>
                </div>
            )}
        </div>
    );
}

const Line = ({ label, value, strong, big, muted, tone }) => (
    <div className={cn("flex justify-between gap-3", strong && "border-t border-line pt-2 font-semibold text-fg", big && "text-lg")}>
        <dt className={cn(muted && "text-fg-muted")}>{label}</dt>
        <dd className={cn("tabular", muted && "text-fg-muted", tone)}>{value}</dd>
    </div>
);

/* ─── Monthly ───────────────────────────────────────────────────────────────── */

function MonthlyTab() {
    const t = useT();
    const money = useMoney();
    const { i18n } = useTranslation();
    const [months, setMonths] = useState("12");
    const { data, error, reload } = useApiQuery(`/reports/monthly${qs({ months })}`, { staleMs: 30_000 });
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!data) return <Skeleton className="h-96" />;
    const label = (key) => new Date(`${key}-01T12:00:00`).toLocaleDateString(i18n.language, { month: "long", year: "numeric" });
    const rows = [...data.items].reverse().map((r) => ({ ...r, id: r.month }));
    const total = data.items.reduce((a, r) => ({ revenue: a.revenue + r.revenue, grossProfit: a.grossProfit + r.grossProfit, expenses: a.expenses + r.expenses, netProfit: a.netProfit + r.netProfit }), { revenue: 0, grossProfit: 0, expenses: 0, netProfit: 0 });
    const exportCsv = () => downloadCsv(`monthly-summary.csv`, [t("monthCol"), t("sales"), t("revenue"), t("cost"), t("grossProfit"), t("expenses"), t("netProfit"), t("purchases")], data.items.map((r) => [r.month, r.salesCount, r.revenue, r.costOfGoods, r.grossProfit, r.expenses, r.netProfit, r.purchases]));
    return (
        <Card>
            <CardHeader
                icon={CalendarRange}
                title={t("tabs.monthly")}
                action={
                    <div className="flex items-center gap-2 print:hidden">
                        <Segmented label={t("period")} size="sm" value={months} onChange={setMonths} options={["6", "12", "24"].map((v) => ({ value: v, label: t("months", { count: Number(v) }) }))} />
                        <Button size="sm" variant="secondary" leftIcon={Download} onClick={exportCsv}>
                            CSV
                        </Button>
                    </div>
                }
            />
            <div className="fit-stats gap-3 border-b border-line p-4">
                <Mini label={t("revenue")} value={money(total.revenue)} />
                <Mini label={t("grossProfit")} value={money(total.grossProfit)} />
                <Mini label={t("expenses")} value={money(total.expenses)} />
                <Mini label={t("netProfit")} value={money(total.netProfit)} tone={total.netProfit >= 0 ? "text-success" : "text-danger"} />
            </div>
            <Table
                caption={t("tabs.monthly")}
                columns={[
                    { key: "m", header: t("monthCol"), render: (r) => <span className="font-medium text-fg capitalize">{label(r.month)}</span> },
                    { key: "s", header: t("sales"), hideBelow: "md", className: "text-right", render: (r) => r.salesCount },
                    { key: "r", header: t("revenue"), className: "text-right", render: (r) => <span className="tabular">{money(r.revenue)}</span> },
                    { key: "g", header: t("grossProfit"), hideBelow: "sm", className: "text-right", render: (r) => <span className="tabular">{money(r.grossProfit)}</span> },
                    { key: "e", header: t("expenses"), hideBelow: "sm", className: "text-right", render: (r) => <span className="tabular text-danger">{money(r.expenses)}</span> },
                    { key: "n", header: t("netProfit"), className: "text-right", render: (r) => <span className={cn("font-semibold tabular", r.netProfit >= 0 ? "text-success" : "text-danger")}>{money(r.netProfit)}</span> },
                    { key: "p", header: t("purchases"), hideBelow: "lg", className: "text-right", render: (r) => <span className="tabular text-fg-muted">{money(r.purchases)}</span> },
                ]}
                rows={rows}
            />
        </Card>
    );
}

const Mini = ({ label, value, tone }) => (
    <div>
        <p className="text-xs text-fg-subtle uppercase">{label}</p>
        <p className={cn("text-lg font-bold tabular", tone ?? "text-fg")}>{value}</p>
    </div>
);

/* ─── Stock value ───────────────────────────────────────────────────────────── */

function StockTab() {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    const [days, setDays] = useState("30");
    const { data, error, reload } = useApiQuery(`/reports/stock${qs({ days })}`, { staleMs: 30_000 });
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!data) return <Skeleton className="h-96" />;
    const s = data.summary;
    const cols = [
        { key: "n", header: t("product"), render: (p) => <span className="font-medium text-fg">{p.productName}</span> },
        { key: "q", header: t("inStock"), className: "text-right", render: (p) => `${p.quantity} ${p.unit}` },
        { key: "v", header: t("costValue"), className: "text-right", render: (p) => <span className="tabular">{money(p.costValue)}</span> },
        { key: "s", header: t("soldInDays", { count: data.days }), className: "text-right", render: (p) => p.soldInPeriod },
        { key: "l", header: t("lastSale"), hideBelow: "md", render: (p) => (p.lastSale ? fmt.date(p.lastSale) : t("never")) },
    ];
    return (
        <div className="space-y-6">
            <div className="fit-stats gap-3">
                <StatCard icon={Boxes} tone="accent" label={t("costValue")} value={money(s.costValue)} hint={t("productsInStock", { count: s.inStock })} />
                <StatCard icon={BarChart3} label={t("saleValue")} value={money(s.saleValue)} />
                <StatCard icon={TrendingUp} tone="success" label={t("potentialProfit")} value={money(s.potentialProfit)} />
                <StatCard icon={Boxes} tone={s.outOfStock ? "danger" : "neutral"} label={t("outOfStock")} value={s.outOfStock} hint={t("lowStock", { count: s.lowStock })} />
            </div>
            <Card>
                <CardHeader
                    title={t("slowSellers")}
                    description={t("slowSellersHint", { count: data.days })}
                    action={<Segmented label={t("period")} size="sm" value={days} onChange={setDays} options={["30", "60", "90"].map((v) => ({ value: v, label: t("daysShort", { count: Number(v) }) }))} className="print:hidden" />}
                />
                <Table caption={t("slowSellers")} columns={cols} rows={data.slowSellers} empty={<EmptyState compact icon={Boxes} title={t("noStock")} />} />
            </Card>
            <Card>
                <CardHeader title={t("topValue")} description={t("topValueHint")} />
                <Table caption={t("topValue")} columns={cols} rows={data.topValue} empty={<EmptyState compact icon={Boxes} title={t("noStock")} />} />
            </Card>
        </div>
    );
}
