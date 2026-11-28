import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Activity, Hourglass, Trophy } from "lucide-react";
import { qs } from "../../lib/api.js";
import { useApiQuery } from "../../hooks/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { BarList, Card, CardBody, CardHeader, ChartLegend, EmptyState, Segmented, Skeleton, TrendChart } from "../../components/ui/index.js";
import { useMoney, useT } from "./shared.js";

/**
 * Animated insights on the Customers dashboard: sales vs money received over time, what customers
 * owe by how late it is, and who owes the most. Needs customers:debts (checked by the caller and server).
 */
export function CustomerInsights() {
    const t = useT();
    const navigate = useNavigate();
    const fmt = useFormat();
    const money = useMoney();
    const [days, setDays] = useState("30");
    const { data: trend } = useApiQuery(`/finance/trend${qs({ days })}`, { staleMs: 30_000 });
    const { data: aging } = useApiQuery("/finance/aging", { staleMs: 30_000 });
    const { data: top } = useApiQuery(`/finance/top-debtors${qs({ limit: 6 })}`, { staleMs: 30_000 });

    const series = [
        { key: "sales", label: t("insights.sales"), color: "var(--chart-1)", area: true },
        { key: "received", label: t("insights.received"), color: "var(--chart-2)" },
        { key: "credit", label: t("insights.credit"), color: "var(--chart-3)", dashed: true },
    ];
    const items = trend?.items ?? [];
    const totals = Object.fromEntries(series.map((s) => [s.key, money(items.reduce((sum, d) => sum + (d[s.key] ?? 0), 0))]));
    const dayLabel = (d, long) => (long ? fmt.date(`${d}T12:00:00`) : fmt.dayShort(`${d}T12:00:00Z`));
    // Later = darker: one hue (the debt colour), stepped light → dark; "not yet due" stays neutral.
    const AGE_COLOR = { notDue: "var(--fg-subtle)", d30: "color-mix(in oklab, var(--chart-3) 55%, var(--surface))", d60: "color-mix(in oklab, var(--chart-3) 75%, var(--surface))", d90: "var(--chart-3)", d90plus: "color-mix(in oklab, var(--chart-3) 75%, black)" };

    return (
        <div className="mb-6 grid gap-6 xl:grid-cols-3">
            <Card className="flex min-w-0 flex-col xl:col-span-2 xl:row-span-2">
                <CardHeader
                    icon={Activity}
                    title={t("insights.trendTitle")}
                    description={t("insights.trendHint")}
                />
                <CardBody className="flex flex-1 flex-col gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ChartLegend series={series} values={trend ? totals : undefined} />
                        <Segmented label={t("insights.period")} size="sm" value={days} onChange={setDays} options={["7", "30", "90"].map((v) => ({ value: v, label: t("insights.days", { count: Number(v) }) }))} />
                    </div>
                    {!trend ? <Skeleton className="h-60" /> : <div className="min-h-64 flex-1">
                            <TrendChart data={items} x="day" series={series} format={money} formatX={dayLabel} fill caption={t("insights.trendTitle")} />
                        </div>}
                </CardBody>
            </Card>

            <Card>
                <CardHeader icon={Hourglass} title={t("insights.agingTitle")} description={t("insights.agingHint")} />
                <CardBody>
                    {!aging ? (
                        <Skeleton className="h-40" />
                    ) : (
                        <BarList
                            items={aging.items.map((a) => ({ id: a.bucket, label: t(`insights.age.${a.bucket}`), sub: a.invoices ? t("insights.invoices", { count: a.invoices }) : undefined, value: a.amount, color: AGE_COLOR[a.bucket] }))}
                            format={money}
                        />
                    )}
                </CardBody>
            </Card>

            <Card>
                <CardHeader icon={Trophy} title={t("insights.topTitle")} description={t("insights.topHint")} />
                <CardBody>
                    {!top ? (
                        <Skeleton className="h-40" />
                    ) : (
                        <BarList
                            items={top.items.map((c) => ({ id: c.id, label: c.name, sub: c.overdueInvoices ? t("insights.overdue", { count: c.overdueInvoices }) : undefined, value: c.debt, onClick: () => navigate(`/customers/${c.id}`) }))}
                            format={money}
                            color="var(--chart-3)"
                            empty={<EmptyState compact title={t("insights.noDebt")} />}
                        />
                    )}
                </CardBody>
            </Card>
        </div>
    );
}
