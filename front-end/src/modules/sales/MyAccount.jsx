import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ClipboardList, FileText, ReceiptText, ShoppingBag, Store, UserRound } from "lucide-react";
import { qs } from "../../lib/api.js";
import { useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { Badge, Button, Card, CardBody, CardHeader, CountUp, EmptyState, ErrorState, Input, Skeleton, Table } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { DocumentHeader, InvoiceCard, InvoiceGrid, PrintBar, StatusBadge, CollectionBadge } from "./components.jsx";
import { StatementTable } from "./Customers.jsx";
import { useMoney, useT } from "./shared.js";
import { HeroStat, PortalHero } from "./PortalParts.jsx";

/**
 * A signed-in customer's own account: what they owe, store credit, their invoices and payments.
 * Read-only. The server only ever returns the customer record linked to this sign-in.
 */
export function MyAccount() {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const navigate = useNavigate();
    const { data, error, loading, reload } = useApiQuery("/my/account", { staleMs: 10_000 });
    if (error && !data) return error.status === 404 ? null : <ErrorState error={error} onRetry={reload} />;
    if (loading || !data) return <Skeleton className="mb-6 h-48" />;
    const c = data.customer;
    // What the store lets this customer see (Administration → Customer permissions).
    const p = data.portal ?? { balance: true, invoices: true, payments: true, statement: true, upcoming: true };
    const next = data.nextPayment;
    return (
        <div className="mb-6 space-y-6">
            <PortalHero
                tone={!p.balance ? "accent" : c.debt > 0 ? (next?.state === "overdue" ? "danger" : "warning") : "success"}
                icon={UserRound}
                eyebrow={t("my.liveBalance")}
                title={t("my.accountTitle")}
                subtitle={p.balance ? (c.debt > 0 ? t("my.oweHint") : t("my.nothingOwed")) : undefined}
                actions={
                    <>
                        {p.products && (
                            <Button leftIcon={Store} to="/my/shop">
                                {t("shop.title")}
                            </Button>
                        )}
                        {p.orders && (
                            <Button variant="secondary" leftIcon={ClipboardList} to="/my/orders">
                                {t("orders.myTitle")}
                            </Button>
                        )}
                    </>
                }
            >
                {p.balance && (
                    <div className="fit-stats stagger gap-3">
                        <HeroStat label={t("my.youOwe")} value={<CountUp value={c.debt} format={money} />} tone={c.debt > 0 ? "text-danger" : "text-success"} />
                        <HeroStat label={t("customers.storeCredit")} value={<CountUp value={c.storeCredit} format={money} />} tone="text-special" hint={t("my.creditHint")} />
                        <HeroStat label={t("profile.totalPurchases")} value={<CountUp value={c.totalPurchases} format={money} />} hint={`${c.salesCount} ${t("common.invoices").toLowerCase()}`} />
                        {p.upcoming && next ? (
                            <HeroStat label={t("debt.nextPayment")} value={next.dueDate ? fmt.date(`${next.dueDate}T12:00:00`) : t("debt.noDate")} tone={next.state === "overdue" ? "text-danger" : undefined} hint={next.expectedAmount != null ? money(next.expectedAmount) : undefined} />
                        ) : (
                            <HeroStat label={t("profile.totalPaid")} value={<CountUp value={c.totalPaid} format={money} />} tone="text-success" hint={c.lastPaymentAt ? fmt.date(c.lastPaymentAt) : undefined} />
                        )}
                    </div>
                )}
            </PortalHero>
            {p.invoices && (
                <Card>
                    <CardHeader
                        icon={FileText}
                        title={t("my.openInvoices")}
                        description={t("my.openHint")}
                        action={
                            p.statement && (
                                <Button size="sm" variant="secondary" to="/my/statement">
                                    {t("profile.statement")}
                                </Button>
                            )
                        }
                    />
                    {data.openInvoices.length ? (
                        <InvoiceGrid>
                            {data.openInvoices.map((s) => (
                                <InvoiceCard key={s.id} sale={s} showCustomer={false} onOpen={() => navigate(`/my/invoices/${s.id}`)} />
                            ))}
                        </InvoiceGrid>
                    ) : (
                        <EmptyState compact icon={FileText} title={t("my.noOpen")} />
                    )}
                </Card>
            )}
            <div className="grid gap-6 lg:grid-cols-2">
                {p.invoices && (
                    <Card>
                        <CardHeader icon={ShoppingBag} title={t("my.recent")} />
                        {data.recentSales.length ? (
                            <InvoiceGrid className="sm:grid-cols-1 xl:grid-cols-2">
                                {data.recentSales.map((s) => (
                                    <InvoiceCard key={s.id} sale={s} showCustomer={false} onOpen={() => navigate(`/my/invoices/${s.id}`)} />
                                ))}
                            </InvoiceGrid>
                        ) : (
                            <EmptyState compact icon={ShoppingBag} title={t("profile.noPurchases")} />
                        )}
                    </Card>
                )}
                {p.payments && (
                    <Card>
                        <CardHeader icon={ReceiptText} title={t("profile.payments")} />
                        <Table
                            caption={t("profile.payments")}
                            columns={[
                                { key: "rct", header: t("common.receipt"), render: (p) => <span className="font-mono text-sm">{p.receiptNumber}</span> },
                                { key: "date", header: t("common.date"), render: (p) => fmt.date(p.paidAt) },
                                { key: "amount", header: t("common.amount"), render: (p) => <span className="font-semibold text-success tabular">{money(p.amount)}</span> },
                                { key: "method", header: t("common.method"), hideBelow: "sm", render: (p) => t(`methods.${p.method}`) },
                            ]}
                            rows={data.payments}
                            empty={<EmptyState compact icon={ReceiptText} title={t("profile.noPayments")} />}
                        />
                    </Card>
                )}
            </div>
        </div>
    );
}

/** One of the customer's own invoices (printable). */
export function MyInvoice() {
    const t = useT();
    const { id } = useParams();
    const fmt = useFormat();
    const money = useMoney();
    const { data, error, reload } = useApiQuery(`/my/sales/${id}`, { staleMs: 10_000 });
    const s = data?.sale;
    useDocumentTitle(s ? s.invoiceNumber : t("invoice.title"));
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!s) return <Skeleton className="h-96" />;
    return (
        <div className="mx-auto max-w-3xl">
            <PrintBar>
                <Button variant="secondary" to="/">
                    {t("my.back")}
                </Button>
            </PrintBar>
            <Card className="print:border-0 print:shadow-none">
                <CardBody className="space-y-6 p-6 sm:p-8">
                    <DocumentHeader title={t("invoice.title")} number={s.invoiceNumber} date={s.createdAt} />
                    <div className="flex flex-wrap items-start justify-between gap-3 text-sm">
                        <p className="font-semibold text-fg">{s.customerName}</p>
                        <StatusBadge status={s.overdue ? "overdue" : s.status} />
                        <CollectionBadge collection={s.collection} />
                    </div>
                    {(() => {
                        const lines = s.items.filter((i) => !i.removed);
                        const taken = lines.filter((i) => i.taken).length;
                        return (
                            <p className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
                                <span>{t("my.takenHint")}</span>
                                <Badge tone={taken === lines.length ? "success" : taken ? "warning" : "neutral"}>{t("my.takenCount", { done: taken, total: lines.length })}</Badge>
                            </p>
                        );
                    })()}
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="border-b border-line text-left text-xs text-fg-subtle uppercase">
                                    <th className="w-16 py-2 pe-3">{t("stage.taken")}</th>
                                    <th className="py-2">{t("invoice.item")}</th>
                                    <th className="py-2 text-right">{t("invoice.qty")}</th>
                                    <th className="py-2 text-right">{t("invoice.price")}</th>
                                    <th className="py-2 text-right">{t("invoice.lineTotal")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {s.items
                                    .filter((i) => !i.removed)
                                    .map((i, n) => (
                                        <tr key={n} className={cn("border-b border-line", i.taken && "bg-success-soft/40")}>
                                            <td className="py-2 pe-3">
                                                {/* Read-only for the customer: the store ticks what was handed over. */}
                                                <span
                                                    role="img"
                                                    aria-label={i.taken ? t("my.takenYes") : t("my.takenNo")}
                                                    title={i.taken && i.takenAt ? fmt.dateTime(i.takenAt) : undefined}
                                                    className={cn("inline-flex size-6 items-center justify-center rounded-md border text-sm font-bold", i.taken ? "border-success bg-success text-white" : "border-line bg-surface text-transparent")}
                                                >
                                                    ✓
                                                </span>
                                            </td>
                                            <td className="py-2">
                                                {i.productName} <span className="text-fg-muted">· {i.levelName}</span>
                                                {i.taken && i.takenAt && <span className="block text-xs text-success">{t("my.takenOn", { date: fmt.dateTime(i.takenAt) })}</span>}
                                            </td>
                                            <td className="py-2 text-right tabular">{i.quantity}</td>
                                            <td className="py-2 text-right tabular">{money(i.unitPrice)}</td>
                                            <td className="py-2 text-right font-medium tabular">{money(i.lineTotal)}</td>
                                        </tr>
                                    ))}
                            </tbody>
                        </table>
                    </div>
                    <dl className="ml-auto w-full max-w-xs space-y-1.5 text-sm">
                        <Row label={t("invoice.total")} value={money(s.netTotal ?? s.total)} strong />
                        <Row label={t("invoice.amountPaid")} value={money(s.amountPaid)} />
                        <Row label={t("invoice.balanceDue")} value={money(s.balanceDue)} strong tone={s.balanceDue > 0 ? "text-danger" : "text-success"} />
                        {s.dueDate && s.balanceDue > 0 && <Row label={t("common.dueDate")} value={fmt.date(s.dueDate)} />}
                    </dl>
                </CardBody>
            </Card>
        </div>
    );
}

const Row = ({ label, value, strong, tone }) => (
    <div className={cn("flex justify-between gap-4", strong && "font-semibold text-fg", tone)}>
        <dt>{label}</dt>
        <dd className="tabular">{value}</dd>
    </div>
);

/** The customer's own statement (printable, with a date range). */
export function MyStatement() {
    const t = useT();
    const money = useMoney();
    const [range, setRange] = useState({ from: "", to: "" });
    const { data, error, reload } = useApiQuery(`/my/statement${qs(range)}`, { staleMs: 10_000 });
    useDocumentTitle(t("statement.title"));
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!data) return <Skeleton className="h-96" />;
    const c = data.customer;
    return (
        <div className="mx-auto max-w-4xl">
            <PrintBar>
                <Input type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} className="h-10 w-40!" aria-label={t("common.from")} />
                <Input type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} className="h-10 w-40!" aria-label={t("common.to")} />
            </PrintBar>
            <Card className="print:border-0 print:shadow-none">
                <CardBody className="space-y-5 p-6 sm:p-8">
                    <DocumentHeader title={t("statement.title")} date={new Date()} />
                    <div className="flex flex-wrap justify-between gap-4 text-sm">
                        <p className="font-semibold text-fg">{c.name}</p>
                        <p className="text-fg-muted">
                            {t("my.youOwe")}: <strong className={c.debt > 0 ? "text-danger" : "text-fg"}>{money(c.debt)}</strong>
                        </p>
                    </div>
                    <div className="overflow-hidden rounded-xl border border-line">
                        <StatementTable statement={data.statement} />
                    </div>
                </CardBody>
            </Card>
        </div>
    );
}
