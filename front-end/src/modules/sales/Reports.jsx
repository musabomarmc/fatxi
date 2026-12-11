import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, CalendarX2, Coins, Download, FileText, Printer, Scale, Settings2, TrendingDown, Truck, User } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorState, Field, Input, Pagination, ProgressRing, Segmented, Select, Skeleton, Table, TabPanel, Tabs, TechBackdrop } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { InvoiceCard, InvoiceGrid } from "./components.jsx";
import { HeroStat } from "./PortalParts.jsx";
import { downloadCsv, presetRange, useMoney, useSalesSettings, useT } from "./shared.js";
import { tx } from "../../i18n/tx.js";

/** Finance reports: payments received, credit sales, overdue debts, top debtors. Print or export to CSV. */
export default function FinanceReports() {
    const t = useT();
    useDocumentTitle(t("reports.title"));
    const { can } = useAuth();
    const [params, setParams] = useSearchParams();
    const tab = params.get("tab") ?? "balances";
    const setTab = (v) => setParams({ tab: v }, { replace: true });
    const { data: sum } = useApiQuery("/finance/summary", { staleMs: 10_000 });

    return (
        <div>
            <PageHeader
                eyebrow={t("common.customers")}
                title={t("reports.title")}
                description={t("reports.subtitle")}
                actions={
                    <Button variant="secondary" leftIcon={Printer} onClick={() => window.print()} className="print:hidden">
                        {t("common.print")}
                    </Button>
                }
            />
            {sum ? <FinanceHero sum={sum} /> : <Skeleton className="mb-6 h-56" />}
            <Tabs
                items={[
                    { value: "balances", label: t("reports.balances.tab"), icon: Scale },
                    { value: "payments", label: t("reports.payments"), icon: Coins },
                    { value: "credit", label: t("reports.creditSales"), icon: FileText },
                    { value: "overdue", label: t("reports.overdue"), icon: CalendarX2 },
                    { value: "debtors", label: t("reports.topDebtors"), icon: TrendingDown },
                ]}
                value={tab}
                onChange={setTab}
                idBase="finance"
                label={t("reports.title")}
                className="mb-4 print:hidden"
            />
            <TabPanel idBase="finance" value={tab}>
                {tab === "balances" && <Balances />}
                {tab === "payments" && <PaymentsReport />}
                {tab === "credit" && <SalesReport credit />}
                {tab === "overdue" && <SalesReport overdue />}
                {tab === "debtors" && <TopDebtors />}
            </TabPanel>
            {can("sales:settings") && <SalesSettingsCard />}
        </div>
    );
}

/** Live money overview: debt-on-time ring, today's money, outstanding and overdue — with finance motion. */
function FinanceHero({ sum }) {
    const t = useT();
    const money = useMoney();
    const onTime = sum.totalOutstanding > 0 ? Math.max(0, Math.round(100 - (sum.overdueAmount / sum.totalOutstanding) * 100)) : 100;
    const tone = onTime >= 80 ? "success" : onTime >= 50 ? "warning" : "danger";
    return (
        <Card className={`tone-${tone} relative mb-6 animate-rise overflow-hidden`}>
            <span className="absolute inset-x-0 top-0 z-10 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
            <TechBackdrop variant="finance" />
            <div className="relative flex flex-wrap items-center gap-6 p-5 sm:p-6">
                <ProgressRing value={onTime} size={140}>
                    <div>
                        <p className="text-2xl font-bold text-fg tabular">{onTime}%</p>
                        <p className="px-3 text-[10px] leading-tight font-semibold tracking-wide text-fg-muted uppercase">{t("reports.hero.onTime")}</p>
                    </div>
                </ProgressRing>
                <div className="min-w-0 flex-1 basis-72 space-y-4">
                    <div>
                        <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                            <span className="relative flex size-2" aria-hidden>
                                <span className="absolute inline-flex size-full animate-ping-soft rounded-full bg-[var(--tone)]" />
                                <span className="relative inline-flex size-2 rounded-full bg-[var(--tone-2)]" />
                            </span>
                            {t("reports.hero.eyebrow")}
                        </p>
                        <p className="mt-1 text-sm font-medium text-fg-muted">{t("reports.hero.collectedToday")}</p>
                        <p className="text-4xl font-bold tracking-tight [overflow-wrap:anywhere] text-success tabular">{money(sum.collectedToday)}</p>
                        <p className="text-xs text-fg-subtle">{t("reports.hero.onTimeHint")}</p>
                    </div>
                    <div className="fit-stats stagger gap-3">
                        <HeroStat label={t("reports.hero.salesToday")} value={money(sum.salesToday)} hint={`${sum.salesTodayCount} ${t("common.invoices").toLowerCase()}`} tone="text-info" />
                        <HeroStat label={t("customers.kpiOutstanding")} value={money(sum.totalOutstanding)} tone="text-warning" />
                        <HeroStat label={t("customers.kpiOverdue")} value={money(sum.overdueAmount)} hint={`${sum.overdueInvoices} ${t("common.invoices").toLowerCase()}`} tone="text-danger" />
                    </div>
                </div>
            </div>
        </Card>
    );
}

const METHOD_TONES = ["tone-success", "tone-info", "tone-purple", "tone-warning", "tone-accent", "tone-danger", "tone-neutral"];

/** Money received, split by payment method: a coloured share bar and a tile per method. */
function MethodBreakdown({ totals }) {
    const t = useT();
    const money = useMoney();
    const total = totals.amount || 0;
    const rows = [...totals.byMethod].sort((a, b) => b.amount - a.amount);
    return (
        <div className="space-y-3 border-b border-line px-5 py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm text-fg-muted">
                    {t("reports.totalReceived")}: <strong className="text-lg text-success tabular">{money(total)}</strong>
                </p>
                <p className="text-sm text-fg-muted">
                    {t("reports.count")}: <strong className="text-fg">{totals.count}</strong>
                </p>
            </div>
            {rows.length > 0 && (
                <>
                    <div className="flex h-3 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={t("reports.hero.byMethod")}>
                        {rows.map((b, i) => (
                            <span key={b.method} className={`${METHOD_TONES[i % METHOD_TONES.length]} tech-bar h-full bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]`} style={{ width: `${total ? (b.amount / total) * 100 : 0}%`, animationDelay: `${i * 80}ms` }} />
                        ))}
                    </div>
                    <div className="fit-tiles stagger gap-2">
                        {rows.map((b, i) => (
                            <div key={b.method} className={`${METHOD_TONES[i % METHOD_TONES.length]} flex items-center gap-2.5 rounded-xl border border-line bg-surface/60 p-2.5`}>
                                <span className="tone-tile size-3 shrink-0 rounded-full" aria-hidden />
                                <div className="min-w-0">
                                    <p className="truncate text-xs font-medium text-fg-muted">{t(`methods.${b.method}`)}</p>
                                    <p className="text-sm font-bold text-fg tabular">
                                        {money(b.amount)} <span className="text-xs font-medium text-fg-subtle">· {total ? Math.round((b.amount / total) * 100) : 0}%</span>
                                    </p>
                                </div>
                            </div>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}

/** Totals over the invoices shown: sold, paid, still due, with a paid bar. */
function SalesTotals({ totals }) {
    const t = useT();
    const money = useMoney();
    const share = totals.total > 0 ? Math.round((totals.paid / totals.total) * 100) : 0;
    return (
        <div className="space-y-3 border-b border-line px-5 py-4">
            <div className="fit-stats stagger gap-3">
                <HeroStat label={t("reports.totalSales")} value={money(totals.total)} tone="text-info" />
                <HeroStat label={t("common.paid")} value={money(totals.paid)} hint={`${share}%`} tone="text-success" />
                <HeroStat label={t("reports.totalDue")} value={money(totals.due)} tone="text-danger" />
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-surface-2">
                <div className="tech-bar h-full rounded-full bg-[linear-gradient(90deg,var(--color-success),oklch(0.62_0.15_170))]" style={{ width: `${share}%` }} />
            </div>
        </div>
    );
}

/** Gold, silver and bronze for the top three. */
function RankBadge({ rank }) {
    const medal = { 1: "bg-[linear-gradient(135deg,#f9d976,#e0a100)] text-[#5a3d00]", 2: "bg-[linear-gradient(135deg,#eef1f5,#a9b2bf)] text-[#38414d]", 3: "bg-[linear-gradient(135deg,#f3c49b,#b8692d)] text-[#4a2408]" }[rank];
    return <span className={cn("grid size-7 place-items-center rounded-full text-xs font-bold", medal ?? "bg-surface-2 text-fg-subtle")}>{rank}</span>;
}

/* ─── Who owes what ─────────────────────────────────────────────────────────── */

/** Fill "{{amount}}" / "{{name}}" in a translated sentence with React pieces (word order differs by language). */
function Sentence({ text, parts }) {
    return text.split(/(\{\{\w+\}\})/).map((bit, i) => {
        const key = bit.match(/^\{\{(\w+)\}\}$/)?.[1];
        return key && parts[key] !== undefined ? <span key={i}>{parts[key]}</span> : <span key={i}>{bit}</span>;
    });
}

/** Plain sentences — "You owe $X to Name" / "Name owes you $X" — each with links to the invoices behind it. */
export function Balances() {
    const t = useT();
    const money = useMoney();
    const { data, error, reload } = useApiQuery("/finance/balances", { staleMs: 5_000 });
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!data) return <Skeleton className="h-72" />;
    const keep = (k) => ({ amount: "{{amount}}", name: "{{name}}", key: k });
    return (
        <div className="grid gap-5 lg:grid-cols-2">
            <BalanceColumn
                tone="danger"
                icon={ArrowUpRight}
                title={t("reports.balances.youOweTitle")}
                total={money(data.totals.youOwe)}
                empty={t("reports.balances.youOweNone")}
                rows={data.youOwe}
                line={(r) => t(r.kind === "supplier" ? "reports.balances.youOweSupplier" : "reports.balances.youOweCredit", keep())}
            />
            <BalanceColumn
                tone="success"
                icon={ArrowDownLeft}
                title={t("reports.balances.owedTitle")}
                total={money(data.totals.owedToYou)}
                empty={t("reports.balances.owedNone")}
                rows={data.owedToYou}
                line={(r) => t(r.kind === "customer" ? "reports.balances.owesYou" : "reports.balances.advance", keep())}
            />
        </div>
    );
}

function BalanceColumn({ tone, icon: Icon, title, total, empty, rows, line }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const profile = (r) => (r.kind === "supplier" || r.kind === "supplierAdvance" ? `/suppliers/${r.id}` : `/customers/${r.id}`);
    const doc = (r, d) => (r.kind === "supplier" ? `/purchases/${d.id}` : `/sales/${d.id}`);
    return (
        <Card className={`tone-${tone} relative overflow-hidden`}>
            <span className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
                <div className="flex items-center gap-3">
                    <span className="tone-tile grid size-9 place-items-center rounded-xl">
                        <Icon className="size-[18px]" aria-hidden />
                    </span>
                    <div>
                        <p className="font-semibold text-fg">{title}</p>
                        <p className="text-xs text-fg-muted">{t("reports.balances.count", { count: rows.length })}</p>
                    </div>
                </div>
                <p className={cn("text-2xl font-bold tabular", tone === "danger" ? "text-danger" : "text-success")}>{total}</p>
            </div>
            {!rows.length ? (
                <EmptyState compact icon={Icon} title={empty} />
            ) : (
                <ul className="stagger divide-y divide-line">
                    {rows.map((r) => (
                        <li key={`${r.kind}:${r.id}`} className="space-y-2 px-5 py-3.5">
                            <p className="flex items-start gap-2 text-sm leading-relaxed text-fg">
                                {r.kind === "supplier" || r.kind === "supplierAdvance" ? <Truck className="mt-0.5 size-4 shrink-0 text-fg-subtle" aria-hidden /> : <User className="mt-0.5 size-4 shrink-0 text-fg-subtle" aria-hidden />}
                                <span className="min-w-0">
                                    <Sentence
                                        text={line(r)}
                                        parts={{
                                            amount: <strong className={cn("tabular", tone === "danger" ? "text-danger" : "text-success")}>{money(r.amount)}</strong>,
                                            name: (
                                                <Link to={profile(r)} className="font-semibold text-fg hover:underline">
                                                    {r.name}
                                                </Link>
                                            ),
                                        }}
                                    />
                                    {r.phone && <span className="ms-1.5 text-xs text-fg-subtle tabular">· {r.phone}</span>}
                                </span>
                            </p>
                            {r.documents.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 ps-6">
                                    {r.documents.map((d) => (
                                        <Link
                                            key={d.id}
                                            to={doc(r, d)}
                                            title={d.dueDate ? `${t("common.dueDate")}: ${fmt.date(d.dueDate)}` : undefined}
                                            className={cn(
                                                "inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition-colors hover:border-accent/50 hover:bg-accent-soft/40",
                                                d.overdue ? "border-danger/40 bg-danger-soft text-danger" : "border-line bg-surface text-fg"
                                            )}
                                        >
                                            <FileText className="size-3.5" aria-hidden />
                                            <span className="font-mono font-semibold">{d.number}</span>
                                            <span className="tabular">· {money(d.amount)}</span>
                                            {d.overdue && <span className="font-semibold">· {t("status.overdue")}</span>}
                                        </Link>
                                    ))}
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
}

function RangeFilter({ range, setRange }) {
    const t = useT();
    const [preset, setPreset] = useState("today");
    return (
        <div className="flex flex-wrap items-end gap-2">
            <Segmented
                label={tx("Period")}
                size="sm"
                value={preset}
                onChange={(p) => {
                    setPreset(p);
                    if (p !== "custom") setRange(presetRange(p));
                }}
                options={[
                    { value: "today", label: t("common.today") },
                    { value: "week", label: t("common.thisWeek") },
                    { value: "month", label: t("common.thisMonth") },
                    { value: "all", label: t("common.all") },
                    { value: "custom", label: "…" },
                ]}
            />
            {preset === "custom" && (
                <>
                    <Input type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} className="h-9 w-40!" aria-label={t("common.from")} />
                    <Input type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} className="h-9 w-40!" aria-label={t("common.to")} />
                </>
            )}
        </div>
    );
}

function useStaffOptions() {
    const { can } = useAuth();
    const { data } = useApiQuery(can("staff:manage") ? `/staff/employees${qs({ role: "staff", limit: 100 })}` : null, { staleMs: 60_000 });
    return data?.items ?? [];
}

export function PaymentsReport() {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const navigate = useNavigate();
    const staff = useStaffOptions();
    const settings = useSalesSettings();
    const [range, setRange] = useState(presetRange("today"));
    const [method, setMethod] = useState("");
    const [receivedBy, setReceivedBy] = useState("");
    const [includeReversed, setIncludeReversed] = useState(false);
    const [page, setPage] = useState(1);
    const filters = { ...range, method, receivedBy, includeReversed: includeReversed ? "true" : "false" };
    const { data, error, loading, fetching, reload } = useApiQuery(`/payments${qs({ ...filters, page, limit: 25 })}`, { staleMs: 5_000 });
    const exportCsv = async () => {
        const all = await api.get(`/payments${qs({ ...filters, page: 1, limit: 200 })}`);
        downloadCsv(
            `payments-${range.from || "all"}-${range.to || "all"}.csv`,
            [t("common.receipt"), t("common.date"), t("common.customer"), t("common.amount"), t("common.method"), t("common.reference"), t("receipt.appliedTo"), t("common.employee"), t("payment.reversed")],
            all.items.map((p) => [p.receiptNumber, fmt.date(p.paidAt), p.customerName, p.amount, t(`methods.${p.method}`), p.reference, p.allocations.map((a) => a.invoiceNumber).join(" "), p.receivedBy.name, p.reversed ? "yes" : ""])
        );
    };
    const columns = [
        { key: "rct", header: t("common.receipt"), render: (p) => <span className="font-mono text-sm">{p.receiptNumber}</span> },
        { key: "date", header: t("common.date"), render: (p) => fmt.date(p.paidAt) },
        { key: "cust", header: t("common.customer"), render: (p) => p.customerName },
        { key: "amount", header: t("common.amount"), render: (p) => <span className={cn("font-semibold tabular", p.reversed ? "text-fg-subtle line-through" : "text-success")}>{money(p.amount)}</span> },
        { key: "method", header: t("common.method"), hideBelow: "sm", render: (p) => t(`methods.${p.method}`) },
        { key: "by", header: t("common.employee"), hideBelow: "md", render: (p) => p.receivedBy.name },
        { key: "rev", header: <span className="sr-only">{t("payment.reversed")}</span>, render: (p) => p.reversed && <Badge>{t("payment.reversed")}</Badge> },
    ];
    return (
        <Card>
            <div className="flex flex-col gap-3 border-b border-line p-4 print:hidden lg:flex-row lg:flex-wrap lg:items-end">
                <RangeFilter range={range} setRange={setRange} />
                <Select aria-label={t("common.method")} value={method} onChange={(e) => setMethod(e.target.value)} className="h-9 w-44!" options={[{ value: "", label: t("reports.allMethods") }, ...settings.paymentMethods.map((m) => ({ value: m, label: t(`methods.${m}`) }))]} />
                {staff.length > 0 && <Select aria-label={t("common.employee")} value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} className="h-9 w-48!" options={[{ value: "", label: t("reports.allEmployees") }, ...staff.map((s) => ({ value: s.id, label: s.fullName }))]} />}
                <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={includeReversed} onChange={(e) => setIncludeReversed(e.target.checked)} />
                    {t("reports.includeReversed")}
                </label>
                <Button size="sm" variant="secondary" leftIcon={Download} onClick={exportCsv} className="lg:ml-auto">
                    {t("common.exportCsv")}
                </Button>
            </div>
            {error && !data ? (
                <ErrorState error={error} onRetry={reload} />
            ) : loading ? (
                <Skeleton className="m-5 h-60" />
            ) : (
                <>
                    <MethodBreakdown totals={data.totals} />
                    <Table caption={t("reports.payments")} columns={columns} rows={data.items} loading={fetching} onRowClick={(p) => navigate(`/payments/${p.id}`)} empty={<EmptyState compact icon={Coins} title={t("common.noResults")} />} />
                    <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={t("reports.payments").toLowerCase()} />
                </>
            )}
        </Card>
    );
}

export function SalesReport({ credit, overdue }) {
    const t = useT();
    const fmt = useFormat();
    const navigate = useNavigate();
    const staff = useStaffOptions();
    const [range, setRange] = useState(overdue ? { from: "", to: "" } : presetRange("month"));
    const [status, setStatus] = useState(overdue ? "overdue" : "all");
    const [soldBy, setSoldBy] = useState("");
    const [page, setPage] = useState(1);
    const filters = { ...range, status, soldBy, credit: credit ? "true" : "" };
    const { data, error, loading, fetching, reload } = useApiQuery(`/sales${qs({ ...filters, page, limit: 25 })}`, { staleMs: 5_000 });
    const exportCsv = async () => {
        const all = await api.get(`/sales${qs({ ...filters, page: 1, limit: 200 })}`);
        downloadCsv(
            `${overdue ? "overdue" : "credit-sales"}.csv`,
            [t("common.invoice"), t("common.date"), t("common.customer"), t("common.total"), t("common.paid"), t("common.due"), t("common.dueDate"), t("common.status"), t("common.employee")],
            all.items.map((s) => [s.invoiceNumber, fmt.date(s.createdAt), s.customerName, s.total, s.amountPaid, s.balanceDue, s.dueDate ? fmt.date(s.dueDate) : "", t(`status.${s.overdue ? "overdue" : s.status}`), s.soldBy.name])
        );
    };
    return (
        <Card>
            <div className="flex flex-col gap-3 border-b border-line p-4 print:hidden lg:flex-row lg:flex-wrap lg:items-end">
                {!overdue && <RangeFilter range={range} setRange={setRange} />}
                {!overdue && (
                    <Select
                        aria-label={t("common.status")}
                        value={status}
                        onChange={(e) => setStatus(e.target.value)}
                        className="h-9 w-44!"
                        options={[
                            { value: "all", label: t("common.all") },
                            { value: "unpaid", label: t("status.unpaid") },
                            { value: "partial", label: t("status.partial") },
                            { value: "paid", label: t("status.paid") },
                        ]}
                    />
                )}
                {staff.length > 0 && <Select aria-label={t("common.employee")} value={soldBy} onChange={(e) => setSoldBy(e.target.value)} className="h-9 w-48!" options={[{ value: "", label: t("reports.allEmployees") }, ...staff.map((s) => ({ value: s.id, label: s.fullName }))]} />}
                <Button size="sm" variant="secondary" leftIcon={Download} onClick={exportCsv} className="lg:ml-auto">
                    {t("common.exportCsv")}
                </Button>
            </div>
            {error && !data ? (
                <ErrorState error={error} onRetry={reload} />
            ) : loading ? (
                <Skeleton className="m-5 h-60" />
            ) : (
                <>
                    <SalesTotals totals={data.totals} />
                    {data.items.length ? (
                        <InvoiceGrid className={cn(fetching && "opacity-60")}>
                            {data.items.map((s) => (
                                <InvoiceCard key={s.id} sale={s} onOpen={() => navigate(`/sales/${s.id}`)} />
                            ))}
                        </InvoiceGrid>
                    ) : (
                        <EmptyState compact icon={FileText} title={t("common.noResults")} />
                    )}
                    <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={t("common.invoices").toLowerCase()} />
                </>
            )}
        </Card>
    );
}

export function TopDebtors() {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const navigate = useNavigate();
    const { data, error, reload } = useApiQuery("/finance/top-debtors?limit=50", { staleMs: 10_000 });
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!data) return <Skeleton className="h-60" />;
    const columns = [
        { key: "rank", header: "#", className: "w-12", render: (c) => <RankBadge rank={data.items.indexOf(c) + 1} /> },
        { key: "name", header: t("common.customer"), render: (c) => <span className="font-medium">{c.name}</span> },
        { key: "phone", header: t("common.phone"), hideBelow: "sm", render: (c) => c.phone || "—" },
        {
            key: "debt",
            header: t("customers.currentDebt"),
            render: (c) => (
                <div className="min-w-32">
                    <span className="font-semibold text-danger tabular">{money(c.debt)}</span>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                        <div className="tech-bar h-full rounded-full bg-[linear-gradient(90deg,oklch(0.72_0.16_45),var(--color-danger))]" style={{ width: `${Math.max(4, Math.round((c.debt / (data.items[0]?.debt || 1)) * 100))}%` }} />
                    </div>
                </div>
            ),
        },
        { key: "open", header: t("reports.openInvoices"), hideBelow: "md", render: (c) => `${c.openInvoices}${c.overdueInvoices ? ` (${c.overdueInvoices} ${t("status.overdue").toLowerCase()})` : ""}` },
        { key: "since", header: t("reports.oldestSince"), hideBelow: "lg", render: (c) => (c.oldestOpenSince ? fmt.date(c.oldestOpenSince) : "—") },
        { key: "last", header: t("reports.lastPayment"), hideBelow: "lg", render: (c) => (c.lastPaymentAt ? fmt.date(c.lastPaymentAt) : "—") },
    ];
    return (
        <Card>
            <div className="flex justify-end border-b border-line p-4 print:hidden">
                <Button size="sm" variant="secondary" leftIcon={Download} onClick={() => downloadCsv("top-debtors.csv", [t("common.customer"), t("common.phone"), t("customers.currentDebt"), t("reports.openInvoices")], data.items.map((c) => [c.name, c.phone, c.debt, c.openInvoices]))}>
                    {t("common.exportCsv")}
                </Button>
            </div>
            <Table caption={t("reports.topDebtors")} columns={columns} rows={data.items} onRowClick={(c) => navigate(`/customers/${c.id}`)} empty={<EmptyState compact icon={TrendingDown} title={t("common.noResults")} />} />
        </Card>
    );
}

export function SalesSettingsCard() {
    const t = useT();
    const toast = useToast();
    const settings = useSalesSettings();
    const [days, setDays] = useState(null);
    const value = days ?? String(settings.defaultDueDays);
    return (
        <Card className="mt-6 max-w-xl print:hidden">
            <CardHeader icon={Settings2} title={t("reports.settings")} />
            <CardBody className="flex items-end gap-3">
                <Field label={t("reports.defaultDueDays")} className="flex-1">
                    <Input type="number" min={0} max={365} value={value} onChange={(e) => setDays(e.target.value)} />
                </Field>
                <Button
                    onClick={async () => {
                        try {
                            await api.put("/sales/settings", { defaultDueDays: Number(value) });
                            invalidate("/sales/settings");
                            setDays(null);
                            toast.success(t("common.save"));
                        } catch (err) {
                            toast.fromError(err, err.message);
                        }
                    }}
                >
                    {t("common.save")}
                </Button>
            </CardBody>
        </Card>
    );
}
