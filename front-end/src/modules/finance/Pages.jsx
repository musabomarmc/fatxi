/**
 * Finance: where every amount came from and went to. Overview, Money In, Money Out, the ledger, account
 * statements (one per payment method), customer / supplier / expense / partner / sales statements,
 * Profit & Loss, other transactions and period reports. Every figure opens the lines behind it and every
 * line opens its full statement (MovementDetail).
 */
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
    ArrowDownLeft,
    ArrowLeftRight,
    ArrowUpRight,
    BookOpen,
    Building2,
    CalendarX2,
    Coins,
    FileBarChart,
    FileText,
    Handshake,
    Landmark,
    LayoutDashboard,
    ListOrdered,
    PiggyBank,
    Printer,
    Receipt,
    Scale,
    ShoppingCart,
    Smartphone,
    TrendingDown,
    TrendingUp,
    Truck,
    Users,
    Wallet,
} from "lucide-react";
import { qs } from "../../lib/api.js";
import { useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorState, MetricCard, Pagination, SearchInput, Select, Skeleton, Table, TechBackdrop } from "../../components/ui/index.js";
import { DocumentHeader } from "../sales/components.jsx";
import { Balances, PaymentsReport, SalesReport, SalesSettingsCard, TopDebtors } from "../sales/Reports.jsx";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";
import { NewButton, TransactionDialog } from "./Dialogs.jsx";
import { ACCOUNTS, ExportButton, FINANCE_CATEGORIES, LinesTable, PeriodBar, TYPE_IDS, downloadCsv, exportLines, typeLabel, useAccountLabel, useMoney, usePeriod } from "./shared.jsx";

/* ─── Sections ────────────────────────────────────────────────────────────────────────────────── */

const SECTIONS = () => [
    { group: tx("Overview"), items: [
        { id: "overview", label: tx("Overview"), icon: LayoutDashboard },
        { id: "pnl", label: tx("Profit & Loss"), icon: TrendingUp },
        { id: "reports", label: tx("Financial reports"), icon: FileBarChart },
    ] },
    { group: tx("Money"), items: [
        { id: "in", label: tx("Money in"), icon: ArrowDownLeft },
        { id: "out", label: tx("Money out"), icon: ArrowUpRight },
        { id: "ledger", label: tx("Transaction ledger"), icon: ListOrdered },
        { id: "accounts", label: tx("Account statements"), icon: Landmark },
        { id: "other", label: tx("Other transactions"), icon: ArrowLeftRight },
    ] },
    { group: tx("Statements"), items: [
        { id: "customers", label: tx("Customer statements"), icon: Users },
        { id: "suppliers", label: tx("Supplier statements"), icon: Truck },
        { id: "expenses", label: tx("Expense statements"), icon: Receipt },
        { id: "partners", label: tx("Partnership statements"), icon: Handshake },
        { id: "sales", label: tx("Sales & revenue"), icon: ShoppingCart },
    ] },
    { group: tx("Customers & debts"), items: [
        { id: "balances", label: tx("Who owes whom"), icon: Scale },
        { id: "payments", label: tx("Payments received"), icon: Coins },
        { id: "credit", label: tx("Credit sales"), icon: FileText },
        { id: "overdue", label: tx("Overdue"), icon: CalendarX2 },
        { id: "debtors", label: tx("Top debtors"), icon: TrendingDown },
    ] },
];
// Sections with their own period / no period bar.
const NO_PERIOD = new Set(["balances", "payments", "credit", "overdue", "debtors", "other"]);

export function FinancePage() {
    useDocumentTitle(tx("Finance"));
    const [params, setParams] = useSearchParams();
    const { can } = useAuth();
    const tab = params.get("tab") ?? "overview";
    const period = usePeriod();
    const sections = SECTIONS();
    const current = sections.flatMap((g) => g.items).find((i) => i.id === tab) ?? sections[0].items[0];
    const go = (id) =>
        setParams(
            (p) => {
                const next = new URLSearchParams(p);
                next.set("tab", id);
                for (const k of ["page", "account", "type", "group", "search", "category", "kind", "partnerId", "recordedBy"]) next.delete(k);
                return next;
            },
            { replace: false }
        );
    return (
        <div>
            <PageHeader eyebrow={tx("Finance")} title={current.label} description={tx("Every amount traced to the record that moved it: where money came from, where it went, why, and the balance it left.")} actions={can("finance:record") && <NewFromHeader />} />
            <div className="grid gap-6 xl:grid-cols-[15rem_minmax(0,1fr)]">
                <nav aria-label={tx("Finance")} className="print:hidden">
                    <div className="xl:hidden">
                        <Select value={current.id} onChange={(e) => go(e.target.value)} options={sections.flatMap((g) => g.items.map((i) => ({ value: i.id, label: `${g.group} · ${i.label}` })))} aria-label={tx("Section")} />
                    </div>
                    <div className="sticky top-20 hidden space-y-4 xl:block">
                        {sections.map((g) => (
                            <div key={g.group}>
                                <p className="mb-1 px-3 text-[11px] font-semibold tracking-wider text-fg-subtle uppercase">{g.group}</p>
                                <ul className="space-y-0.5">
                                    {g.items.map((i) => (
                                        <li key={i.id}>
                                            <button type="button" onClick={() => go(i.id)} aria-current={i.id === current.id ? "page" : undefined} className={cn("flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors", i.id === current.id ? "bg-accent-soft font-semibold text-accent-ink" : "text-fg-muted hover:bg-surface-2 hover:text-fg")}>
                                                <i.icon className="size-4 shrink-0" aria-hidden />
                                                {i.label}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                    </div>
                </nav>
                <div className="min-w-0 space-y-5">
                    {!NO_PERIOD.has(current.id) && <PeriodBar period={period} />}
                    {current.id === "overview" && <Overview period={period} />}
                    {current.id === "in" && <MoneyFlow side="in" period={period} />}
                    {current.id === "out" && <MoneyFlow side="out" period={period} />}
                    {current.id === "ledger" && <LedgerView period={period} />}
                    {current.id === "accounts" && <AccountStatements period={period} />}
                    {current.id === "other" && <OtherTransactions period={period} />}
                    {current.id === "customers" && <PartyStatements kind="customers" period={period} />}
                    {current.id === "suppliers" && <PartyStatements kind="suppliers" period={period} />}
                    {current.id === "expenses" && <ExpenseStatements period={period} />}
                    {current.id === "partners" && <PartnerStatements period={period} />}
                    {current.id === "sales" && <SalesStatement period={period} />}
                    {current.id === "pnl" && <ProfitAndLoss period={period} />}
                    {current.id === "reports" && <PeriodReport period={period} />}
                    {current.id === "balances" && <Balances />}
                    {current.id === "payments" && <PaymentsReport />}
                    {current.id === "credit" && <SalesReport credit />}
                    {current.id === "overdue" && <SalesReport overdue />}
                    {current.id === "debtors" && <TopDebtors />}
                    {["balances", "payments", "credit", "overdue", "debtors"].includes(current.id) && can("sales:settings") && <SalesSettingsCard />}
                </div>
            </div>
        </div>
    );
}

function NewFromHeader() {
    const [open, setOpen] = useState(false);
    const navigate = useNavigate();
    return (
        <>
            <NewButton onClick={() => setOpen(true)} />
            {open && <TransactionDialog onClose={() => setOpen(false)} onDone={(t) => navigate(`/finance/tx/finance/${t.id}`)} />}
        </>
    );
}

function Loading({ error, reload }) {
    if (error)
        return (
            <Card>
                <ErrorState error={error} onRetry={reload} />
            </Card>
        );
    return <Skeleton className="h-72 rounded-2xl" />;
}

/** Keeps the page number in the address. */
function usePage() {
    const [params, setParams] = useSearchParams();
    const page = Number(params.get("page") ?? 1) || 1;
    const setPage = (n) =>
        setParams(
            (p) => {
                const next = new URLSearchParams(p);
                next.set("page", String(n));
                return next;
            },
            { replace: true }
        );
    return [page, setPage];
}

/** A filter kept in the address (?account=… etc.). */
function useParam(name) {
    const [params, setParams] = useSearchParams();
    const set = (v) =>
        setParams(
            (p) => {
                const next = new URLSearchParams(p);
                v ? next.set(name, v) : next.delete(name);
                next.delete("page");
                return next;
            },
            { replace: true }
        );
    return [params.get(name) ?? "", set];
}

const Line = ({ label, value, strong, tone, to, indent }) => {
    const body = (
        <>
            <span className={cn("text-fg-muted", indent && "pl-4", strong && "font-semibold text-fg")}>{label}</span>
            <span className={cn("tabular", strong && "font-bold", tone)}>{value}</span>
        </>
    );
    return to ? (
        <Link to={to} className="flex justify-between gap-3 rounded-lg px-1 py-1.5 text-sm hover:bg-surface-2">
            {body}
        </Link>
    ) : (
        <div className="flex justify-between gap-3 px-1 py-1.5 text-sm">{body}</div>
    );
};

/* ─── 1. Overview ─────────────────────────────────────────────────────────────────────────────── */

function Overview({ period }) {
    const money = useMoney();
    const account = useAccountLabel();
    const { data: d, error, reload } = useApiQuery(`/finance/dashboard${qs(period.query)}`, { staleMs: 10_000 });
    if (!d) return <Loading error={error} reload={reload} />;
    const to = (tab, extra) => period.link("/finance", { tab, ...extra });
    const pr = d.profit;
    return (
        <div className="space-y-6">
            <section className="brand-panel tone-brand relative overflow-hidden rounded-3xl bg-[linear-gradient(120deg,var(--brand-night),var(--brand-deeper)_50%,#0f3b5c)] p-6 shadow-card sm:p-7 print:hidden">
                <TechBackdrop variant="finance" />
                <div className="relative grid gap-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                    <Link to={to("ledger")} className="block">
                        <p className="text-xs font-semibold tracking-wider text-(--brand-cyan) uppercase">{tx("Money in all accounts")}</p>
                        <p className="mt-1 text-4xl font-bold tracking-tight text-fg tabular sm:text-5xl">{money(d.money.closingBalance)}</p>
                        <p className="mt-1 text-sm text-fg-muted">{tx("Opening {{a}} + received {{b}} − paid {{c}}", { a: money(d.money.openingBalance), b: money(d.money.received), c: money(d.money.paid) })}</p>
                    </Link>
                    <div className="grid grid-cols-3 gap-2 text-sm">
                        {[
                            [tx("Mobile money"), d.money.mobileMoney, Smartphone],
                            [tx("Bank"), d.money.bank, Building2],
                            [tx("Other"), d.money.other, Wallet],
                        ].map(([l, v, Icon]) => (
                            <Link key={l} to={to("accounts")} className="rounded-xl bg-white/[0.07] px-3.5 py-2.5 ring-1 ring-white/10 backdrop-blur-sm transition hover:bg-white/[0.12]">
                                <p className="flex items-center gap-1.5 text-xs text-fg-muted">
                                    <Icon className="size-3.5" aria-hidden />
                                    {l}
                                </p>
                                <p className="font-bold text-fg tabular">{money(v)}</p>
                            </Link>
                        ))}
                    </div>
                </div>
            </section>

            <div>
                <h2 className="mb-3 text-sm font-semibold text-fg">{tx("Money in the period")}</h2>
                <div className="fit-stats stagger gap-3">
                    <MetricCard label={tx("Opening balance")} value={money(d.money.openingBalance)} icon={BookOpen} tone="neutral" to={to("ledger")} />
                    <MetricCard label={tx("Total money received")} value={money(d.money.received)} icon={ArrowDownLeft} tone="success" to={to("in")} />
                    <MetricCard label={tx("Total money paid")} value={money(d.money.paid)} icon={ArrowUpRight} tone="danger" to={to("out")} />
                    <MetricCard label={tx("Closing balance")} value={money(d.money.closingBalance)} icon={Landmark} tone="accent" to={to("ledger")} />
                </div>
            </div>
            <div>
                <h2 className="mb-3 text-sm font-semibold text-fg">{tx("Profit in the period")}</h2>
                <div className="fit-stats stagger gap-3">
                    <MetricCard label={tx("Total revenue")} value={money(pr.revenue)} icon={TrendingUp} tone="info" to={to("sales")} />
                    <MetricCard label={tx("Cost of goods sold")} value={money(pr.costOfGoods)} icon={Scale} tone="neutral" to={to("pnl")} />
                    <MetricCard label={tx("Gross profit")} value={money(pr.grossProfit)} icon={Coins} tone="success" to={to("pnl")} />
                    <MetricCard label={tx("Total expenses")} value={money(pr.expenses)} icon={Receipt} tone="warning" to={to("expenses")} />
                    <MetricCard label={tx("Net profit")} value={money(pr.netProfit)} icon={PiggyBank} tone={pr.netProfit < 0 ? "danger" : "success"} to={to("pnl")} />
                </div>
            </div>
            <div>
                <h2 className="mb-3 text-sm font-semibold text-fg">{tx("Owed now")}</h2>
                <div className="fit-stats stagger gap-3">
                    <MetricCard label={tx("Customers owe")} value={money(d.owed.customers.amount)} hint={tx("{{n}} customers", { n: d.owed.customers.count })} icon={Users} tone="warning" to={to("customers")} />
                    <MetricCard label={tx("Customer credit (wallets)")} value={money(d.owed.customerCredit)} icon={Wallet} tone="info" to={to("balances")} />
                    {d.owed.suppliers && <MetricCard label={tx("Owed to suppliers")} value={money(d.owed.suppliers.amount)} hint={tx("{{n}} suppliers", { n: d.owed.suppliers.count })} icon={Truck} tone="danger" to={to("suppliers")} />}
                    {d.partners && (
                        <>
                            <MetricCard label={tx("Partner profit allocated")} value={money(d.partners.allocated)} hint={tx("All months")} icon={Handshake} tone="purple" to={to("partners")} />
                            <MetricCard label={tx("Partner profit taken")} value={money(d.partners.paid)} icon={Handshake} tone="success" to={to("out", { type: "partner_profit" })} />
                            <MetricCard label={tx("Partner profit pending")} value={money(d.partners.unpaid)} icon={Handshake} tone={d.partners.unpaid > 0 ? "warning" : "neutral"} to={to("partners")} />
                        </>
                    )}
                </div>
            </div>
            <Card>
                <CardHeader title={tx("Accounts")} description={tx("One account per payment method. Open one to see every line behind its balance.")} icon={Landmark} />
                <Table
                    rows={d.accounts.map((a) => ({ ...a, id: a.account }))}
                    columns={[
                        { key: "account", header: tx("Account"), render: (a) => <Link to={to("accounts", { account: a.account })} className="font-medium text-fg hover:underline">{account(a.account)}{a.retired && <Badge tone="neutral" className="ml-2">{tx("Old records")}</Badge>}</Link> },
                        { key: "opening", header: tx("Opening"), className: "text-right tabular", render: (a) => money(a.opening) },
                        { key: "closing", header: tx("Closing"), className: "text-right font-semibold tabular", render: (a) => <span className={a.closing < 0 ? "text-danger" : ""}>{money(a.closing)}</span> },
                    ]}
                />
            </Card>
        </div>
    );
}

/* ─── 2–3. Money In / Money Out ───────────────────────────────────────────────────────────────── */

function Filters({ types, withGroup = false }) {
    const account = useAccountLabel();
    const [acc, setAcc] = useParam("account");
    const [type, setType] = useParam("type");
    const [group, setGroup] = useParam("group");
    const [search, setSearch] = useParam("search");
    const [by, setBy] = useParam("recordedBy");
    const [text, setText] = useState(search);
    const [byText, setByText] = useState(by);
    const debounced = useDebounce(text, 400);
    const byDebounced = useDebounce(byText, 400);
    useEffect(() => {
        if (debounced !== search) setSearch(debounced);
    }, [debounced]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (byDebounced !== by) setBy(byDebounced);
    }, [byDebounced]); // eslint-disable-line react-hooks/exhaustive-deps
    return (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
            <div className="w-64">
                <SearchInput value={text} onChange={setText} placeholder={tx("Transaction number, reference, name…")} />
            </div>
            <Select value={acc} onChange={(e) => setAcc(e.target.value)} className="h-9 w-44!" aria-label={tx("Account")} options={[{ value: "", label: tx("All accounts") }, ...ACCOUNTS.map((a) => ({ value: a, label: account(a) }))]} />
            {withGroup && (
                <Select value={group} onChange={(e) => setGroup(e.target.value)} className="h-9 w-40!" aria-label={tx("Direction")} options={[{ value: "", label: tx("In and out") }, { value: "in", label: tx("Money in") }, { value: "out", label: tx("Money out") }, { value: "transfer", label: tx("Transfers") }, { value: "opening", label: tx("Opening balances") }]} />
            )}
            <Select value={type} onChange={(e) => setType(e.target.value)} className="h-9 w-56!" aria-label={tx("Type")} options={[{ value: "", label: tx("All types") }, ...types.map((t) => ({ value: t, label: typeLabel(t) }))]} />
            <input value={byText} onChange={(e) => setByText(e.target.value)} placeholder={tx("Recorded by")} className="h-9 w-40 rounded-xl border border-line bg-surface px-3 text-sm" aria-label={tx("Recorded by")} />
        </div>
    );
}

const IN_TYPES = ["sale_receipt", "customer_payment", "customer_deposit", "purchase_refund", "safekeeping_deposit", ...FINANCE_CATEGORIES.filter((c) => c.direction === "in" && c.id !== "opening_balance").map((c) => c.id)];
const OUT_TYPES = ["expense", "purchase_payment", "supplier_payment", "partner_profit", "sale_refund", "wallet_refund", "safekeeping_withdrawal", "safekeeping_transfer", ...FINANCE_CATEGORIES.filter((c) => c.direction === "out").map((c) => c.id)];

function useFilterQuery() {
    const [params] = useSearchParams();
    const pick = (k) => params.get(k) || undefined;
    return { account: pick("account"), type: pick("type"), group: pick("group"), search: pick("search"), recordedBy: pick("recordedBy") };
}

function MoneyFlow({ side, period }) {
    const money = useMoney();
    const account = useAccountLabel();
    const [page, setPage] = usePage();
    const f = useFilterQuery();
    const base = `/finance/money/${side}${qs({ ...period.query, ...f })}`;
    const { data, error, reload } = useApiQuery(`/finance/money/${side}${qs({ ...period.query, ...f, page, limit: 50 })}`, { staleMs: 5_000 });
    const exportAll = async () => {
        const { api } = await import("../../lib/api.js");
        const all = await api.get(`${base}&limit=5000`);
        downloadCsv(`money-${side}-${period.from || "all"}-${period.to || "all"}.csv`, ...exportLines("", all.items, { value: true, accountLabel: account }));
    };
    return (
        <div className="space-y-4">
            <Filters types={side === "in" ? IN_TYPES : OUT_TYPES} />
            {!data ? (
                <Loading error={error} reload={reload} />
            ) : (
                <>
                    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                        <Card className="p-5">
                            <p className="text-xs font-semibold text-fg-subtle uppercase">{side === "in" ? tx("Total money received") : tx("Total money paid")}</p>
                            <p className={cn("text-3xl font-bold tabular", side === "in" ? "text-success" : "text-danger")}>{money(data.amountTotal)}</p>
                            <p className="mt-1 text-xs text-fg-muted">{tx("{{n}} transactions · transfers between your own accounts are not counted", { n: data.total })}</p>
                            <div className="mt-4 space-y-1">
                                {data.byAccount.map((a) => (
                                    <Line key={a.account} label={account(a.account)} value={money(a.amount)} />
                                ))}
                            </div>
                        </Card>
                        <Card className="p-5">
                            <p className="mb-2 text-xs font-semibold text-fg-subtle uppercase">{tx("By type")}</p>
                            {data.byType.length ? data.byType.map((t) => <Line key={t.type} label={typeLabel(t.type)} value={money(t.amount)} to={period.link("/finance", { tab: side, type: t.type })} />) : <p className="text-sm text-fg-muted">—</p>}
                        </Card>
                    </div>
                    <Card>
                        <CardHeader title={side === "in" ? tx("Every amount received") : tx("Every amount paid")} icon={side === "in" ? ArrowDownLeft : ArrowUpRight} action={<ExportButton onClick={exportAll} />} />
                        <LinesTable rows={data.items} value />
                        <div className="p-4">
                            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
                        </div>
                    </Card>
                </>
            )}
        </div>
    );
}

/* ─── 4–5. Ledger and account statements ──────────────────────────────────────────────────────── */

function LedgerView({ period, fixedAccount, title }) {
    const money = useMoney();
    const fmt = useFormat();
    const account = useAccountLabel();
    const [page, setPage] = usePage();
    const f = useFilterQuery();
    const acc = fixedAccount ?? f.account;
    const q = { ...period.query, ...f, account: acc };
    const { data, error, reload } = useApiQuery(`/finance/ledger${qs({ ...q, page, limit: 100 })}`, { staleMs: 5_000 });
    const exportAll = async () => {
        const { api } = await import("../../lib/api.js");
        const all = await api.get(`/finance/ledger${qs({ ...q, limit: 5000 })}`);
        downloadCsv(`ledger-${acc ?? "all"}-${period.from || "all"}-${period.to || "all"}.csv`, ...exportLines("", all.items, { balance: true, accountLabel: account }));
    };
    return (
        <div className="space-y-4">
            {!fixedAccount && <Filters types={TYPE_IDS} withGroup />}
            {!data ? (
                <Loading error={error} reload={reload} />
            ) : (
                <Card className="print:border-0 print:shadow-none">
                    <CardBody className="space-y-4 p-5 sm:p-6">
                        <div className="hidden print:block">
                            <DocumentHeader title={title ?? tx("Transaction ledger")} number={acc ? account(acc) : tx("All accounts")} date={new Date()} />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <p className="font-semibold text-fg">{title ?? tx("Transaction ledger")}{acc ? ` · ${account(acc)}` : ""}</p>
                                <p className="text-xs text-fg-muted">{period.from || period.to ? `${period.from ? fmt.date(period.from) : "…"} – ${period.to ? fmt.date(period.to) : "…"}` : tx("All time")} · {tx("Balance = previous balance + money in − money out")}</p>
                            </div>
                            <div className="flex gap-2 print:hidden">
                                <ExportButton onClick={exportAll} />
                                <Button size="sm" variant="secondary" leftIcon={Printer} onClick={() => window.print()}>
                                    {tx("Print / PDF")}
                                </Button>
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {[
                                [tx("Opening balance"), data.openingBalance],
                                [tx("Money in"), data.totals.moneyIn, "text-success"],
                                [tx("Money out"), data.totals.moneyOut, "text-danger"],
                                [tx("Closing balance"), data.closingBalance],
                            ].map(([l, v, tone]) => (
                                <div key={l} className="rounded-xl border border-line p-3">
                                    <p className="text-xs text-fg-subtle uppercase">{l}</p>
                                    <p className={cn("text-lg font-bold tabular", tone)}>{money(v)}</p>
                                </div>
                            ))}
                        </div>
                        {(f.type || f.search || f.group || f.recordedBy) && <Alert tone="info">{tx("Filtered: some lines are hidden, but every balance shown is the real balance after that line.")}</Alert>}
                        <div className="overflow-hidden rounded-xl border border-line">
                            {page === 1 && (
                                <div className="flex justify-between border-b border-line bg-surface-2/50 px-4 py-2 text-sm">
                                    <span className="font-medium">{tx("Opening balance")}</span>
                                    <span className="font-semibold tabular">{money(data.openingBalance)}</span>
                                </div>
                            )}
                            <LinesTable rows={data.items} balance compact />
                            {data.page === data.pages && (
                                <div className="flex justify-between border-t border-line bg-surface-2/50 px-4 py-2 text-sm">
                                    <span className="font-medium">{tx("Closing balance")}</span>
                                    <span className="font-bold tabular">{money(data.closingBalance)}</span>
                                </div>
                            )}
                        </div>
                        <div className="print:hidden">
                            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
                        </div>
                    </CardBody>
                </Card>
            )}
        </div>
    );
}

function AccountStatements({ period }) {
    const money = useMoney();
    const account = useAccountLabel();
    const [acc, setAcc] = useParam("account");
    const { data: d } = useApiQuery(`/finance/dashboard${qs(period.query)}`, { staleMs: 10_000 });
    const accounts = d?.accounts ?? ACCOUNTS.map((a) => ({ account: a }));
    const chosen = acc || accounts[0]?.account;
    return (
        <div className="space-y-4">
            <div className="fit-tiles gap-2 print:hidden" style={{ "--fit-min": "10rem" }}>
                {accounts.map((a) => (
                    <button key={a.account} type="button" onClick={() => setAcc(a.account)} className={cn("rounded-xl border p-3 text-left transition", a.account === chosen ? "border-accent bg-accent-soft" : "border-line hover:bg-surface-2")}>
                        <p className="text-xs text-fg-muted">{account(a.account)}</p>
                        <p className="font-bold text-fg tabular">{a.closing !== undefined ? money(a.closing) : "…"}</p>
                    </button>
                ))}
            </div>
            {chosen && <LedgerView key={chosen} period={period} fixedAccount={chosen} title={tx("Account statement")} />}
        </div>
    );
}

/* ─── Other transactions ──────────────────────────────────────────────────────────────────────── */

const OTHER_KINDS = () => [
    { value: "list", label: tx("All other transactions") },
    { value: "other_in", label: tx("Other money in") },
    { value: "other_out", label: tx("Other money out") },
    { value: "transfers", label: tx("Internal transfers") },
    { value: "owner_capital", label: tx("Owner capital") },
    { value: "partner_capital", label: tx("Partner capital") },
    { value: "loans", label: tx("Loans") },
    { value: "customer_advances", label: tx("Customer advances") },
    { value: "supplier_advances", label: tx("Supplier advances") },
];

function OtherTransactions({ period }) {
    const { can } = useAuth();
    const [kind, setKind] = useParam("kind");
    const [dialog, setDialog] = useState(null);
    const navigate = useNavigate();
    const k = kind || "list";
    return (
        <div className="space-y-4">
            <PeriodBar period={period} />
            <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
                <Select value={k} onChange={(e) => setKind(e.target.value === "list" ? "" : e.target.value)} options={OTHER_KINDS()} className="h-10 w-64!" aria-label={tx("Statement")} />
                {can("finance:record") && <NewButton onClick={() => setDialog({})} />}
            </div>
            {k === "list" ? <OtherList period={period} /> : <OtherStatement kind={k} period={period} />}
            <OpeningBalances onSet={(account) => setDialog({ category: "opening_balance", account })} canSet={can("finance:record")} />
            {dialog && <TransactionDialog preset={dialog} onClose={() => setDialog(null)} onDone={(t) => navigate(`/finance/tx/finance/${t.id}`)} />}
        </div>
    );
}

function OtherList({ period }) {
    const money = useMoney();
    const fmt = useFormat();
    const account = useAccountLabel();
    const navigate = useNavigate();
    const [page, setPage] = usePage();
    const [search, setSearch] = useState("");
    const debounced = useDebounce(search, 300);
    const { data, error, reload } = useApiQuery(`/finance/transactions${qs({ ...period.query, search: debounced, page, limit: 50 })}`, { staleMs: 5_000 });
    return (
        <Card>
            <div className="p-4">
                <div className="max-w-sm">
                    <SearchInput value={search} onChange={setSearch} placeholder={tx("Number, reference, name…")} />
                </div>
            </div>
            {!data ? (
                <Loading error={error} reload={reload} />
            ) : (
                <>
                    <Table
                        rows={data.items}
                        onRowClick={(t) => navigate(`/finance/tx/finance/${t.id}`)}
                        empty={tx("Nothing recorded in this period")}
                        columns={[
                            { key: "at", header: tx("Date"), render: (t) => <span className="text-xs whitespace-nowrap">{fmt.dateTime(t.occurredAt)}</span> },
                            { key: "number", header: tx("Transaction"), render: (t) => <div><p className="flex items-center gap-1.5 font-mono text-xs font-semibold">{t.number}{t.voided && <Badge tone="neutral">{tx("Voided")}</Badge>}</p><p className="text-xs text-fg-muted">{typeLabel(t.category)}</p></div> },
                            { key: "party", header: tx("Who"), hideBelow: "md", render: (t) => <span className="text-sm">{t.party.name || "—"}</span> },
                            { key: "account", header: tx("Account"), hideBelow: "sm", render: (t) => <span className="text-xs">{account(t.account)}{t.toAccount && ` → ${account(t.toAccount)}`}</span> },
                            { key: "amount", header: tx("Amount"), className: "text-right font-semibold tabular", render: (t) => <span className={cn(t.voided && "text-fg-subtle line-through", !t.voided && t.direction === "in" && "text-success", !t.voided && t.direction === "out" && "text-danger")}>{money(t.amount)}</span> },
                            { key: "by", header: tx("Recorded by"), hideBelow: "lg", render: (t) => <span className="text-xs text-fg-muted">{t.createdBy}</span> },
                        ]}
                    />
                    <div className="p-4">
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
                    </div>
                </>
            )}
        </Card>
    );
}

function OtherStatement({ kind, period }) {
    const money = useMoney();
    const account = useAccountLabel();
    const [page, setPage] = usePage();
    const f = useFilterQuery();
    const q = { ...period.query, account: f.account, search: f.search };
    const { data, error, reload } = useApiQuery(`/finance/statements/other/${kind}${qs({ ...q, page, limit: 100 })}`, { staleMs: 5_000 });
    const label = OTHER_KINDS().find((x) => x.value === kind)?.label;
    const exportAll = async () => {
        const { api } = await import("../../lib/api.js");
        const all = await api.get(`/finance/statements/other/${kind}${qs({ ...q, limit: 5000 })}`);
        downloadCsv(`${kind}.csv`, ...exportLines("", all.items, { value: true, balance: all.closingBalance !== null, accountLabel: account }));
    };
    if (!data) return <Loading error={error} reload={reload} />;
    return (
        <Card className="print:border-0 print:shadow-none">
            <CardBody className="space-y-4 p-5">
                <div className="hidden print:block">
                    <DocumentHeader title={label} number={period.from ? `${period.from} – ${period.to}` : tx("All time")} date={new Date()} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-fg">{label}</p>
                    <div className="flex gap-2 print:hidden">
                        <ExportButton onClick={exportAll} />
                        <Button size="sm" variant="secondary" leftIcon={Printer} onClick={() => window.print()}>
                            {tx("Print / PDF")}
                        </Button>
                    </div>
                </div>
                <div className="print:hidden">
                    <Filters types={[]} />
                </div>
                {data.openingBalance !== null && (
                    <div className="grid grid-cols-3 gap-2">
                        {[
                            [tx("Opening balance"), data.openingBalance],
                            [tx("In the period"), Math.round((data.closingBalance - data.openingBalance) * 100) / 100],
                            [tx("Closing balance"), data.closingBalance],
                        ].map(([l, v]) => (
                            <div key={l} className="rounded-xl border border-line p-3">
                                <p className="text-xs text-fg-subtle uppercase">{l}</p>
                                <p className="text-lg font-bold tabular">{money(v)}</p>
                            </div>
                        ))}
                    </div>
                )}
                {data.parties.length > 0 && (
                    <div className="overflow-hidden rounded-xl border border-line">
                        <Table
                            rows={data.parties.map((p, i) => ({ ...p, id: `${p.id ?? p.name}-${i}` }))}
                            columns={[
                                { key: "name", header: tx("Who"), render: (p) => <span className="font-medium">{p.name}</span> },
                                { key: "opening", header: tx("Opening"), className: "text-right tabular", hideBelow: "sm", render: (p) => money(p.opening) },
                                { key: "in", header: tx("Money in"), className: "text-right text-success tabular", render: (p) => money(p.moneyIn) },
                                { key: "out", header: tx("Money out"), className: "text-right text-danger tabular", render: (p) => money(p.moneyOut) },
                                { key: "balance", header: tx("Balance"), className: "text-right font-semibold tabular", render: (p) => money(p.balance) },
                            ]}
                        />
                    </div>
                )}
                <div className="overflow-hidden rounded-xl border border-line">
                    <LinesTable rows={data.items} value balance={data.closingBalance !== null} compact />
                </div>
                <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
            </CardBody>
        </Card>
    );
}

function OpeningBalances({ onSet, canSet }) {
    const money = useMoney();
    const fmt = useFormat();
    const account = useAccountLabel();
    const { data } = useApiQuery("/finance/opening-balances", { staleMs: 10_000 });
    if (!data) return null;
    return (
        <Card>
            <CardHeader title={tx("Opening balances")} description={tx("What each account held when you started recording it. Entered once; a wrong one is voided with a reason and entered again.")} icon={BookOpen} />
            <Table
                rows={data.items.map((r) => ({ ...r, id: r.account }))}
                columns={[
                    { key: "account", header: tx("Account"), render: (r) => <span className="font-medium">{account(r.account)}</span> },
                    { key: "date", header: tx("Date"), render: (r) => (r.transaction ? fmt.dateTime(r.transaction.occurredAt) : "—") },
                    { key: "amount", header: tx("Amount"), className: "text-right tabular", render: (r) => (r.transaction ? <Link to={`/finance/tx/finance/${r.transaction.id}`} className="font-semibold hover:underline">{money(r.transaction.amount)}</Link> : <span className="text-fg-subtle">{tx("Not entered")}</span>) },
                    { key: "set", header: "", className: "text-right", render: (r) => !r.transaction && canSet && <Button size="sm" variant="secondary" onClick={() => onSet(r.account)}>{tx("Enter")}</Button> },
                ]}
            />
        </Card>
    );
}

/* ─── 6–9. Statements ─────────────────────────────────────────────────────────────────────────── */

function PartyStatements({ kind, period }) {
    const money = useMoney();
    const navigate = useNavigate();
    const [page, setPage] = usePage();
    const [search, setSearch] = useState("");
    const debounced = useDebounce(search, 300);
    const { data, error, reload } = useApiQuery(`/finance/statements/${kind}${qs({ ...period.query, search: debounced, page, limit: 50 })}`, { staleMs: 5_000 });
    const customers = kind === "customers";
    const statementLink = (r) => `/${customers ? "customers" : "suppliers"}/${r.id}/statement${qs({ from: period.from || undefined, to: period.to || undefined })}`;
    const exportAll = async () => {
        const { api } = await import("../../lib/api.js");
        const all = await api.get(`/finance/statements/${kind}${qs({ ...period.query, search: debounced, limit: 5000 })}`);
        downloadCsv(`${kind}-statements.csv`, ["Name", "Phone", "Opening", customers ? "Sales" : "Purchases", "Payments", "Returns", "Adjustments", "Closing"], all.items.map((r) => [r.name, r.phone, r.opening, customers ? r.sales : r.purchases, r.payments, r.returns, r.adjustments, r.closing]));
    };
    return (
        <Card>
            <CardHeader title={customers ? tx("Customer account statements") : tx("Supplier account statements")} description={customers ? tx("What each customer owed at the start, bought on account, paid and returned, and owes at the end. Open one for every line.") : tx("What the business owed each supplier at the start, bought, paid and returned, and owes at the end.")} icon={customers ? Users : Truck} action={<ExportButton onClick={exportAll} />} />
            <div className="px-4 pb-3">
                <div className="max-w-sm">
                    <SearchInput value={search} onChange={setSearch} placeholder={customers ? tx("Search customers…") : tx("Search suppliers…")} />
                </div>
            </div>
            {!data ? (
                <Loading error={error} reload={reload} />
            ) : (
                <>
                    <Table
                        rows={data.items}
                        onRowClick={(r) => navigate(statementLink(r))}
                        empty={tx("No activity in this period")}
                        columns={[
                            { key: "name", header: customers ? tx("Customer") : tx("Supplier"), render: (r) => <div><p className="font-medium text-fg">{r.name}</p><p className="text-xs text-fg-muted">{r.phone || "—"}</p></div> },
                            { key: "opening", header: tx("Opening"), className: "text-right tabular", hideBelow: "sm", render: (r) => money(r.opening) },
                            { key: "main", header: customers ? tx("Sales on account") : tx("Purchases"), className: "text-right tabular", render: (r) => money(customers ? r.sales : r.purchases) },
                            { key: "payments", header: tx("Payments"), className: "text-right text-success tabular", render: (r) => money(r.payments) },
                            { key: "returns", header: tx("Returns"), className: "text-right tabular", hideBelow: "md", render: (r) => money(r.returns) },
                            { key: "adj", header: tx("Adjustments"), className: "text-right tabular", hideBelow: "lg", render: (r) => money(r.adjustments) },
                            { key: "closing", header: tx("Outstanding"), className: "text-right font-semibold tabular", render: (r) => <span className={r.closing > 0 ? "text-warning" : r.closing < 0 ? "text-info" : ""}>{money(r.closing)}</span> },
                        ]}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line p-4 text-sm">
                        <span className="text-fg-muted">{tx("Total outstanding at the end")}: <b className="text-fg tabular">{money(data.totals.closing ?? 0)}</b></span>
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
                    </div>
                </>
            )}
        </Card>
    );
}

function ExpenseStatements({ period }) {
    const money = useMoney();
    const account = useAccountLabel();
    const [category, setCategory] = useParam("category");
    const [page, setPage] = usePage();
    const { data: all } = useApiQuery(`/finance/statements/expenses${qs({ ...period.query, limit: 5 })}`, { staleMs: 10_000 });
    const { data, error, reload } = useApiQuery(`/finance/statements/expenses${qs({ ...period.query, category: category || undefined, page, limit: 100 })}`, { staleMs: 5_000 });
    const exportAll = async () => {
        const { api } = await import("../../lib/api.js");
        const rows = await api.get(`/finance/statements/expenses${qs({ ...period.query, category: category || undefined, limit: 5000 })}`);
        downloadCsv(`expenses-${category || "all"}.csv`, ["Date", "Expense", "Category", "Description", "Recipient", "Account", "Amount", "Running total"], rows.items.map((r) => [new Date(r.at).toISOString().slice(0, 16).replace("T", " "), r.number, r.category, r.description, r.party?.name ?? "", account(r.account), r.value, r.runningTotal]));
    };
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap gap-2 print:hidden">
                <Button size="sm" variant={category ? "secondary" : "primary"} onClick={() => setCategory("")}>
                    {tx("All categories")} · {money(all?.amountTotal ?? 0)}
                </Button>
                {(all?.byCategory ?? []).map((c) => (
                    <Button key={c.category} size="sm" variant={category === c.category ? "primary" : "secondary"} onClick={() => setCategory(c.category)}>
                        {c.category} · {money(c.amount)}
                    </Button>
                ))}
            </div>
            {!data ? (
                <Loading error={error} reload={reload} />
            ) : (
                <Card className="print:border-0 print:shadow-none">
                    <CardHeader title={`${tx("Expense statement")}${category ? ` · ${category}` : ""}`} description={tx("Each expense with the running total. A voided expense is a negative line on the day it was voided.")} icon={Receipt} action={<div className="flex gap-2 print:hidden"><ExportButton onClick={exportAll} /><Button size="sm" variant="secondary" leftIcon={Printer} onClick={() => window.print()}>{tx("Print / PDF")}</Button></div>} />
                    <ExpenseTable rows={data.items} />
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line p-4 text-sm">
                        <span>{tx("Total")}: <b className="tabular">{money(data.amountTotal)}</b></span>
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
                    </div>
                </Card>
            )}
        </div>
    );
}

function ExpenseTable({ rows }) {
    const money = useMoney();
    const fmt = useFormat();
    const account = useAccountLabel();
    const navigate = useNavigate();
    return (
        <Table
            rows={rows}
            rowKey="key"
            onRowClick={(r) => navigate(`/finance/tx/${r.source}/${r.id}`)}
            empty={tx("No expenses in this period")}
            columns={[
                { key: "at", header: tx("Date"), render: (r) => <span className="text-xs whitespace-nowrap">{fmt.date(r.at)}</span> },
                { key: "number", header: tx("Expense"), render: (r) => <div><p className="flex items-center gap-1.5 font-mono text-xs font-semibold">{r.number}{r.reversal && <Badge tone="neutral">{tx("Voided")}</Badge>}</p><p className="text-xs text-fg-muted">{r.category}</p></div> },
                { key: "desc", header: tx("Description"), hideBelow: "md", render: (r) => <span className="text-sm">{r.description || "—"}</span> },
                { key: "to", header: tx("Recipient"), hideBelow: "lg", render: (r) => <span className="text-sm">{r.party?.name || "—"}</span> },
                { key: "account", header: tx("Payment method"), hideBelow: "sm", render: (r) => <span className="text-xs">{account(r.account)}</span> },
                { key: "amount", header: tx("Amount"), className: "text-right font-semibold tabular", render: (r) => <span className={r.value < 0 ? "text-danger" : ""}>{money(r.value)}</span> },
                { key: "running", header: tx("Running total"), className: "text-right tabular", render: (r) => money(r.runningTotal) },
            ]}
        />
    );
}

function PartnerStatements({ period }) {
    const money = useMoney();
    const navigate = useNavigate();
    const [partnerId, setPartnerId] = useParam("partnerId");
    const { data, error, reload } = useApiQuery(`/finance/statements/partners${qs({ ...period.query, partnerId: partnerId || undefined })}`, { staleMs: 10_000 });
    if (!data) return <Loading error={error} reload={reload} />;
    if (!data.enabled) return <Card><EmptyState icon={Handshake} title={tx("Partnerships is not turned on")} /></Card>;
    return (
        <div className="space-y-4">
            <Card>
                <CardHeader title={tx("Partners")} description={tx("Share, money in the business, and profit for the finalized months in this period.")} icon={Handshake} />
                <Table
                    rows={data.partners}
                    onRowClick={(p) => setPartnerId(p.id === partnerId ? "" : p.id)}
                    columns={[
                        { key: "name", header: tx("Partner"), render: (p) => <span className={cn("font-medium", p.id === partnerId && "text-accent-ink")}>{p.name}{p.isOwner && <Badge tone="warning" className="ml-2">{tx("Owner")}</Badge>}{!p.isActive && <Badge tone="neutral" className="ml-2">{tx("Inactive")}</Badge>}</span> },
                        { key: "share", header: tx("Share"), className: "text-right tabular", render: (p) => `${p.share}%` },
                        { key: "investment", header: tx("Money put in"), className: "text-right tabular", hideBelow: "md", render: (p) => money(p.investment) },
                        { key: "allocated", header: tx("Profit allocated"), className: "text-right tabular", render: (p) => money(p.allocated) },
                        { key: "paid", header: tx("Taken"), className: "text-right text-success tabular", render: (p) => money(p.paid) },
                        { key: "remaining", header: tx("Pending"), className: "text-right font-semibold tabular", render: (p) => <span className={p.remaining > 0 ? "text-warning" : ""}>{money(p.remaining)}</span> },
                    ]}
                />
            </Card>
            <Card>
                <CardHeader title={tx("Profit by month")} description={partnerId ? data.partners.find((p) => p.id === partnerId)?.name : tx("All partners")} icon={FileText} action={partnerId && <Button size="sm" variant="ghost" to={`/partnerships/partners/${partnerId}`}>{tx("Partner profile")}</Button>} />
                <Table
                    rows={data.rows.map((r) => ({ ...r, id: `${r.distribution.id}-${r.partner.id}` }))}
                    onRowClick={(r) => navigate(`/partnerships/distributions/${r.distribution.id}`)}
                    empty={tx("No finalized months in this period")}
                    columns={[
                        { key: "period", header: tx("Month"), render: (r) => <span className="font-medium">{r.period}</span> },
                        { key: "partner", header: tx("Partner"), render: (r) => r.partner.name },
                        { key: "net", header: tx("Net profit"), className: "text-right tabular", hideBelow: "lg", render: (r) => money(r.netProfit) },
                        { key: "reserve", header: tx("Shop reserve"), className: "text-right tabular", hideBelow: "lg", render: (r) => money(r.reserve) },
                        { key: "dist", header: tx("Distributable"), className: "text-right tabular", hideBelow: "md", render: (r) => money(r.distributable) },
                        { key: "share", header: tx("Share"), className: "text-right tabular", render: (r) => `${r.share}%` },
                        { key: "allocated", header: tx("Profit"), className: "text-right font-semibold tabular", render: (r) => money(r.allocated) },
                        { key: "paid", header: tx("Taken"), className: "text-right text-success tabular", render: (r) => money(r.paid) },
                        { key: "remaining", header: tx("Pending"), className: "text-right tabular", render: (r) => <span className={r.remaining > 0 ? "font-semibold text-warning" : "text-fg-muted"}>{money(r.remaining)}</span> },
                    ]}
                />
            </Card>
            <Card>
                <CardHeader title={tx("Payment history")} description={tx("Partners taking their profit (money out).")} icon={Coins} />
                <PartnerPayments period={period} partnerId={partnerId} />
            </Card>
        </div>
    );
}

function PartnerPayments({ period, partnerId }) {
    const { data } = useApiQuery(`/finance/money/out${qs({ ...period.query, type: "partner_profit", partyId: partnerId || undefined, limit: 200 })}`, { staleMs: 5_000 });
    if (!data) return <Skeleton className="m-4 h-24" />;
    return <LinesTable rows={data.items} value empty={tx("No partner took profit in this period")} />;
}

function SalesStatement({ period }) {
    const money = useMoney();
    const fmt = useFormat();
    const navigate = useNavigate();
    const [page, setPage] = usePage();
    const [search, setSearch] = useState("");
    const debounced = useDebounce(search, 300);
    const { data, error, reload } = useApiQuery(`/finance/statements/sales${qs({ ...period.query, search: debounced, page, limit: 50 })}`, { staleMs: 5_000 });
    const exportAll = async () => {
        const { api } = await import("../../lib/api.js");
        const all = await api.get(`/finance/statements/sales${qs({ ...period.query, search: debounced, limit: 5000 })}`);
        downloadCsv("sales-statement.csv", ["Date", "Invoice", "Customer", "Subtotal", "Discount", "Total", "Returned", "Paid at sale", "From wallet", "On credit", "Net revenue", "Still owed", "Sold by"], all.items.map((r) => [new Date(r.at).toISOString().slice(0, 16).replace("T", " "), r.number, r.customer.name, r.subtotal, r.discount, r.total, r.returned, r.paidAtSale, r.wallet, r.credit, r.net, r.due, r.soldBy]));
    };
    if (!data) return <Loading error={error} reload={reload} />;
    const t = data.totals;
    return (
        <div className="space-y-4">
            <Card className="p-5">
                <div className="grid gap-x-8 sm:grid-cols-2">
                    <div>
                        <Line label={tx("Invoices")} value={t.invoices} />
                        <Line label={tx("Gross sales (before discounts)")} value={money(t.grossSales)} />
                        <Line label={`− ${tx("Discounts")}`} value={money(t.discounts)} />
                        <Line label={`− ${tx("Sales returns")}`} value={money(t.returns)} />
                        <Line label={`= ${tx("Net sales revenue")}`} value={money(t.netRevenue)} strong to={period.link("/finance", { tab: "pnl" })} />
                    </div>
                    <div>
                        <Line label={tx("Paid at the sale")} value={money(t.paidAtSale)} to={period.link("/finance", { tab: "in", type: "sale_receipt" })} />
                        <Line label={tx("Paid from the customer's wallet")} value={money(t.paidFromWallet)} />
                        <Line label={tx("Sold on credit")} value={money(t.creditSales)} to={period.link("/finance", { tab: "credit" })} />
                        <Line label={tx("Customer payments received")} value={money(t.customerPayments)} to={period.link("/finance", { tab: "in", type: "customer_payment" })} />
                        <Line label={tx("Refunds given back")} value={money(t.refunds)} to={period.link("/finance", { tab: "out", type: "sale_refund" })} />
                    </div>
                </div>
                <p className="mt-2 text-xs text-fg-muted">{tx("Credit sales are revenue but not money received: the money counts only when the customer pays. The shop doesn't charge tax on invoices.")}</p>
            </Card>
            <Card>
                <CardHeader title={tx("Every sales invoice")} icon={ShoppingCart} action={<ExportButton onClick={exportAll} />} />
                <div className="px-4 pb-3">
                    <div className="max-w-sm">
                        <SearchInput value={search} onChange={setSearch} placeholder={tx("Invoice number…")} />
                    </div>
                </div>
                <Table
                    rows={data.items}
                    onRowClick={(r) => navigate(`/sales/${r.id}`)}
                    empty={tx("No sales in this period")}
                    columns={[
                        { key: "at", header: tx("Date"), render: (r) => <span className="text-xs whitespace-nowrap">{fmt.dateTime(r.at)}</span> },
                        { key: "number", header: tx("Invoice"), render: (r) => <div><p className="font-mono text-xs font-semibold">{r.number}</p><p className="text-xs text-fg-muted">{r.customer.name}</p></div> },
                        { key: "total", header: tx("Total"), className: "text-right tabular", render: (r) => money(r.total) },
                        { key: "discount", header: tx("Discount"), className: "text-right tabular", hideBelow: "lg", render: (r) => money(r.discount) },
                        { key: "returned", header: tx("Returned"), className: "text-right tabular", hideBelow: "lg", render: (r) => money(r.returned) },
                        { key: "paid", header: tx("Paid at sale"), className: "text-right text-success tabular", hideBelow: "sm", render: (r) => money(r.paidAtSale) },
                        { key: "credit", header: tx("On credit"), className: "text-right tabular", hideBelow: "md", render: (r) => money(r.credit) },
                        { key: "net", header: tx("Net revenue"), className: "text-right font-semibold tabular", render: (r) => money(r.net) },
                        { key: "due", header: tx("Still owed"), className: "text-right tabular", hideBelow: "md", render: (r) => <span className={r.due > 0 ? "text-warning" : "text-fg-muted"}>{money(r.due)}</span> },
                    ]}
                />
                <div className="p-4">
                    <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
                </div>
            </Card>
        </div>
    );
}

/* ─── 11. Profit & Loss ───────────────────────────────────────────────────────────────────────── */

function ProfitAndLoss({ period }) {
    const money = useMoney();
    const { data: p, error, reload } = useApiQuery(`/finance/profit-and-loss${qs(period.query)}`, { staleMs: 10_000 });
    if (!p) return <Loading error={error} reload={reload} />;
    const exportCsv = () =>
        downloadCsv("profit-and-loss.csv", ["Line", "Amount"], [
            ["Gross sales", p.grossSales],
            ["Discounts", -p.discounts],
            ["Returns", -p.returns],
            ["Revenue", p.revenue],
            ["Cost of goods sold", -p.costOfGoods],
            ["Gross profit", p.grossProfit],
            ...p.expensesByCategory.map((e) => [`Expense: ${e.category}`, -e.total]),
            ["Total expenses", -p.expenses],
            ["Operating profit", p.operatingProfit],
            ...p.otherIncome.map((x) => [`Other income: ${typeLabel(x.type)}`, x.amount]),
            ...p.otherExpenses.map((x) => [`Other expense: ${typeLabel(x.type)}`, -x.amount]),
            ["Net profit", p.netProfit],
        ]);
    return (
        <Card className="mx-auto max-w-3xl print:border-0 print:shadow-none">
            <CardBody className="space-y-4 p-6 sm:p-8">
                <DocumentHeader title={tx("Profit & Loss")} number={period.from ? `${period.from} – ${period.to}` : tx("All time")} date={new Date()} />
                <div className="flex justify-end gap-2 print:hidden">
                    <ExportButton onClick={exportCsv} />
                    <Button size="sm" variant="secondary" leftIcon={Printer} onClick={() => window.print()}>
                        {tx("Print / PDF")}
                    </Button>
                </div>
                <div>
                    <Line label={tx("Gross sales")} value={money(p.grossSales)} to={period.link("/finance", { tab: "sales" })} />
                    <Line label={`− ${tx("Discounts")}`} value={money(p.discounts)} indent />
                    <Line label={`− ${tx("Sales returns")}`} value={money(p.returns)} indent />
                    <Line label={tx("Revenue")} value={money(p.revenue)} strong to={period.link("/finance", { tab: "sales" })} />
                    <Line label={`− ${tx("Cost of goods sold")}`} value={money(p.costOfGoods)} indent />
                    <Line label={tx("Gross profit")} value={money(p.grossProfit)} strong />
                    {p.expensesByCategory.map((e) => (
                        <Line key={e.category} label={`− ${e.category}`} value={money(e.total)} indent to={period.link("/finance", { tab: "expenses", category: e.category })} />
                    ))}
                    <Line label={`− ${tx("Total expenses")}`} value={money(p.expenses)} to={period.link("/finance", { tab: "expenses" })} />
                    <Line label={tx("Operating profit")} value={money(p.operatingProfit)} strong />
                    {p.otherIncome.map((x) => (
                        <Line key={x.type} label={`+ ${typeLabel(x.type)}`} value={money(x.amount)} indent to={period.link("/finance", { tab: "in", type: x.type })} />
                    ))}
                    {p.otherExpenses.map((x) => (
                        <Line key={x.type} label={`− ${typeLabel(x.type)}`} value={money(x.amount)} indent to={period.link("/finance", { tab: "out", type: x.type })} />
                    ))}
                    <div className="mt-2 border-t-2 border-line pt-2">
                        <Line label={tx("Net profit")} value={money(p.netProfit)} strong tone={p.netProfit < 0 ? "text-danger" : "text-success"} />
                    </div>
                </div>
                <p className="text-xs text-fg-muted">{tx("Revenue is counted when a sale is made (paid or on credit), cost of goods at the average cost at that time. Capital, loans, advances, refunds and transfers never appear here.")}</p>
            </CardBody>
        </Card>
    );
}

/* ─── 12. Financial reports ───────────────────────────────────────────────────────────────────── */

function PeriodReport({ period }) {
    const money = useMoney();
    const account = useAccountLabel();
    const { data: r, error, reload } = useApiQuery(`/finance/report${qs(period.query)}`, { staleMs: 10_000 });
    if (!r) return <Loading error={error} reload={reload} />;
    const label = period.from ? `${period.from} – ${period.to}` : tx("All time");
    const exportCsv = () =>
        downloadCsv(`financial-report-${period.from || "all"}-${period.to || "all"}.csv`, ["Account", "Opening", "Received", "Paid", "Transfers", "Opening entries", "Closing"], [
            ...r.accounts.map((a) => [account(a.account), a.opening, a.received, a.paid, a.transfers, a.openingEntries, a.closing]),
            ["All accounts", r.openingBalance, r.received, r.paid, 0, r.openingEntries, r.closingBalance],
            [],
            ["Total revenue", r.revenue],
            ["Total expenses", r.expenses],
            ["Net profit", r.netProfit],
        ]);
    return (
        <Card className="print:border-0 print:shadow-none">
            <CardBody className="space-y-5 p-6 sm:p-8">
                <DocumentHeader title={tx("Financial report")} number={label} date={new Date()} />
                <div className="flex justify-end gap-2 print:hidden">
                    <ExportButton onClick={exportCsv} />
                    <Button size="sm" variant="secondary" leftIcon={Printer} onClick={() => window.print()}>
                        {tx("Print / PDF")}
                    </Button>
                </div>
                <div className="grid gap-x-10 sm:grid-cols-2">
                    <div>
                        <p className="mb-1 text-xs font-semibold text-fg-subtle uppercase">{tx("Money")}</p>
                        <Line label={tx("Opening balance")} value={money(r.openingBalance)} to={period.link("/finance", { tab: "ledger" })} />
                        <Line label={`+ ${tx("Total money received")}`} value={money(r.received)} tone="text-success" to={period.link("/finance", { tab: "in" })} />
                        <Line label={`− ${tx("Total money paid")}`} value={money(r.paid)} tone="text-danger" to={period.link("/finance", { tab: "out" })} />
                        <Line label={`= ${tx("Net cash movement")}`} value={money(r.netMovement)} strong />
                        {r.openingEntries !== 0 && <Line label={`+ ${tx("Opening balances entered")}`} value={money(r.openingEntries)} />}
                        <Line label={tx("Closing balance")} value={money(r.closingBalance)} strong to={period.link("/finance", { tab: "ledger" })} />
                    </div>
                    <div>
                        <p className="mb-1 text-xs font-semibold text-fg-subtle uppercase">{tx("Profit")}</p>
                        <Line label={tx("Total revenue")} value={money(r.revenue)} to={period.link("/finance", { tab: "sales" })} />
                        <Line label={tx("Total expenses")} value={money(r.expenses)} to={period.link("/finance", { tab: "expenses" })} />
                        <Line label={tx("Net profit")} value={money(r.netProfit)} strong tone={r.netProfit < 0 ? "text-danger" : "text-success"} to={period.link("/finance", { tab: "pnl" })} />
                    </div>
                </div>
                <div className="overflow-hidden rounded-xl border border-line">
                    <Table
                        rows={r.accounts.map((a) => ({ ...a, id: a.account }))}
                        columns={[
                            { key: "account", header: tx("Account"), render: (a) => <Link to={period.link("/finance", { tab: "accounts", account: a.account })} className="font-medium hover:underline">{account(a.account)}</Link> },
                            { key: "opening", header: tx("Opening"), className: "text-right tabular", render: (a) => money(a.opening) },
                            { key: "received", header: tx("Received"), className: "text-right text-success tabular", render: (a) => money(a.received) },
                            { key: "paid", header: tx("Paid"), className: "text-right text-danger tabular", render: (a) => money(a.paid) },
                            { key: "transfers", header: tx("Transfers"), className: "text-right tabular", hideBelow: "md", render: (a) => money(a.transfers) },
                            { key: "closing", header: tx("Closing"), className: "text-right font-semibold tabular", render: (a) => money(a.closing) },
                        ]}
                    />
                </div>
                <p className="text-xs text-fg-muted">{tx("Closing = opening + received − paid + transfers + opening balances entered. Transfers between your own accounts add up to zero.")}</p>
            </CardBody>
        </Card>
    );
}
