import { useState } from "react";
import { qs } from "../../lib/api.js";
import { useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { Card, CardBody, ErrorState, Input, Skeleton } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { DocumentHeader, PrintBar } from "../sales/components.jsx";
import { isoDay, useMoney, useT } from "./shared.js";

/** One day on one printable page: sales, money received by method, expenses and purchases. */
export function DailyReport() {
    const t = useT();
    useDocumentTitle(t("daily.title"));
    const money = useMoney();
    const [day, setDay] = useState(isoDay(0));
    const { data, error, reload } = useApiQuery(`/expenses/daily${qs({ day })}`, { staleMs: 5_000 });
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    return (
        <div className="mx-auto max-w-3xl">
            <PrintBar>
                <Input type="date" max={isoDay(0)} value={day} onChange={(e) => setDay(e.target.value || isoDay(0))} className="h-10 w-44!" aria-label={t("date")} />
            </PrintBar>
            {!data ? (
                <Skeleton className="h-96" />
            ) : (
                <Card className="print:border-0 print:shadow-none">
                    <CardBody className="space-y-6 p-6 sm:p-8">
                        <DocumentHeader title={t("daily.title")} number={data.day} />
                        <div className="fit-stats gap-3">
                            <Tile label={t("daily.netSales")} value={money(data.sales.net)} hint={t("daily.salesHint", { count: data.sales.count, returns: money(data.sales.returns) })} />
                            <Tile label={t("daily.receivedTotal")} value={money(data.receivedTotal)} tone="text-success" />
                            <Tile label={t("daily.expenses")} value={money(data.expenses.total)} tone="text-danger" />
                        </div>
                        <Section title={t("daily.received")}>
                            {Object.keys(data.moneyReceived).length ? (
                                Object.entries(data.moneyReceived).map(([k, v]) => <Row key={k} label={t(`methods.${k}`)} value={money(v)} />)
                            ) : (
                                <p className="text-fg-subtle">—</p>
                            )}
                        </Section>
                        <Section title={t("daily.expensesByCategory")}>
                            {data.expenses.byCategory.length ? data.expenses.byCategory.map((c) => <Row key={c.category} label={`${c.category} (${c.count})`} value={money(c.total)} />) : <p className="text-fg-subtle">—</p>}
                        </Section>
                        {(data.purchases.count > 0 || data.purchases.paidToSuppliers > 0) && (
                            <Section title={t("daily.purchases")}>
                                <Row label={t("daily.bought", { count: data.purchases.count })} value={money(data.purchases.total)} />
                                <Row label={t("daily.paidSuppliers")} value={money(data.purchases.paidToSuppliers)} />
                            </Section>
                        )}
                    </CardBody>
                </Card>
            )}
        </div>
    );
}

const Tile = ({ label, value, hint, tone }) => (
    <div className="rounded-xl border border-line p-4">
        <p className="text-xs text-fg-subtle uppercase">{label}</p>
        <p className={cn("text-xl font-bold tabular", tone ?? "text-fg")}>{value}</p>
        {hint && <p className="text-xs text-fg-muted">{hint}</p>}
    </div>
);
const Section = ({ title, children }) => (
    <div className="text-sm">
        <p className="mb-2 text-xs font-medium text-fg-subtle uppercase">{title}</p>
        <div className="space-y-1.5">{children}</div>
    </div>
);
const Row = ({ label, value }) => (
    <div className="flex justify-between gap-3">
        <span className="text-fg-muted">{label}</span>
        <span className="tabular">{value}</span>
    </div>
);
