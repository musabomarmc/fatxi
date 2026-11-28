/**
 * Suppliers list (dashboard) and a supplier's profile with their purchases and statement.
 */
import { useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, Banknote, CalendarX2, FileText, History, Pencil, Phone, Plus, ReceiptText, ShoppingBag, Truck, Wallet } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { useAction, useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Badge, Button, Card, ConfirmDialog, MetricCard, Dialog, EmptyState, ErrorState, Field, Pagination, SearchInput, Select, Skeleton, Table, TabPanel, Tabs, Textarea } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { StatCard } from "../products/components.jsx";
import { PaySupplierForm, StatusBadge, SupplierFormDialog, refreshAll } from "./components.jsx";
import { BoxGrid, PurchaseCard, SupplierHero, SupplierPaymentCard } from "./SupplierProfileParts.jsx";
import { useMoney, useT } from "./shared.js";
import { tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";

/* ─── Dashboard ─────────────────────────────────────────────────────────────── */

export function SuppliersDashboard() {
    const t = useT();
    useDocumentTitle(t("suppliers.title"));
    const { can } = useAuth();
    const fmt = useFormat();
    const money = useMoney();
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const [search, setSearch] = useState(params.get("q") ?? "");
    const [creating, setCreating] = useState(false);
    const q = useDebounce(search.trim(), 300);
    const debts = can("suppliers:debts");
    const get = (k, d) => params.get(k) ?? d;
    const set = (k, v) => {
        const n = new URLSearchParams(params);
        v ? n.set(k, v) : n.delete(k);
        if (k !== "page") n.delete("page");
        setParams(n, { replace: true });
    };
    const status = debts ? get("status", "all") : "all";
    const sort = get("sort", debts ? "owed" : "recent");
    const { data, error, loading, fetching, reload } = useApiQuery(`/suppliers${qs({ search: q, status, sort, page: get("page", "1"), limit: 24 })}`, { staleMs: 5_000 });
    const { data: sum } = useApiQuery(debts ? "/suppliers/summary" : null, { staleMs: 5_000 });

    return (
        <div>
            <PageHeader
                eyebrow={t("nav")}
                title={t("suppliers.title")}
                description={t("suppliers.subtitle")}
                actions={
                    <>
                        {can("purchases:create") && (
                            <Button variant="secondary" leftIcon={ShoppingBag} to="/purchases/new">
                                {t("newPurchase.title")}
                            </Button>
                        )}
                        {can("suppliers:create") && (
                            <Button leftIcon={Plus} onClick={() => setCreating(true)}>
                                {t("suppliers.add")}
                            </Button>
                        )}
                    </>
                }
            />
            {debts && (
                <div className="fit-stats mb-6 gap-3">
                    <StatCard icon={Wallet} tone="danger" label={t("suppliers.kpiOwed")} value={sum && money(sum.totalOwed)} hint={sum && t("suppliers.kpiOwedHint", { count: sum.suppliersOwed })} to="/suppliers?status=owed" />
                    <StatCard icon={ShoppingBag} tone="accent" label={t("suppliers.kpiMonth")} value={sum && money(sum.purchasesThisMonth)} hint={sum && t("suppliers.kpiMonthHint", { count: sum.purchasesThisMonthCount })} to={can("purchases:view") ? "/purchases" : undefined} />
                    <StatCard icon={CalendarX2} tone="warning" label={t("suppliers.kpiOverdue")} value={sum && money(sum.overdueAmount)} hint={sum && t("suppliers.kpiOverdueHint", { count: sum.overdueCount })} to={can("purchases:view") ? "/purchases?status=overdue" : undefined} />
                    <StatCard icon={Banknote} tone="success" label={t("suppliers.kpiAdvances")} value={sum && money(sum.totalAdvances)} to="/suppliers?status=advance" />
                </div>
            )}
            <Card>
                <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                    <SearchInput value={search} onChange={setSearch} placeholder={t("suppliers.searchPlaceholder")} />
                    {debts && (
                        <Select
                            aria-label={t("common.status")}
                            value={status}
                            onChange={(e) => set("status", e.target.value === "all" ? "" : e.target.value)}
                            options={[
                                { value: "all", label: t("suppliers.all") },
                                { value: "owed", label: t("suppliers.owed") },
                                { value: "advance", label: t("suppliers.withAdvance") },
                            ]}
                        />
                    )}
                    <Select
                        aria-label={tx("Sort")}
                        value={sort}
                        onChange={(e) => set("sort", e.target.value)}
                        options={[...(debts ? [{ value: "owed", label: t("suppliers.sortOwed") }] : []), { value: "recent", label: t("suppliers.sortRecent") }, { value: "name", label: t("suppliers.sortName") }]}
                    />
                </div>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading ? (
                    <div className="fit-cards gap-3 p-4">
                        {Array.from({ length: 6 }, (_, i) => (
                            <Skeleton key={i} className="h-32" />
                        ))}
                    </div>
                ) : !data.items.length ? (
                    <EmptyState icon={Truck} title={q ? t("common.noResults") : t("suppliers.empty")} description={t("suppliers.emptyHint")} />
                ) : (
                    <>
                        <div className={cn("fit-cards gap-3 p-4", fetching && "opacity-60")}>
                            {data.items.map((s) => (
                                <button key={s.id} type="button" onClick={() => navigate(`/suppliers/${s.id}`)} className="rounded-2xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                                    <Card interactive className={cn("h-full p-4", s.owed > 0 && "border-danger/30")}>
                                        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                                            <div className="min-w-[10rem] flex-1">
                                                <p className="flex flex-wrap items-center gap-2 font-semibold [overflow-wrap:anywhere] text-fg">
                                                    {s.name}
                                                    {s.isSystem && <Badge tone="info">{t("common.systemRecord")}</Badge>}
                                                </p>
                                                <p className="flex items-center gap-1 text-sm text-fg-muted">
                                                    <Phone className="size-3.5" aria-hidden />
                                                    {s.phone || "—"}
                                                </p>
                                            </div>
                                            {debts && <StatusBadge status={s.status} />}
                                        </div>
                                        <dl className="grid grid-cols-2 gap-2 text-sm">
                                            {debts && (
                                                <div>
                                                    <dt className="text-xs text-fg-subtle">{s.advance > 0 ? t("suppliers.advance") : t("suppliers.weOwe")}</dt>
                                                    <dd className={cn("font-semibold tabular", s.owed > 0 ? "text-danger" : s.advance > 0 ? "text-accent-ink" : "text-fg")}>{money(s.advance > 0 ? s.advance : s.owed)}</dd>
                                                </div>
                                            )}
                                            <div className={cn(!debts && "col-span-2")}>
                                                <dt className="text-xs text-fg-subtle">{t("suppliers.lastPurchase")}</dt>
                                                <dd className="text-fg">{s.lastPurchaseAt ? fmt.date(s.lastPurchaseAt) : t("suppliers.never")}</dd>
                                            </div>
                                        </dl>
                                    </Card>
                                </button>
                            ))}
                        </div>
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={(p) => set("page", String(p))} label={t("suppliers.title").toLowerCase()} />
                    </>
                )}
            </Card>
            {creating && <SupplierFormDialog open onClose={() => setCreating(false)} onSaved={(s) => navigate(`/suppliers/${s.id}`)} onPickExisting={(s) => navigate(`/suppliers/${s.id}`)} />}
        </div>
    );
}

/* ─── Profile ───────────────────────────────────────────────────────────────── */

export function SupplierProfile() {
    const t = useT();
    const { id } = useParams();
    const { can } = useAuth();
    const fmt = useFormat();
    const money = useMoney();
    const navigate = useNavigate();
    const { data, error, reload } = useApiQuery(`/suppliers/${id}`, { staleMs: 3_000 });
    const s = data?.supplier;
    useDocumentTitle(s?.name ?? t("common.supplier"));
    const [tab, setTab] = useState("open");
    const [editing, setEditing] = useState(false);
    const [paying, setPaying] = useState(null);
    const debts = can("suppliers:debts");

    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!s) return <Skeleton className="h-64" />;

    const tabs = [
        ...(debts ? [{ value: "open", label: t("profile.openPurchases"), icon: AlertTriangle }] : []),
        ...(can("purchases:view") || debts ? [{ value: "purchases", label: t("profile.purchases"), icon: ShoppingBag }] : []),
        ...(debts ? [{ value: "payments", label: t("profile.payments"), icon: ReceiptText }, { value: "ledger", label: t("profile.ledger"), icon: History }] : []),
    ];
    const current = tabs.some((x) => x.value === tab) ? tab : tabs[0]?.value;

    return (
        <div>
            <PageHeader
                eyebrow={t("common.supplier")}
                title={s.name}
                actions={
                    <>
                        {can("suppliers:edit") && (
                            <Button variant="secondary" leftIcon={Pencil} onClick={() => setEditing(true)}>
                                {t("profile.edit")}
                            </Button>
                        )}
                        {debts && (
                            <Button variant="secondary" leftIcon={FileText} to={`/suppliers/${s.id}/statement`}>
                                {t("profile.statement")}
                            </Button>
                        )}
                        {can("purchases:create") && (
                            <Button variant="secondary" leftIcon={Plus} to={`/purchases/new?supplier=${s.id}`}>
                                {t("newPurchase.title")}
                            </Button>
                        )}
                        {can("suppliers:pay") && debts && (
                            <Button leftIcon={Banknote} onClick={() => setPaying(true)}>
                                {t("pay.title")}
                            </Button>
                        )}
                    </>
                }
            />
            <SupplierHero supplier={s} debts={debts} />
            {debts && (
                <div className="fit-stats stagger mb-6 gap-3">
                    <MetricCard icon={ShoppingBag} tone="accent" label={t("profile.totalPurchases")} value={money(s.totalPurchases)} hint={t("suppliers.kpiMonthHint", { count: s.purchasesCount })} />
                    <MetricCard icon={Banknote} tone="success" label={t("profile.totalPaid")} value={money(s.totalPaid)} hint={s.lastPaymentAt ? fmt.date(s.lastPaymentAt) : undefined} />
                    <MetricCard icon={History} tone="purple" label={t("suppliers.lastPurchase")} value={s.lastPurchaseAt ? fmt.date(s.lastPurchaseAt) : t("suppliers.never")} />
                </div>
            )}
            {tabs.length > 0 && (
                <>
                    <Tabs items={tabs} value={current} onChange={setTab} idBase="supplier" label={tx("Supplier sections")} className="mb-4" />
                    <TabPanel idBase="supplier" value={current}>
                        <Card>
                            {current === "open" && <PurchasesTable supplierId={s.id} status="open" emptyText={t("profile.noOpen")} />}
                            {current === "purchases" && <PurchasesTable supplierId={s.id} status="all" emptyText={t("profile.noPurchases")} />}
                            {current === "payments" && <SupplierPaymentsTable supplierId={s.id} onChanged={reload} />}
                            {current === "ledger" && <LedgerTable supplierId={s.id} />}
                        </Card>
                    </TabPanel>
                </>
            )}
            {editing && <SupplierFormDialog open supplier={s} onClose={() => setEditing(false)} onSaved={() => reload()} />}
            <Dialog open={Boolean(paying)} onClose={() => setPaying(null)} icon={Banknote} size="lg" title={t("pay.title")} description={`${s.name} · ${t("suppliers.weOwe")}: ${money(s.owed)}`}>
                {paying && (
                    <div className="pb-3">
                        <PaySupplierForm
                            supplier={s}
                            onCancel={() => setPaying(null)}
                            onDone={(p) => {
                                setPaying(null);
                                navigate(`/supplier-payments/${p.id}`);
                            }}
                        />
                    </div>
                )}
            </Dialog>
        </div>
    );
}

export function PurchasesTable({ supplierId, status, emptyText }) {
    const t = useT();
    const navigate = useNavigate();
    const [page, setPage] = useState(1);
    const { data, loading } = useApiQuery(`/purchases${qs({ supplierId, status, page, limit: 15 })}`, { staleMs: 3_000 });
    if (loading || !data) return <BoxSkeleton />;
    return (
        <>
            {data.items.length ? (
                <BoxGrid>
                    {data.items.map((p) => (
                        <PurchaseCard key={p.id} purchase={p} onOpen={() => navigate(`/purchases/${p.id}`)} />
                    ))}
                </BoxGrid>
            ) : (
                <EmptyState compact icon={ShoppingBag} title={emptyText} />
            )}
            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={t("list.title").toLowerCase()} />
        </>
    );
}

function SupplierPaymentsTable({ supplierId, onChanged }) {
    const t = useT();
    const money = useMoney();
    const toast = useToast();
    const { can } = useAuth();
    const navigate = useNavigate();
    const [page, setPage] = useState(1);
    const [reversing, setReversing] = useState(null);
    const [reason, setReason] = useState("");
    const { data, loading, reload } = useApiQuery(`/suppliers/${supplierId}/payments${qs({ page, limit: 15 })}`, { staleMs: 3_000 });
    const reverse = useAction(async () => {
        try {
            await api.post(`/supplier-payments/${reversing.id}/reverse`, { reason });
            refreshAll();
            toast.success(t("pay.reversed"), reversing.paymentNumber);
            setReversing(null);
            setReason("");
            reload();
            onChanged?.();
        } catch (err) {
            toast.fromError(err, err.message);
            return false;
        }
    });
    if (loading || !data) return <BoxSkeleton />;
    return (
        <>
            {data.items.length ? (
                <BoxGrid>
                    {data.items.map((p) => (
                        <SupplierPaymentCard key={p.id} payment={p} onOpen={() => navigate(`/supplier-payments/${p.id}`)} onReverse={can("suppliers:reverse") ? () => setReversing(p) : undefined} />
                    ))}
                </BoxGrid>
            ) : (
                <EmptyState compact icon={ReceiptText} title={t("profile.noPayments")} />
            )}
            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={t("profile.payments").toLowerCase()} />
            <ConfirmDialog open={Boolean(reversing)} onClose={() => setReversing(null)} onConfirm={() => reverse.run()} loading={reverse.loading} tone="danger" title={t("pay.reverseTitle")} description={reversing && `${reversing.paymentNumber} · ${money(reversing.amount)} — ${t("pay.reverseText")}`} confirmLabel={t("pay.reverse")}>
                <Field label={t("common.reason")}>
                    <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
                </Field>
            </ConfirmDialog>
        </>
    );
}

const BoxSkeleton = () => (
    <div className="fit-cards gap-3.5 p-4">
        {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-48" />
        ))}
    </div>
);

function LedgerTable({ supplierId }) {
    const { data } = useApiQuery(`/suppliers/${supplierId}/statement`, { staleMs: 3_000 });
    if (!data) return <Skeleton className="m-5 h-40" />;
    return <SupplierStatementTable statement={data.statement} />;
}

export function SupplierStatementTable({ statement }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const columns = [
        { key: "date", header: t("common.date"), render: (e) => <span className="whitespace-nowrap">{fmt.dateTime(e.createdAt)}</span> },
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
        { key: "bought", header: t("statement.bought"), className: "text-right", render: (e) => (e.amount > 0 ? <span className="tabular text-danger">{money(e.amount)}</span> : "") },
        { key: "paid", header: t("statement.paid"), className: "text-right", render: (e) => (e.amount < 0 ? <span className="tabular text-success">{money(-e.amount)}</span> : "") },
        { key: "bal", header: t("statement.balance"), className: "text-right", render: (e) => <span className="font-semibold tabular">{money(e.balanceAfter)}</span> },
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
