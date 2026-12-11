/**
 * Customers list (dashboard) and a customer's profile: invoices, debt, payments, wallet and statement.
 */
import { useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeftRight, Printer, CalendarClock, StickyNote, UserCog, UserRound, KeyRound, AlertTriangle, BadgeCheck, CalendarX2, Coins, FileText, HandCoins, History, Pencil, Percent, Plus, ReceiptText, ShoppingCart, UserPlus, Users, Wallet } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Badge, Button, Card, CardBody, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, Pagination, SearchInput, Segmented, Select, Skeleton, Table, TabPanel, Tabs, Textarea, CountUp } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { StatCard } from "../products/components.jsx";
import { CustomerFormDialog, InvoiceCard, InvoiceGrid, ReceivePaymentForm } from "./components.jsx";
import { CustomerInsights } from "./Insights.jsx";
import { AgreementBanner, AgreementCard, AgreementDialog, RemoveAgreementDialog, UpcomingPanel, useAgreements } from "./DebtManagement.jsx";
import { AccountRulesBanner, ActivityPanel, CustomerDiscountDialog, DebtDialog, ManageCustomerDialog, NotesPanel, OverviewCards } from "./CustomerManage.jsx";
import { useMoney, useT } from "./shared.js";
import { CustomerHero, CustomerPaymentCard, RecentInvoices } from "./CustomerProfileParts.jsx";
import { CustomerWalletPanel } from "./CustomerWallet.jsx";
import { CustomerCard, CustomersHero } from "./CustomersListParts.jsx";
import { tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";

/* ─── Dashboard ─────────────────────────────────────────────────────────────── */

export function CustomersDashboard() {
    const t = useT();
    useDocumentTitle(t("customers.title"));
    const { can } = useAuth();
    const money = useMoney();
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const [search, setSearch] = useState(params.get("q") ?? "");
    const [creating, setCreating] = useState(false);
    const q = useDebounce(search.trim(), 300);
    const debts = can("customers:debts");
    const get = (k, d) => params.get(k) ?? d;
    const set = (k, v) => {
        const n = new URLSearchParams(params);
        v ? n.set(k, v) : n.delete(k);
        if (k !== "page") n.delete("page");
        setParams(n, { replace: true });
    };
    const status = debts ? get("status", "all") : "all";
    const sort = get("sort", debts ? "debt" : "recent");
    const { data, error, loading, fetching, reload } = useApiQuery(`/customers${qs({ search: q, status, sort, page: get("page", "1"), limit: 24 })}`, { staleMs: 5_000 });
    const { data: sum } = useApiQuery(debts ? "/customers/summary" : null, {
        staleMs: 5_000,
    });

    return (
        <div>
            <PageHeader
                eyebrow={t("common.customers")}
                title={t("customers.title")}
                description={t("customers.subtitle")}
                actions={
                    <>
                        {can("customers:create") && (
                            <Button leftIcon={UserPlus} onClick={() => setCreating(true)}>
                                {t("customers.add")}
                            </Button>
                        )}
                    </>
                }
            />
            {debts && <CustomersHero sum={sum} />}
            {debts && (
                <div className="stagger mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <StatCard icon={Coins} tone="success" label={t("customers.kpiCollected")} value={sum && <CountUp value={sum.totalCollected} format={money} />} hint={sum && `${t("common.today")}: ${money(sum.collectedToday)}`} />
                    <StatCard icon={AlertTriangle} tone="warning" label={t("customers.kpiWithDebt")} value={sum && <CountUp value={sum.customersWithDebt} format={(v) => Math.round(v)} />} to="/customers?status=debt" />
                    <StatCard icon={BadgeCheck} tone="success" label={t("customers.kpiPaid")} value={sum && <CountUp value={sum.customersFullyPaid} format={(v) => Math.round(v)} />} to="/customers?status=paid" />
                    <StatCard
                        icon={CalendarX2}
                        tone="danger"
                        label={t("customers.kpiOverdue")}
                        value={sum && <CountUp value={sum.overdueAmount} format={money} />}
                        hint={sum && `${sum.overdueInvoices} ${t("common.invoices").toLowerCase()}`}
                        to={can("reports:finance") ? "/finance?tab=overdue" : undefined}
                    />
                </div>
            )}
            {debts && <CustomerInsights />}
            <Card>
                {debts && (
                    <div className="flex flex-wrap gap-2 border-b border-line px-4 pt-4 pb-3" role="radiogroup" aria-label={t("common.status")}>
                        {[
                            { value: "all", label: t("customers.allStatuses"), count: sum?.customers, dot: "bg-[linear-gradient(135deg,var(--brand-cyan),var(--brand-blue))]" },
                            { value: "debt", label: t("customers.withDebt"), count: sum?.customersWithDebt, dot: "bg-danger" },
                            { value: "overdue", label: t("customers.overdueOnly"), dot: "bg-warning" },
                            { value: "paid", label: t("customers.fullyPaid"), count: sum?.customersFullyPaid, dot: "bg-success" },
                            { value: "credit", label: t("customers.withCredit"), dot: "bg-special" },
                        ].map((o) => {
                            const on = status === o.value;
                            return (
                                <button
                                    key={o.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={on}
                                    onClick={() => set("status", o.value === "all" ? "" : o.value)}
                                    className={cn(
                                        "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition",
                                        on ? "border-transparent bg-[linear-gradient(100deg,var(--brand-blue),var(--brand-violet))] text-white shadow-[0_8px_20px_-10px_rgb(61_77_255/0.9)]" : "border-line bg-surface text-fg-muted hover:border-line-strong hover:text-fg"
                                    )}
                                >
                                    <span className={cn("size-2 rounded-full", on ? "bg-white" : o.dot)} aria-hidden />
                                    {o.label}
                                    {o.count !== undefined && <span className={cn("rounded-full px-1.5 text-xs tabular", on ? "bg-white/20" : "bg-surface-2")}>{o.count}</span>}
                                </button>
                            );
                        })}
                    </div>
                )}
                <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
                    <SearchInput value={search} onChange={setSearch} placeholder={t("customers.searchPlaceholder")} />
                    <Select
                        aria-label={tx("Sort")}
                        value={sort}
                        onChange={(e) => set("sort", e.target.value)}
                        options={[
                            ...(debts ? [{ value: "debt", label: t("customers.sortDebt") }] : []),
                            { value: "recent", label: t("customers.sortRecent") },
                            { value: "name", label: t("customers.sortName") },
                            ...(debts ? [{ value: "paid", label: t("customers.sortPaid") }] : []),
                        ]}
                    />
                </div>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading ? (
                    <div className="fit-cards gap-3 p-4">
                        {Array.from({ length: 6 }, (_, i) => (
                            <Skeleton key={i} className="h-36" />
                        ))}
                    </div>
                ) : !data.items.length ? (
                    <EmptyState icon={Users} title={q ? t("common.noResults") : t("customers.empty")} description={t("customers.emptyHint")} />
                ) : (
                    <>
                        <div className={cn("fit-cards gap-3 p-4", fetching && "opacity-60")}>
                            {data.items.map((c, i) => (
                                <CustomerCard key={c.id} c={c} debts={debts} index={i} onOpen={() => navigate(`/customers/${c.id}`)} />
                            ))}
                        </div>
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={(p) => set("page", String(p))} label={t("common.customers").toLowerCase()} />
                    </>
                )}
            </Card>
            {creating && <CustomerFormDialog open onClose={() => setCreating(false)} onSaved={(c) => navigate(`/customers/${c.id}`)} onPickExisting={(c) => navigate(`/customers/${c.id}`)} />}
        </div>
    );
}

/* ─── Profile ───────────────────────────────────────────────────────────────── */

export function CustomerProfile() {
    const t = useT();
    const { id } = useParams();
    const { can } = useAuth();
    const fmt = useFormat();
    const money = useMoney();
    const { data, error, reload } = useApiQuery(`/customers/${id}`, {
        staleMs: 3_000,
    });
    const c = data?.customer;
    useDocumentTitle(c?.name ?? t("common.customer"));
    const [params, setParams] = useSearchParams();
    const tab = params.get("tab") || "overview";
    const setTab = (v) =>
        setParams(
            (p) => {
                const n = new URLSearchParams(p);
                n.set("tab", v);
                return n;
            },
            { replace: true }
        );
    const [invoiceFilter, setInvoiceFilter] = useState("all");
    const [editing, setEditing] = useState(false);
    const [managing, setManaging] = useState(false);
    const [discounting, setDiscounting] = useState(false);
    const [debtOf, setDebtOf] = useState(null); // invoice whose due date / note is being set
    const [paying, setPaying] = useState(null); // null | [] | [sales]
    const [agreementEdit, setAgreementEdit] = useState(false);
    const [agreementRemove, setAgreementRemove] = useState(false);
    const [selected, setSelected] = useState({});
    const debts = can("customers:debts");
    const agreements = useAgreements(id, debts);

    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!c) return <Skeleton className="h-64" />;

    const refresh = () => {
        reload();
        agreements.reload();
    };
    const active = agreements.data?.active ?? null;
    const selectedSales = Object.values(selected);
    const canPay = can("payments:receive") && debts;
    const tabs = [
        { value: "overview", label: t("debt.tabs.overview"), icon: UserRound },
        ...(debts
            ? [
                  { value: "invoices", label: t("debt.tabs.invoices"), icon: FileText },
                  { value: "debt", label: t("debt.tabs.debt"), icon: Wallet },
                  { value: "transactions", label: t("debt.tabs.transactions"), icon: ArrowLeftRight },
                  { value: "wallet", label: t("wallet.title"), icon: Wallet, count: c.wallet > 0 ? 1 : 0 },
                  { value: "payments", label: t("debt.tabs.payments"), icon: ReceiptText },
                  { value: "upcoming", label: t("debt.tabs.upcoming"), icon: CalendarClock, count: active && ["due", "overdue"].includes(active.state) ? 1 : 0 },
              ]
            : []),
        { value: "notes", label: t("account.notesTab"), icon: StickyNote },
        ...(debts ? [{ value: "activity", label: t("account.activityTab"), icon: History }] : []),
    ];

    return (
        <div>
            <PageHeader
                eyebrow={t("common.customer")}
                title={c.name}
                actions={
                    <>
                        {can("customers:restrict") && !c.isSystem && (
                            <Button leftIcon={UserCog} onClick={() => setManaging(true)}>
                                {t("account.manage")}
                            </Button>
                        )}
                        {can("customers:discount") && !c.isSystem && (
                            <Button variant="secondary" leftIcon={Percent} onClick={() => setDiscounting(true)}>
                                {t("customers.discountTitle")} · {c.discountPercent ?? 0}%
                            </Button>
                        )}
                        {can("customers:edit") && (
                            <Button variant="secondary" leftIcon={Pencil} onClick={() => setEditing(true)}>
                                {t("profile.edit")}
                            </Button>
                        )}
                        {debts && (
                            <Button variant="secondary" leftIcon={FileText} to={`/customers/${c.id}/statement`}>
                                {t("profile.statement")}
                            </Button>
                        )}
                        {can("sales:sell") && (
                            <Button variant="secondary" leftIcon={Plus} to={`/sales/new?customer=${c.id}`}>
                                {t("profile.newSale")}
                            </Button>
                        )}
                        {canPay && (
                            <Button leftIcon={HandCoins} onClick={() => setPaying([])}>
                                {t("profile.receivePayment")}
                            </Button>
                        )}
                    </>
                }
            />

            <CustomerHero customer={c} debts={debts} agreement={active} onPay={canPay ? () => setPaying([]) : undefined} />
            {debts && (
                <div className="stagger mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <StatCard icon={ShoppingCart} tone="accent" label={t("profile.totalPurchases")} value={money(c.totalPurchases)} hint={c.lastPurchaseAt ? `${t("profile.lastPurchase")}: ${fmt.date(c.lastPurchaseAt)}` : undefined} />
                    <StatCard icon={FileText} tone="info" label={t("common.invoices")} value={c.salesCount} />
                    <StatCard icon={Coins} tone="success" label={t("profile.totalPaid")} value={money(c.totalPaid)} hint={c.lastPaymentAt ? fmt.date(c.lastPaymentAt) : undefined} />
                    <StatCard icon={CalendarClock} tone={active?.state === "overdue" ? "danger" : "accent"} label={t("debt.nextPayment")} value={active?.dueDate ? fmt.date(`${active.dueDate}T12:00:00`) : t("debt.noDate")} hint={active?.expectedAmount != null ? money(active.expectedAmount) : undefined} />
                </div>
            )}
            <AccountRulesBanner customer={c} />
            {debts && <AgreementBanner agreement={active} onPay={canPay ? () => setPaying([]) : undefined} onChange={canPay ? () => setAgreementEdit(true) : undefined} />}

            <Tabs items={tabs} value={tab} onChange={setTab} idBase="customer" label={tx("Customer sections")} className="mb-4" />
            <TabPanel idBase="customer" value={tab}>
                {tab === "overview" && (
                    <>
                        {debts && <OverviewCards key={c.balance} customerId={c.id} />}
                        {debts && <RecentInvoices customerId={c.id} onSeeAll={() => setTab("invoices")} />}
                        {!c.isSystem && <CustomerLoginCard customer={c} />}
                    </>
                )}
                {tab === "invoices" && (
                    <Card>
                        <div className="border-b border-line px-5 py-3">
                            <Segmented
                                label={t("common.status")}
                                size="sm"
                                value={invoiceFilter}
                                onChange={setInvoiceFilter}
                                options={[
                                    { value: "all", label: t("common.all") },
                                    { value: "open", label: t("debt.unpaid") },
                                    { value: "overdue", label: t("account.overdueTab") },
                                ]}
                            />
                        </div>
                        <InvoicesTable key={invoiceFilter} customerId={c.id} status={invoiceFilter} onDebt={invoiceFilter === "all" ? undefined : setDebtOf} emptyText={invoiceFilter === "all" ? t("profile.noPurchases") : invoiceFilter === "open" ? t("profile.noOpen") : t("account.noOverdue")} />
                    </Card>
                )}
                {tab === "debt" && (
                    <div className="space-y-5">
                        <Card>
                            <CardBody className="space-y-4">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div>
                                        <p className="text-xs text-fg-subtle uppercase">{t("debt.outstanding")}</p>
                                        <p className={cn("text-3xl font-bold tabular", c.debt > 0 ? "text-danger" : "text-success")}>{money(c.debt)}</p>
                                        {c.storeCredit > 0 && <p className="text-sm text-accent-ink">{t("customers.storeCredit")}: {money(c.storeCredit)}</p>}
                                    </div>
                                    {canPay && c.debt > 0 && (
                                        <Button size="lg" leftIcon={HandCoins} onClick={() => setPaying([])}>
                                            {t("debt.registerPayment")}
                                        </Button>
                                    )}
                                </div>
                                <AgreementCard agreement={active} onChange={() => setAgreementEdit(true)} onRemove={() => setAgreementRemove(true)} />
                            </CardBody>
                        </Card>
                        <Card>
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
                                <p className="text-sm font-semibold text-fg">{t("debt.unpaidInvoices")}</p>
                                {canPay && selectedSales.length > 0 && (
                                    <span className="flex items-center gap-3">
                                        <span className="text-sm text-fg">
                                            {selectedSales.length} · {money(selectedSales.reduce((s, x) => s + x.balanceDue, 0))}
                                        </span>
                                        <Button size="sm" leftIcon={HandCoins} onClick={() => setPaying(selectedSales)}>
                                            {t("profile.paySelected")}
                                        </Button>
                                    </span>
                                )}
                            </div>
                            <InvoicesTable customerId={c.id} status="open" selectable={canPay} selected={selected} onSelect={setSelected} onDebt={setDebtOf} emptyText={t("profile.noOpen")} />
                        </Card>
                    </div>
                )}
                {tab === "transactions" && (
                    <Card>
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
                            <p className="text-sm font-semibold text-fg">{t("debt.transactionStatement")}</p>
                            <Button size="sm" variant="secondary" leftIcon={Printer} to={`/customers/${c.id}/statement?print=1`}>
                                {t("common.print")}
                            </Button>
                        </div>
                        <LedgerTable customerId={c.id} />
                    </Card>
                )}
                {tab === "wallet" && <CustomerWalletPanel customer={c} onChanged={refresh} />}
                {tab === "payments" && (
                    <Card>
                        <PaymentsTable customerId={c.id} onChanged={refresh} />
                    </Card>
                )}
                {tab === "upcoming" && (
                    <Card>
                        <UpcomingPanel data={agreements.data} onChange={() => setAgreementEdit(true)} onRemove={() => setAgreementRemove(true)} />
                    </Card>
                )}
                {tab === "notes" && (
                    <Card>
                        <NotesPanel customerId={c.id} />
                    </Card>
                )}
                {tab === "activity" && (
                    <Card>
                        <ActivityPanel customerId={c.id} />
                    </Card>
                )}
            </TabPanel>

            {editing && <CustomerFormDialog open customer={c} onClose={() => setEditing(false)} onSaved={() => reload()} />}
            {managing && <ManageCustomerDialog open customer={c} onClose={() => setManaging(false)} onSaved={() => reload()} />}
            {discounting && <CustomerDiscountDialog open customer={c} onClose={() => setDiscounting(false)} onSaved={() => reload()} />}
            {debtOf && <DebtDialog open customerId={c.id} sale={debtOf} onClose={() => setDebtOf(null)} onDone={() => reload()} />}
            {agreementEdit && <AgreementDialog open customerId={c.id} agreement={active} onClose={() => setAgreementEdit(false)} onDone={refresh} />}
            {agreementRemove && <RemoveAgreementDialog open customerId={c.id} onClose={() => setAgreementRemove(false)} onDone={refresh} />}
            <Dialog open={Boolean(paying)} onClose={() => setPaying(null)} icon={HandCoins} size="lg" title={t("payment.title")} description={`${c.name} · ${t("customers.currentDebt")}: ${money(c.debt)}`}>
                {paying && (
                    <div className="pb-3">
                        <ReceivePaymentForm
                            customer={c}
                            preselect={paying}
                            withAgreement
                            currentAgreement={active}
                            onCancel={() => setPaying(null)}
                            onDone={() => {
                                // Stay on the profile: the new payment shows in the history.
                                setPaying(null);
                                setSelected({});
                                refresh();
                                setTab("payments");
                            }}
                        />
                    </div>
                )}
            </Dialog>
        </div>
    );
}

function InvoicesTable({ customerId, status, selectable, selected = {}, onSelect, onDebt, emptyText }) {
    const t = useT();
    const navigate = useNavigate();
    const { can } = useAuth();
    const [page, setPage] = useState(1);
    const { data, loading } = useApiQuery(`/customers/${customerId}/invoices${qs({ status, page, limit: 15 })}`, { staleMs: 3_000 });
    if (loading || !data) return <Skeleton className="m-5 h-40" />;
    if (!data.items.length) return <EmptyState compact icon={FileText} title={emptyText} />;
    const debtAction = onDebt && (can("customers:restrict") || can("customers:edit"));
    const toggle = (s, on) => onSelect((m) => (on ? { ...m, [s.id]: s } : Object.fromEntries(Object.entries(m).filter(([k]) => k !== s.id))));
    return (
        <>
            <InvoiceGrid>
                {data.items.map((s) => (
                    <InvoiceCard
                        key={s.id}
                        sale={s}
                        showCustomer={false}
                        onOpen={() => navigate(`/sales/${s.id}`)}
                        selectable={selectable && s.balanceDue > 0}
                        selected={Boolean(selected[s.id])}
                        onSelect={(on) => toggle(s, on)}
                        action={
                            debtAction && s.balanceDue > 0 ? (
                                <Button size="sm" variant="ghost" leftIcon={CalendarClock} onClick={() => onDebt(s)}>
                                    {t("account.debtButton")}
                                </Button>
                            ) : null
                        }
                    />
                ))}
            </InvoiceGrid>
            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={t("common.invoices").toLowerCase()} />
        </>
    );
}

export function PaymentsTable({ customerId, onChanged, view = "grid" }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const toast = useToast();
    const { can } = useAuth();
    const navigate = useNavigate();
    const [page, setPage] = useState(1);
    const [reversing, setReversing] = useState(null);
    const [reason, setReason] = useState("");
    const { data, loading, reload } = useApiQuery(`/customers/${customerId}/payments${qs({ page, limit: 15 })}`, { staleMs: 3_000 });
    const reverse = useAction(async () => {
        try {
            await api.post(`/payments/${reversing.id}/reverse`, { reason });
            ["/customers", "/sales", "/payments", "/finance"].forEach(invalidate);
            toast.success(t("payment.reversed"), reversing.receiptNumber);
            setReversing(null);
            setReason("");
            reload();
            onChanged?.();
        } catch (err) {
            toast.fromError(err, err.message);
            return false;
        }
    });
    if (loading || !data) return <Skeleton className="m-5 h-40" />;
    const columns = [
        {
            key: "rct",
            header: t("common.receipt"),
            render: (p) => <span className="font-mono text-sm">{p.receiptNumber}</span>,
        },
        {
            key: "date",
            header: t("common.date"),
            render: (p) => fmt.date(p.paidAt),
        },
        {
            key: "amount",
            header: t("common.amount"),
            render: (p) => <span className={cn("font-semibold tabular", p.reversed ? "text-fg-subtle line-through" : "text-success")}>{money(p.amount)}</span>,
        },
        {
            key: "method",
            header: t("common.method"),
            hideBelow: "sm",
            render: (p) => t(`methods.${p.method}`),
        },
        {
            key: "applied",
            header: t("receipt.appliedTo"),
            hideBelow: "md",
            render: (p) => (
                <span className="block text-xs text-fg-muted">
                    {p.allocations.map((a) => `${a.invoiceNumber} (${money(a.amount)})`).join(", ") || (p.creditAdded ? t("customers.storeCredit") : "—")}
                    {p.notes && <span className="block text-fg-subtle">“{p.notes}”</span>}
                </span>
            ),
        },
        {
            key: "after",
            header: t("debt.debtAfter"),
            render: (p) => (p.balanceAfter === null ? "—" : <span className={cn("tabular", p.balanceAfter > 0 ? "text-danger" : "text-success")}>{p.balanceAfter < 0 ? `+${money(-p.balanceAfter)}` : money(p.balanceAfter)}</span>),
        },
        {
            key: "next",
            header: t("debt.nextPayment"),
            hideBelow: "md",
            render: (p) => (p.nextPaymentDate ? <span className="text-xs">{fmt.date(p.nextPaymentDate)}{p.nextPaymentAmount !== null && <span className="block text-fg-muted">{money(p.nextPaymentAmount)}</span>}</span> : "—"),
        },
        {
            key: "by",
            header: t("common.employee"),
            hideBelow: "lg",
            render: (p) => p.receivedBy.name,
        },
        {
            key: "actions",
            header: <span className="sr-only">{tx("Actions")}</span>,
            className: "text-right",
            render: (p) =>
                p.reversed ? (
                    <Badge>{t("payment.reversed")}</Badge>
                ) : can("payments:reverse") ? (
                    <Button
                        size="xs"
                        variant="ghost"
                        onClick={(e) => {
                            e.stopPropagation();
                            setReversing(p);
                        }}
                    >
                        {t("payment.reverse")}
                    </Button>
                ) : null,
        },
    ];
    return (
        <>
            {view === "table" ? (
                <Table caption={t("profile.payments")} columns={columns} rows={data.items} onRowClick={(p) => navigate(`/payments/${p.id}`)} empty={<EmptyState compact icon={ReceiptText} title={t("profile.noPayments")} />} />
            ) : data.items.length ? (
                <InvoiceGrid>
                    {data.items.map((p) => (
                        <CustomerPaymentCard key={p.id} payment={p} onOpen={() => navigate(`/payments/${p.id}`)} onReverse={can("payments:reverse") ? () => setReversing(p) : undefined} />
                    ))}
                </InvoiceGrid>
            ) : (
                <EmptyState compact icon={ReceiptText} title={t("profile.noPayments")} />
            )}
            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={t("profile.payments").toLowerCase()} />
            <ConfirmDialog
                open={Boolean(reversing)}
                onClose={() => setReversing(null)}
                onConfirm={() => reverse.run()}
                loading={reverse.loading}
                tone="danger"
                title={t("payment.reverseTitle")}
                description={reversing && `${reversing.receiptNumber} · ${money(reversing.amount)} — ${t("payment.reverseText")}`}
                confirmLabel={t("payment.reverse")}
            >
                <Field label={t("common.reason")}>
                    <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
                </Field>
            </ConfirmDialog>
        </>
    );
}

function LedgerTable({ customerId }) {
    const { data } = useApiQuery(`/customers/${customerId}/statement`, {
        staleMs: 3_000,
    });
    if (!data) return <Skeleton className="m-5 h-40" />;
    return <StatementTable statement={data.statement} />;
}

export function StatementTable({ statement }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const columns = [
        {
            key: "date",
            header: t("common.date"),
            render: (e) => <span className="whitespace-nowrap">{fmt.dateTime(e.createdAt)}</span>,
        },
        {
            key: "entry",
            header: t("statement.entry"),
            render: (e) => (
                <div className="min-w-0">
                    <p className="font-medium text-fg">
                        {t(`statement.${e.type}`)} <span className="font-mono text-xs text-fg-muted">{e.reference}</span>
                    </p>
                    <p className="text-xs text-fg-muted">
                        {translateServer(e.description)} · {e.actor.name}
                    </p>
                </div>
            ),
        },
        {
            key: "charge",
            header: t("statement.charge"),
            className: "text-right",
            render: (e) => (e.amount > 0 ? <span className="tabular text-danger">{money(e.amount)}</span> : ""),
        },
        {
            key: "credit",
            header: t("statement.credit"),
            className: "text-right",
            render: (e) => (e.amount < 0 ? <span className="tabular text-success">{money(-e.amount)}</span> : ""),
        },
        {
            key: "bal",
            header: t("statement.runningBalance"),
            className: "text-right",
            render: (e) => <span className="font-semibold tabular">{money(e.balanceAfter)}</span>,
        },
    ];
    return (
        <>
            <div className="flex flex-wrap justify-between gap-2 border-b border-line px-5 py-3 text-sm">
                <span>
                    {t("statement.opening")}: <strong className="tabular">{money(statement.openingBalance)}</strong>
                </span>
                <span>
                    {t("statement.closing")}: <strong className="tabular">{money(statement.closingBalance)}</strong>
                </span>
            </div>
            <Table caption={t("statement.title")} columns={columns} rows={statement.entries} empty={<EmptyState compact icon={History} title={t("statement.empty")} />} />
        </>
    );
}

/** Whether this customer can sign in, and a reset back to the starting password. */
function CustomerLoginCard({ customer }) {
    const t = useT();
    const toast = useToast();
    const { can } = useAuth();
    const [confirming, setConfirming] = useState(false);
    const reset = useAction(async () => {
        await api.post(`/customers/${customer.id}/login/reset`);
        toast.success(t("login.resetDone"), t("login.starting", { password: "Cu12345678" }));
        setConfirming(false);
    });
    const on = customer.login?.enabled;
    return (
        <Card className="mb-6">
            <CardBody className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                    <KeyRound className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                    {on ? (
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                            <Badge tone="success">{t("login.canSignIn")}</Badge> <span className="text-fg-muted">{customer.login.email}</span>
                        </span>
                    ) : (
                        <span className="text-fg-muted">{t("login.cannotSignIn")}</span>
                    )}
                </span>
                {on && can("customers:edit") && (
                    <Button size="sm" variant="secondary" onClick={() => setConfirming(true)}>
                        {t("login.reset")}
                    </Button>
                )}
            </CardBody>
            <ConfirmDialog
                open={confirming}
                onClose={() => setConfirming(false)}
                onConfirm={() => reset.run()}
                loading={reset.loading}
                title={t("login.resetTitle")}
                description={t("login.resetText", { password: "Cu12345678" })}
                confirmLabel={t("login.reset")}
            />
        </Card>
    );
}
