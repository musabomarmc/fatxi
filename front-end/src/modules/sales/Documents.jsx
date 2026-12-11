/**
 * Sales documents: invoice, payment receipt, customer statement and the sales list.
 */
import { isInvoiceLocked } from "@shared/invoiceRules.js";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Ban, CheckCircle2, CircleAlert, FileText, LayoutGrid, List, Pencil, Plus, Receipt, ShoppingCart, Undo2, User, Wallet, PackageOpen } from "lucide-react";
import { qs } from "../../lib/api.js";
import { useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Badge, Button, Card, CardBody, EmptyState, ErrorState, IconButton, Input, MetricCard, Pagination, ProgressRing, SearchInput, Segmented, Skeleton, Table, TechBackdrop } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { DocumentHeader, InvoiceCard, InvoiceGrid, PrintBar, StatusBadge, CollectionBadge, CollectionPanel } from "./components.jsx";
import { StatementTable } from "./Customers.jsx";
import { ReturnDialog } from "./ReturnDialog.jsx";
import { CancelPendingDialog, CompleteDialog, TakenTick } from "./InvoiceActions.jsx";
import { useMoney, useT } from "./shared.js";
import { tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";

const Money = ({ v, className }) => {
    const money = useMoney();
    return <span className={cn("tabular", className)}>{money(v)}</span>;
};

/* ─── Invoice ───────────────────────────────────────────────────────────────── */

export function InvoiceView() {
    const t = useT();
    const { id } = useParams();
    const { state } = useLocation();
    const { can, user } = useAuth();
    const fmt = useFormat();
    const money = useMoney();
    const { data, error, reload } = useApiQuery(`/sales/${id}`, { staleMs: 3_000 });
    const [returning, setReturning] = useState(null); // null | "return" | "cancel"
    const [dialog, setDialog] = useState(null); // null | "complete" | "cancelPending"
    const s = data?.sale;
    useDocumentTitle(s ? s.invoiceNumber : t("invoice.title"));
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!s) return <Skeleton className="h-96" />;

    return (
        <div className="mx-auto max-w-3xl">
            <PrintBar>
                {can("sales:sell") ? (
                    <Button variant={state?.justSold ? "primary" : "secondary"} leftIcon={Plus} to="/sales/new">
                        {t("invoice.newSale")}
                    </Button>
                ) : null}
                {s.customer && (
                    <Button variant="secondary" leftIcon={User} to={`/customers/${s.customer.id}`}>
                        {s.customer.name}
                    </Button>
                )}
                {s.stage !== "cancelled" && s.pendingAmount > 0 && can("sales:sell") && (
                    <Button leftIcon={CheckCircle2} onClick={() => setDialog("complete")}>
                        {t("stage.complete")}
                    </Button>
                )}
                {s.stage !== "cancelled" && s.status !== "returned" && can(s.completed ? "sales:edit" : "sales:sell") && (!isInvoiceLocked(s.createdAt) || user?.role === "super_admin") && (
                    <Button variant="secondary" leftIcon={Pencil} to={`/sales/${s.id}/edit`}>
                        {t("stage.edit")}
                    </Button>
                )}
                {!s.completed && s.stage === "pending" && can("sales:sell") && (
                    <Button variant="danger-soft" leftIcon={Ban} onClick={() => setDialog("cancelPending")}>
                        {t("stage.cancel")}
                    </Button>
                )}
                {s.completed && can("sales:return") && !["returned", "cancelled"].includes(s.status) && (
                    <>
                        <Button variant="secondary" leftIcon={Undo2} onClick={() => setReturning("return")}>
                            {t("returns.returnItems")}
                        </Button>
                        <Button variant="danger-soft" leftIcon={Ban} onClick={() => setReturning("cancel")}>
                            {t("returns.cancelSale")}
                        </Button>
                    </>
                )}
            </PrintBar>
            {returning && <ReturnDialog key={returning} open sale={s} cancel={returning === "cancel"} onClose={() => setReturning(null)} onDone={() => reload()} />}
            {dialog === "complete" && <CompleteDialog open sale={s} onClose={() => setDialog(null)} onDone={() => reload()} />}
            {dialog === "cancelPending" && <CancelPendingDialog open sale={s} onClose={() => setDialog(null)} onDone={() => reload()} />}
            {s.stage === "pending" && (
                <Alert tone="warning" className="mb-4 print:hidden" title={t("stage.pendingTitle")}>
                    {s.completed ? t("stage.pendingDiff", { amount: money(s.pendingAmount) }) : t("stage.pendingNew")}
                </Alert>
            )}
            <Card className="print:border-0 print:shadow-none">
                <CardBody className="space-y-6 p-6 sm:p-8">
                    <DocumentHeader title={t("invoice.title")} number={s.invoiceNumber} date={s.createdAt} />
                    <div className="flex flex-wrap justify-between gap-4 text-sm">
                        <div>
                            <p className="text-xs text-fg-subtle uppercase">{t("common.customer")}</p>
                            <p className="font-semibold text-fg">{s.customerName}</p>
                            {s.contact?.phone ? <p className="text-fg-muted">{s.contact.phone}</p> : s.customer?.phone && <p className="text-fg-muted">{s.customer.phone}</p>}
                            {s.contact && <p className="text-xs text-fg-subtle">{s.customer?.name}</p>}
                        </div>
                        <div className="text-right">
                            <div className="flex flex-wrap justify-end gap-1.5">
                                {s.stage === "pending" && s.completed && <StatusBadge status="pending" />}
                                <StatusBadge status={s.overdue ? "overdue" : s.status} />
                                <CollectionBadge collection={s.collection} />
                            </div>
                            <p className="mt-1 text-fg-muted">
                                {t("invoice.soldBy")}: {s.soldBy.name}
                            </p>
                            {s.dueDate && s.balanceDue > 0 && (
                                <p className={cn("text-fg-muted", s.overdue && "font-medium text-danger")}>
                                    {t("common.dueDate")}: {fmt.date(s.dueDate)}
                                </p>
                            )}
                        </div>
                    </div>
                    <CollectionPanel sale={s} onChanged={() => reload()} />
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="border-b border-line text-left text-xs text-fg-subtle uppercase">
                                {s.completed && (
                                    <th className="w-16 py-2 pr-3 text-left" title={t("stage.takenHint")}>
                                        {t("stage.taken")}
                                    </th>
                                )}
                                <th className="py-2">{t("invoice.item")}</th>
                                <th className="py-2 text-right">{t("invoice.qty")}</th>
                                <th className="py-2 text-right">{t("invoice.price")}</th>
                                <th className="hidden py-2 text-right sm:table-cell print:table-cell">{t("invoice.discount")}</th>
                                <th className="py-2 text-right">{t("invoice.lineTotal")}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {s.items.map((i, n) =>
                                i.removed ? null : (
                                <tr key={n} className="border-b border-line">
                                    {s.completed && (
                                        <td className="py-2">
                                            <TakenTick sale={s} index={n} item={i} onChanged={() => reload()} />
                                        </td>
                                    )}
                                    <td className="py-2">
                                        {i.productName} <span className="text-fg-muted">· {i.levelName}</span>
                                        {i.returnedQuantity > 0 && <span className="block text-xs text-danger">{i.returnedQuantity} {t("returns.returned").toLowerCase()}</span>}
                                    </td>
                                    <td className="py-2 text-right tabular">{i.quantity}</td>
                                    <td className="py-2 text-right">
                                        <Money v={i.unitPrice} />
                                    </td>
                                    <td className="hidden py-2 text-right sm:table-cell print:table-cell">{i.discount ? <Money v={-i.discount} /> : "—"}</td>
                                    <td className="py-2 text-right font-medium">
                                        <Money v={i.lineTotal} />
                                    </td>
                                </tr>
                                )
                            )}
                        </tbody>
                    </table>
                    <dl className="ml-auto w-full max-w-xs space-y-1.5 text-sm">
                        <Line label={t("invoice.subtotal")} v={s.subtotal} />
                        {s.discount > 0 && <Line label={t("invoice.discount")} v={-s.discount} />}
                        <Line label={t("invoice.total")} v={s.total} strong />
                        {s.returnedAmount > 0 && <Line label={t("returns.returned")} v={-s.returnedAmount} className="text-danger" />}
                        {s.returnedAmount > 0 && <Line label={t("returns.netTotal")} v={s.netTotal} strong />}
                        {s.pendingAmount > 0 && <Line label={t("stage.waiting")} v={s.pendingAmount} strong className="text-warning" />}
                        {s.creditApplied > 0 && <Line label={t("invoice.creditUsed")} v={-s.creditApplied} />}
                        <Line label={t("invoice.amountPaid")} v={s.amountPaid} className="text-success" />
                        <Line label={t("invoice.balanceDue")} v={s.balanceDue} strong className={s.balanceDue > 0 ? "text-danger" : "text-success"} />
                    </dl>
                    {data.payments.length > 0 && (
                        <div>
                            <p className="mb-2 text-xs font-medium text-fg-subtle uppercase">{t("invoice.payments")}</p>
                            <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                                {data.payments.map((p) => (
                                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                                        <span>
                                            <span className="font-mono">{p.receiptNumber}</span> · {fmt.date(p.paidAt)} · {t(`methods.${p.method}`)} {p.reversed && <Badge>{t("payment.reversed")}</Badge>}
                                        </span>
                                        <Money v={p.allocations.find((a) => a.sale === s.id)?.amount ?? p.amount} className={p.reversed ? "line-through text-fg-subtle" : ""} />
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {data.returns?.length > 0 && (
                        <div>
                            <p className="mb-2 text-xs font-medium text-fg-subtle uppercase">{t("returns.list")}</p>
                            <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                                {data.returns.map((r) => (
                                    <li key={r.id} className="space-y-0.5 px-3 py-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span>
                                                <span className="font-mono">{r.returnNumber}</span> · {fmt.date(r.createdAt)} · {r.createdBy.name}
                                            </span>
                                            <Money v={-r.amount} className="text-danger" />
                                        </div>
                                        <p className="text-xs text-fg-muted">
                                            {r.items.map((x) => `${x.quantity} × ${x.productName} ${x.levelName}${x.restocked ? "" : " ⚠"}`).join(", ")} — {r.reason}
                                            {r.refundAmount > 0 && ` · ${r.refundMethod === "cash" ? t("returns.cash") : t("returns.storeCredit")}: `}
                                            {r.refundAmount > 0 && <Money v={r.refundAmount} />}
                                        </p>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {s.changes?.some((c) => c.kind !== "created") && (
                        <div className="print:hidden">
                            <p className="mb-2 text-xs font-medium text-fg-subtle uppercase">{t("stage.history")}</p>
                            <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                                {s.changes.map((c, n) => (
                                    <li key={n} className="space-y-0.5 px-3 py-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span>
                                                <span className="font-medium">{t(`stage.kinds.${c.kind}`)}</span> · {fmt.dateTime(c.at)} · {c.by}
                                            </span>
                                            {c.kind === "edit" && (
                                                <span className="tabular text-fg-muted">
                                                    {money(c.oldTotal)} → <span className="font-medium text-fg">{money(c.newTotal)}</span>
                                                </span>
                                            )}
                                        </div>
                                        {(c.summary.length > 0 || c.note) && <p className="text-xs text-fg-muted">{[...c.summary.map(translateServer), c.note].filter(Boolean).join(" · ")}</p>}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {s.notes && <p className="text-sm text-fg-muted">{s.notes}</p>}
                    <p className="text-center text-sm text-fg-muted">{t("invoice.thankYou")}</p>
                </CardBody>
            </Card>
        </div>
    );
}

const Line = ({ label, v, strong, className }) => (
    <div className={cn("flex justify-between gap-4", strong && "font-semibold text-fg", className)}>
        <dt>{label}</dt>
        <dd>
            <Money v={v} />
        </dd>
    </div>
);

/* ─── Receipt ───────────────────────────────────────────────────────────────── */

export function ReceiptView() {
    const t = useT();
    const { id } = useParams();
    const fmt = useFormat();
    const { data, error, reload } = useApiQuery(`/payments/${id}`, { staleMs: 3_000 });
    const p = data?.payment;
    useDocumentTitle(p ? p.receiptNumber : t("receipt.title"));
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!p) return <Skeleton className="h-96" />;
    return (
        <div className="mx-auto max-w-xl">
            <PrintBar>
                {p.customer && (
                    <Button variant="secondary" leftIcon={User} to={`/customers/${p.customer.id}`}>
                        {p.customer.name}
                    </Button>
                )}
            </PrintBar>
            {p.reversed && (
                <Alert tone="danger" className="mb-4" title={t("receipt.reversedBanner")}>
                    {fmt.dateTime(p.reversedAt)} · {p.reversedBy?.name} — {p.reversalReason}
                </Alert>
            )}
            <Card className="print:border-0 print:shadow-none">
                <CardBody className="space-y-6 p-6 sm:p-8">
                    <DocumentHeader title={t("receipt.title")} number={p.receiptNumber} date={p.paidAt} />
                    <div className="rounded-2xl bg-accent-soft/50 p-5 text-center">
                        <p className="text-sm text-fg-muted">{t("receipt.amount")}</p>
                        <p className={cn("text-4xl font-bold tracking-tight text-fg tabular", p.reversed && "line-through opacity-60")}>
                            <Money v={p.amount} />
                        </p>
                        <p className="mt-1 text-sm text-fg-muted">{t(`methods.${p.method}`)}{p.reference && ` · ${p.reference}`}</p>
                    </div>
                    <dl className="grid gap-3 text-sm sm:grid-cols-2">
                        <Info label={t("receipt.receivedFrom")} value={p.customerName} />
                        <Info label={t("receipt.receivedBy")} value={p.receivedBy.name} />
                        <Info
                            label={t("receipt.appliedTo")}
                            value={
                                p.allocations.length ? (
                                    <ul>
                                        {p.allocations.map((a) => (
                                            <li key={a.sale}>
                                                <span className="font-mono">{a.invoiceNumber}</span> — <Money v={a.amount} />
                                            </li>
                                        ))}
                                    </ul>
                                ) : (
                                    "—"
                                )
                            }
                        />
                        {p.creditAdded > 0 && <Info label={t("receipt.creditAdded")} value={<Money v={p.creditAdded} />} />}
                        {data.customer && "debt" in data.customer && <Info label={t("receipt.debtNow")} value={<Money v={data.customer.debt} className={data.customer.debt > 0 ? "font-semibold text-danger" : "font-semibold text-success"} />} />}
                    </dl>
                    {p.notes && <p className="text-sm text-fg-muted">{translateServer(p.notes)}</p>}
                    <p className="border-t border-dashed border-line pt-4 text-center text-xs text-fg-subtle">{t("receipt.copy")} · {t("invoice.thankYou")}</p>
                </CardBody>
            </Card>
        </div>
    );
}

const Info = ({ label, value }) => (
    <div>
        <dt className="text-xs text-fg-subtle uppercase">{label}</dt>
        <dd className="text-fg">{value}</dd>
    </div>
);

/* ─── Statement ─────────────────────────────────────────────────────────────── */

export function StatementPage() {
    const t = useT();
    const { id } = useParams();
    const [range, setRange] = useState({ from: "", to: "" });
    const [params] = useSearchParams();
    const { data, error, reload } = useApiQuery(`/customers/${id}/statement${qs(range)}`, { staleMs: 3_000 });
    useDocumentTitle(t("debt.transactionStatement"));
    // Opened with ?print=1 (the Print button on the customer's Transactions tab): print once loaded.
    const printed = useRef(false);
    useEffect(() => {
        if (!data || printed.current || params.get("print") !== "1") return;
        printed.current = true;
        const timer = setTimeout(() => window.print(), 300);
        return () => clearTimeout(timer);
    }, [data, params]);
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!data) return <Skeleton className="h-96" />;
    const { customer: c, statement } = data;
    return (
        <div className="mx-auto max-w-4xl">
            <PrintBar>
                <Input type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} className="h-10 w-40!" aria-label={t("common.from")} />
                <Input type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} className="h-10 w-40!" aria-label={t("common.to")} />
            </PrintBar>
            <Card className="print:border-0 print:shadow-none">
                <CardBody className="space-y-5 p-6 sm:p-8">
                    <DocumentHeader title={t("debt.transactionStatement")} date={new Date()} />
                    <div className="flex flex-wrap justify-between gap-4 text-sm">
                        <div>
                            <p className="font-semibold text-fg">{c.name}</p>
                            <p className="text-fg-muted">{[c.phone, c.address].filter(Boolean).join(" · ")}</p>
                        </div>
                        <div className="text-right text-fg-muted">
                            {(range.from || range.to) && (
                                <p>
                                    {range.from || "…"} → {range.to || "…"}
                                </p>
                            )}
                            <p>
                                {t("customers.currentDebt")}: <strong className={c.debt > 0 ? "text-danger" : "text-fg"}>{c.storeCredit > 0 ? `+${c.storeCredit}` : c.debt}</strong>
                            </p>
                        </div>
                    </div>
                    <div className="overflow-hidden rounded-xl border border-line">
                        <StatementTable statement={statement} />
                    </div>
                </CardBody>
            </Card>
        </div>
    );
}


/* ─── Sales list ────────────────────────────────────────────────────────────── */

export function SalesList() {
    const t = useT();
    useDocumentTitle(t("sales.title"));
    const fmt = useFormat();
    const navigate = useNavigate();
    const { can } = useAuth();
    const [status, setStatus] = useState("all");
    const [credit, setCredit] = useState(false);
    const [params] = useSearchParams();
    const [collection, setCollection] = useState(params.get("collection") === "waiting" ? "waiting" : "all");
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [view, setView] = useState("grid"); // "grid" (box shape) | "table"
    const q = useDebounce(search.trim(), 300);
    const { data, error, loading, fetching, reload } = useApiQuery(`/sales${qs({ status, collection, credit: credit ? "true" : "", search: q, page, limit: 20 })}`, { staleMs: 5_000 });
    const columns = [
        { key: "inv", header: t("common.invoice"), render: (s) => <span className="font-mono text-sm">{s.invoiceNumber}</span> },
        { key: "date", header: t("common.date"), render: (s) => <span className="whitespace-nowrap">{fmt.dateTime(s.createdAt)}</span> },
        { key: "cust", header: t("common.customer"), render: (s) => s.customerName },
        { key: "total", header: t("common.total"), render: (s) => <Money v={s.total} /> },
        { key: "due", header: t("common.due"), render: (s) => <Money v={s.balanceDue} className={s.balanceDue > 0 ? "font-semibold text-danger" : ""} /> },
        { key: "status", header: t("common.status"), render: (s) => <StatusBadge status={s.overdue ? "overdue" : s.status} /> },
        { key: "collection", header: t("collection.title"), hideBelow: "md", render: (s) => <CollectionBadge collection={s.collection} /> },
        { key: "by", header: t("common.employee"), hideBelow: "lg", render: (s) => s.soldBy.name },
    ];
    return (
        <div>
            <PageHeader
                eyebrow={t("common.customers")}
                title={t("sales.title")}
                description={t("sales.subtitle")}
                actions={
                    can("sales:sell") && (
                        <Button leftIcon={ShoppingCart} to="/sales/new">
                            {t("newSale.title")}
                        </Button>
                    )
                }
            />
            {data?.totals && <SalesHero totals={data.totals} invoices={data.total} />}
            <Card className="overflow-hidden">
                <div className="flex flex-col gap-3 border-b border-line bg-surface-2/40 p-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex flex-wrap items-center gap-3">
                        <div className="w-full sm:w-56">
                            <SearchInput
                                value={search}
                                onChange={(v) => {
                                    setSearch(v);
                                    setPage(1);
                                }}
                                placeholder={t("sales.searchInvoice")}
                            />
                        </div>
                        <Segmented
                            label={t("common.status")}
                            size="sm"
                            value={status}
                            onChange={(v) => {
                                setStatus(v);
                                setPage(1);
                            }}
                            options={[
                                { value: "all", label: t("common.all") },
                                { value: "pending", label: t("status.pending") },
                                { value: "open", label: t("sales.open") },
                                { value: "overdue", label: t("status.overdue") },
                                { value: "paid", label: t("status.paid") },
                            ]}
                        />
                        <button
                            type="button"
                            aria-pressed={collection === "waiting"}
                            onClick={() => {
                                setCollection((c) => (c === "waiting" ? "all" : "waiting"));
                                setPage(1);
                            }}
                            className={cn("flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors", collection === "waiting" ? "border-info/40 bg-info-soft text-info" : "border-line bg-surface text-fg hover:border-fg-subtle")}
                        >
                            <PackageOpen className="size-4" aria-hidden />
                            {t("collection.filter")}
                            {data?.totals?.waitingCollection > 0 && <span className="rounded-full bg-info px-1.5 text-xs font-semibold text-white tabular">{data.totals.waitingCollection}</span>}
                        </button>
                        <label className={cn("flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors", credit ? "border-danger/40 bg-danger-soft text-danger" : "border-line bg-surface text-fg hover:border-fg-subtle")}>
                            <input type="checkbox" className="size-4 accent-[var(--danger)]" checked={credit} onChange={(e) => setCredit(e.target.checked)} />
                            {t("sales.creditOnly")}
                        </label>
                    </div>
                    <div className="flex items-center gap-1 self-end rounded-xl border border-line bg-surface p-1 lg:self-auto">
                        <IconButton icon={LayoutGrid} label={tx("Box view")} size="sm" variant={view === "grid" ? "secondary" : "ghost"} onClick={() => setView("grid")} />
                        <IconButton icon={List} label={tx("Table view")} size="sm" variant={view === "table" ? "secondary" : "ghost"} onClick={() => setView("table")} />
                    </div>
                </div>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading ? (
                    <div className="fit-cards gap-3.5 p-4">
                        {Array.from({ length: 6 }, (_, i) => (
                            <Skeleton key={i} className="h-52" />
                        ))}
                    </div>
                ) : (
                    <>
                        {!data.items.length ? (
                            <EmptyState compact icon={FileText} title={t("common.noResults")} />
                        ) : view === "grid" ? (
                            <InvoiceGrid className={cn(fetching && "opacity-60")}>
                                {data.items.map((s) => (
                                    <InvoiceCard key={s.id} sale={s} onOpen={() => navigate(`/sales/${s.id}`)} />
                                ))}
                            </InvoiceGrid>
                        ) : (
                            <Table caption={t("sales.title")} columns={columns} rows={data.items} loading={fetching} onRowClick={(s) => navigate(`/sales/${s.id}`)} empty={<EmptyState compact icon={FileText} title={t("common.noResults")} />} />
                        )}
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={t("common.invoices").toLowerCase()} />
                    </>
                )}
            </Card>
        </div>
    );
}

/** Live "command centre" over the filtered invoices: collection ring + totals, with motion graphics. */
function SalesHero({ totals, invoices }) {
    const t = useT();
    const money = useMoney();
    const rate = totals.total > 0 ? Math.round((totals.paid / totals.total) * 100) : 0;
    const tone = rate >= 80 ? "success" : rate >= 50 ? "info" : "warning";
    return (
        <div className="mb-6 space-y-4">
            <Card className={`tone-${tone} relative animate-rise overflow-hidden`}>
                <span className="absolute inset-x-0 top-0 z-10 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
                <TechBackdrop />
                <div className="relative flex flex-wrap items-center gap-6 p-5 sm:p-6">
                    <ProgressRing value={rate} size={132}>
                        <div>
                            <p className="text-2xl font-bold text-fg tabular">{rate}%</p>
                            <p className="text-[11px] font-semibold tracking-wide text-fg-muted uppercase">{t("sales.collected")}</p>
                        </div>
                    </ProgressRing>
                    <div className="min-w-0 flex-1 basis-64">
                        <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                            <span className="relative flex size-2" aria-hidden>
                                <span className="absolute inline-flex size-full animate-ping-soft rounded-full bg-[var(--tone)]" />
                                <span className="relative inline-flex size-2 rounded-full bg-[var(--tone-2)]" />
                            </span>
                            {t("sales.liveOverview")}
                        </p>
                        <p className="mt-1 text-3xl font-bold tracking-tight [overflow-wrap:anywhere] text-fg tabular sm:text-4xl">{money(totals.total)}</p>
                        <p className="text-sm text-fg-muted">{t("sales.heroHint", { count: invoices })}</p>
                        <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-surface-2">
                            <div className="tech-bar h-full rounded-full bg-[linear-gradient(90deg,var(--color-success),oklch(0.62_0.15_170))]" style={{ width: `${rate}%` }} />
                        </div>
                        <div className="mt-1.5 flex flex-wrap justify-between gap-2 text-xs tabular">
                            <span className="font-semibold text-success">
                                {t("common.paid")} {money(totals.paid)}
                            </span>
                            <span className="font-semibold text-danger">
                                {t("common.due")} {money(totals.due)}
                            </span>
                        </div>
                    </div>
                </div>
            </Card>
            <div className="fit-stats stagger gap-3">
                <MetricCard icon={Receipt} tone="accent" label={t("reports.totalSales")} value={money(totals.total)} />
                <MetricCard icon={Wallet} tone="success" label={t("common.paid")} value={money(totals.paid)} hint={`${rate}%`} />
                <MetricCard icon={CircleAlert} tone="danger" label={t("reports.totalDue")} value={money(totals.due)} attention={totals.due > 0} />
                <MetricCard icon={FileText} tone="info" label={t("common.invoices")} value={invoices} />
            </div>
        </div>
    );
}

