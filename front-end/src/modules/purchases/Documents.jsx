/**
 * Purchase documents: purchase view, supplier payment voucher, supplier statement and the purchases list.
 */
import { useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Ban, Banknote, Calendar, LayoutGrid, List, Plus, ShoppingBag, Truck, Undo2 } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Badge, Button, Card, CardBody, Dialog, EmptyState, ErrorState, IconButton, Input, Pagination, ProgressRing, Segmented, Skeleton, Table, TechBackdrop } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { DocumentHeader, PrintBar } from "../sales/components.jsx";
import { PaySupplierForm, StatusBadge } from "./components.jsx";
import { SupplierStatementTable } from "./Suppliers.jsx";
import { useMoney, useT } from "./shared.js";
import { ReturnToSupplierDialog } from "./ReturnToSupplier.jsx";
import { tx } from "../../i18n/tx.js";

const Money = ({ v, className }) => {
    const money = useMoney();
    return <span className={cn("tabular", className)}>{money(v)}</span>;
};
const Line = ({ label, v, strong, className }) => (
    <div className={cn("flex justify-between gap-4", strong && "font-semibold text-fg", className)}>
        <dt>{label}</dt>
        <dd>
            <Money v={v} />
        </dd>
    </div>
);
const Info = ({ label, value }) => (
    <div>
        <dt className="text-xs text-fg-subtle uppercase">{label}</dt>
        <dd className="text-fg">{value}</dd>
    </div>
);

const fmtQty = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

const Chip = ({ label, children }) => (
    <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 text-fg-muted">
        <span className="font-semibold text-fg-subtle uppercase">{label}</span>
        <span className="tabular">{children}</span>
    </span>
);

/** One "received" tick for a purchase line. Unticked = not confirmed yet. */
function ReceivedTick({ purchase, index, item, onChanged }) {
    const t = useT();
    const toast = useToast();
    const { can } = useAuth();
    const [busy, setBusy] = useState(false);
    const editable = can("purchases:create") && purchase.status !== "returned";
    const toggle = async () => {
        setBusy(true);
        try {
            await api.put(`/purchases/${purchase.id}/items/${index}/received`, { received: !item.received });
            onChanged?.();
        } catch (err) {
            toast.fromError(err, err.message);
        } finally {
            setBusy(false);
        }
    };
    return (
        <button
            type="button"
            disabled={!editable || busy}
            onClick={toggle}
            title={item.received ? t("purchase.receivedTickBy", { name: item.receivedBy ?? "" }) : t("purchase.receivedHint")}
            aria-label={t("purchase.received")}
            aria-pressed={item.received}
            className={cn(
                "inline-flex size-6 items-center justify-center rounded-md border text-sm font-bold transition-colors",
                item.received ? "border-success bg-success text-white" : "border-line bg-surface text-transparent",
                editable ? "cursor-pointer hover:border-success" : "cursor-default opacity-70",
                busy && "animate-pulse",
                "print:opacity-100"
            )}
        >
            ✓
        </button>
    );
}

/* ─── Purchase invoice ──────────────────────────────────────────────────────── */

export function PurchaseView() {
    const t = useT();
    const { id } = useParams();
    const { state } = useLocation();
    const navigate = useNavigate();
    const { can } = useAuth();
    const fmt = useFormat();
    const { data, error, reload } = useApiQuery(`/purchases/${id}`, { staleMs: 3_000 });
    const { data: sup } = useApiQuery(data && can("suppliers:pay") && can("suppliers:debts") && data.purchase.balanceDue > 0 ? `/suppliers/${data.purchase.supplier.id}` : null);
    const [paying, setPaying] = useState(false);
    const [returning, setReturning] = useState(null); // null | "return" | "cancel"
    const money = useMoney();
    const p = data?.purchase;
    useDocumentTitle(p ? p.purchaseNumber : t("purchase.title"));
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!p) return <Skeleton className="h-96" />;

    return (
        <div className="mx-auto max-w-3xl">
            <PrintBar>
                {can("purchases:create") && (
                    <Button variant={state?.justSaved ? "primary" : "secondary"} leftIcon={Plus} to="/purchases/new">
                        {t("newPurchase.title")}
                    </Button>
                )}
                <Button variant="secondary" leftIcon={Truck} to={`/suppliers/${p.supplier.id}`}>
                    {p.supplier.name}
                </Button>
                {sup?.supplier && (
                    <Button leftIcon={Banknote} onClick={() => setPaying(true)}>
                        {t("pay.title")}
                    </Button>
                )}
                {can("purchases:return") && p.status !== "returned" && (
                    <>
                        <Button variant="secondary" leftIcon={Undo2} onClick={() => setReturning("return")}>
                            {t("preturn.button")}
                        </Button>
                        <Button variant="danger-soft" leftIcon={Ban} onClick={() => setReturning("cancel")}>
                            {t("preturn.cancelButton")}
                        </Button>
                    </>
                )}
            </PrintBar>
            {returning && <ReturnToSupplierDialog key={returning} purchase={p} cancel={returning === "cancel"} onClose={() => setReturning(null)} onDone={() => reload()} />}
            <Card className="print:border-0 print:shadow-none">
                <CardBody className="space-y-6 p-6 sm:p-8">
                    <DocumentHeader title={t("purchase.title")} number={p.purchaseNumber} date={p.createdAt} />
                    <div className="flex flex-wrap justify-between gap-4 text-sm">
                        <div>
                            <p className="text-xs text-fg-subtle uppercase">{t("common.supplier")}</p>
                            <p className="font-semibold text-fg">{p.contact?.name || p.supplier.name}</p>
                            {p.contact?.phone && <p className="text-fg-muted">{p.contact.phone}</p>}
                            {p.contact && <p className="text-xs text-fg-subtle">{p.supplier.name}</p>}
                            {p.supplierInvoice && (
                                <p className="text-fg-muted">
                                    {t("newPurchase.supplierInvoice")}: <span className="font-mono">{p.supplierInvoice}</span>
                                </p>
                            )}
                        </div>
                        <div className="text-right">
                            <StatusBadge status={p.overdue ? "overdue" : p.status} />
                            <p className="mt-1 text-fg-muted">
                                {t("purchase.receivedBy")}: {p.createdBy.name}
                            </p>
                            {p.dueDate && p.balanceDue > 0 && (
                                <p className={cn("text-fg-muted", p.overdue && "font-medium text-danger")}>
                                    {t("common.dueDate")}: {fmt.date(p.dueDate)}
                                </p>
                            )}
                        </div>
                    </div>
                    <div>
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-semibold tracking-wide text-fg-subtle uppercase">{t("purchase.goods")}</p>
                            {(() => {
                                const done = p.items.filter((i) => i.received).length;
                                return (
                                    <Badge tone={done === p.items.length ? "success" : done ? "warning" : "neutral"} className="print:hidden">
                                        {t("purchase.receivedCount", { done, total: p.items.length })}
                                    </Badge>
                                );
                            })()}
                        </div>
                        <div className="overflow-x-auto rounded-xl border border-line">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="border-b border-line bg-surface-2/60 text-xs tracking-wide text-fg-subtle uppercase">
                                        <th className="w-14 px-3 py-2.5 text-center" title={t("purchase.receivedHint")}>
                                            {t("purchase.received")}
                                        </th>
                                        <th className="px-3 py-2.5 text-start">{t("purchase.item")}</th>
                                        <th className="px-3 py-2.5 text-end whitespace-nowrap">{t("purchase.qty")}</th>
                                        <th className="px-3 py-2.5 text-end whitespace-nowrap">{t("purchase.cost")}</th>
                                        <th className="px-3 py-2.5 text-end whitespace-nowrap">{t("purchase.lineTotal")}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-line">
                                    {p.items.map((i, n) => (
                                        <tr key={n} className={cn("align-top", i.received && "bg-success-soft/40")}>
                                            <td className="px-3 py-3 text-center">
                                                <ReceivedTick purchase={p} index={n} item={i} onChanged={reload} />
                                            </td>
                                            <td className="px-3 py-3">
                                                <p className="font-semibold text-fg">
                                                    {i.productName} <span className="font-normal text-fg-muted">· {i.levelName}</span>
                                                </p>
                                                <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-fg-muted">
                                                    {i.batchNumber && (
                                                        <span>
                                                            {t("purchase.batch")} <span className="font-mono text-fg">{i.batchNumber}</span>
                                                        </span>
                                                    )}
                                                    {i.expiresAt && (
                                                        <span>
                                                            {t("purchase.expires")}: <span className="text-fg">{fmt.date(i.expiresAt)}</span>
                                                        </span>
                                                    )}
                                                    {i.returnedQuantity > 0 && <span className="font-medium text-danger">{i.returnedQuantity} {t("preturn.returned")}</span>}
                                                    {i.received && i.receivedBy && (
                                                        <span className="text-success">
                                                            ✓ {i.receivedBy}
                                                            {i.receivedAt ? ` · ${fmt.dateTime(i.receivedAt)}` : ""}
                                                        </span>
                                                    )}
                                                </p>
                                                {i.stock && (
                                                    // What this line did to the product's stock (moving weighted average).
                                                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] print:hidden">
                                                        <Chip label={t("purchase.stockLine")}>
                                                            {fmtQty(i.stock.previousQuantity / i.conversionToBaseUnit)} → <strong className="text-fg">{fmtQty(i.stock.newQuantity / i.conversionToBaseUnit)}</strong> {i.levelName}
                                                        </Chip>
                                                        <Chip label={t("purchase.valueLine")}>
                                                            {money(i.stock.previousValue ?? 0)} → <strong className="text-fg">{money(i.stock.newValue ?? 0)}</strong>
                                                        </Chip>
                                                        <Chip label={t("purchase.avgLine")}>
                                                            <strong className="text-fg">{money(i.stock.averagePerUnitAfter ?? 0)}</strong> / {i.levelName}
                                                        </Chip>
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-3 py-3 text-end font-medium whitespace-nowrap tabular">{i.quantity}</td>
                                            <td className="px-3 py-3 text-end whitespace-nowrap tabular">
                                                <Money v={i.unitCost} />
                                            </td>
                                            <td className="px-3 py-3 text-end font-semibold whitespace-nowrap tabular">
                                                <Money v={i.lineTotal} />
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                    <dl className="ml-auto w-full max-w-xs space-y-1.5 text-sm">
                        <Line label={t("newPurchase.subtotal")} v={p.subtotal} />
                        {p.discount > 0 && <Line label={t("newPurchase.discount")} v={-p.discount} />}
                        <Line label={t("newPurchase.total")} v={p.total} strong />
                        {p.returnedAmount > 0 && <Line label={t("preturn.returnedTotal")} v={-p.returnedAmount} className="text-danger" />}
                        {p.advanceApplied > 0 && <Line label={t("newPurchase.advanceUsed")} v={-p.advanceApplied} />}
                        <Line label={t("purchase.amountPaid")} v={p.amountPaid} className="text-success" />
                        <Line label={t("purchase.balanceDue")} v={p.balanceDue} strong className={p.balanceDue > 0 ? "text-danger" : "text-success"} />
                    </dl>
                    {data.payments.length > 0 && (
                        <div>
                            <p className="mb-2 text-xs font-medium text-fg-subtle uppercase">{t("purchase.payments")}</p>
                            <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                                {data.payments.map((x) => (
                                    <li key={x.id}>
                                        <button type="button" onClick={() => navigate(`/supplier-payments/${x.id}`)} className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left hover:bg-surface-2 print:hover:bg-transparent">
                                            <span>
                                                <span className="font-mono">{x.paymentNumber}</span> · {fmt.date(x.paidAt)} · {t(`methods.${x.method}`)} {x.reversed && <Badge>{t("pay.reversed")}</Badge>}
                                            </span>
                                            <Money v={x.allocations.find((a) => a.purchase === p.id)?.amount ?? x.amount} className={x.reversed ? "text-fg-subtle line-through" : ""} />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {data.returns?.length > 0 && (
                        <div>
                            <p className="mb-2 text-xs font-medium text-fg-subtle uppercase">{t("preturn.list")}</p>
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
                                            {r.items.map((x) => `${x.quantity} × ${x.productName} ${x.levelName}`).join(", ")} — {r.reason}
                                            {r.refundAmount > 0 && ` · ${r.refundMethod === "cash" ? t("preturn.cash") : t("preturn.credit")}: ${money(r.refundAmount)}`}
                                        </p>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {p.notes && <p className="text-sm text-fg-muted">{p.notes}</p>}
                </CardBody>
            </Card>
            <Dialog open={paying} onClose={() => setPaying(false)} icon={Banknote} size="lg" title={t("pay.title")} description={p.supplier.name}>
                {paying && sup?.supplier && (
                    <div className="pb-3">
                        <PaySupplierForm supplier={sup.supplier} preselect={[p]} onCancel={() => setPaying(false)} onDone={(x) => navigate(`/supplier-payments/${x.id}`)} />
                    </div>
                )}
            </Dialog>
        </div>
    );
}

/* ─── Supplier payment voucher ──────────────────────────────────────────────── */

export function SupplierPaymentView() {
    const t = useT();
    const { id } = useParams();
    const fmt = useFormat();
    const { data, error, reload } = useApiQuery(`/supplier-payments/${id}`, { staleMs: 3_000 });
    const p = data?.payment;
    useDocumentTitle(p ? p.paymentNumber : t("voucher.title"));
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!p) return <Skeleton className="h-96" />;
    return (
        <div className="mx-auto max-w-xl">
            <PrintBar>
                <Button variant="secondary" leftIcon={Truck} to={`/suppliers/${p.supplier.id}`}>
                    {p.supplier.name}
                </Button>
            </PrintBar>
            {p.reversed && (
                <Alert tone="danger" className="mb-4" title={t("voucher.reversedBanner")}>
                    {fmt.dateTime(p.reversedAt)} · {p.reversedBy?.name} — {p.reversalReason}
                </Alert>
            )}
            <Card className="print:border-0 print:shadow-none">
                <CardBody className="space-y-6 p-6 sm:p-8">
                    <DocumentHeader title={t("voucher.title")} number={p.paymentNumber} date={p.paidAt} />
                    <div className="rounded-2xl bg-accent-soft/50 p-5 text-center">
                        <p className="text-sm text-fg-muted">{t("voucher.amount")}</p>
                        <p className={cn("text-4xl font-bold tracking-tight text-fg tabular", p.reversed && "line-through opacity-60")}>
                            <Money v={p.amount} />
                        </p>
                        <p className="mt-1 text-sm text-fg-muted">
                            {t(`methods.${p.method}`)}
                            {p.reference && ` · ${p.reference}`}
                        </p>
                    </div>
                    <dl className="grid gap-3 text-sm sm:grid-cols-2">
                        <Info label={t("voucher.paidTo")} value={p.supplier.name} />
                        <Info label={t("voucher.paidBy")} value={p.paidBy.name} />
                        <Info
                            label={t("pay.appliedTo")}
                            value={
                                p.allocations.length ? (
                                    <ul>
                                        {p.allocations.map((a) => (
                                            <li key={a.purchase}>
                                                <span className="font-mono">{a.purchaseNumber}</span> — <Money v={a.amount} />
                                            </li>
                                        ))}
                                    </ul>
                                ) : (
                                    "—"
                                )
                            }
                        />
                        {p.advanceAdded > 0 && <Info label={t("pay.advanceAdded")} value={<Money v={p.advanceAdded} />} />}
                        {data.supplier && <Info label={t("voucher.owedNow")} value={<Money v={data.supplier.owed} className={data.supplier.owed > 0 ? "font-semibold text-danger" : "font-semibold text-success"} />} />}
                    </dl>
                    {p.notes && <p className="text-sm text-fg-muted">{p.notes}</p>}
                    <div className="grid grid-cols-2 gap-8 pt-8 text-center text-xs text-fg-subtle">
                        <p className="border-t border-line pt-2">{t("voucher.signPaid")}</p>
                        <p className="border-t border-line pt-2">{t("voucher.signReceived")}</p>
                    </div>
                </CardBody>
            </Card>
        </div>
    );
}

/* ─── Statement ─────────────────────────────────────────────────────────────── */

export function SupplierStatementPage() {
    const t = useT();
    const { id } = useParams();
    const money = useMoney();
    const [range, setRange] = useState({ from: "", to: "" });
    const { data, error, reload } = useApiQuery(`/suppliers/${id}/statement${qs(range)}`, { staleMs: 3_000 });
    useDocumentTitle(t("statement.title"));
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!data) return <Skeleton className="h-96" />;
    const { supplier: s, statement } = data;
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
                        <div>
                            <p className="font-semibold text-fg">{s.name}</p>
                            <p className="text-fg-muted">{[s.phone, s.address].filter(Boolean).join(" · ")}</p>
                        </div>
                        <div className="text-right text-fg-muted">
                            {(range.from || range.to) && (
                                <p>
                                    {range.from || "…"} → {range.to || "…"}
                                </p>
                            )}
                            <p>
                                {s.advance > 0 ? t("suppliers.advance") : t("suppliers.weOwe")}: <strong className={s.owed > 0 ? "text-danger" : "text-fg"}>{money(s.advance > 0 ? s.advance : s.owed)}</strong>
                            </p>
                        </div>
                    </div>
                    <div className="overflow-hidden rounded-xl border border-line">
                        <SupplierStatementTable statement={statement} />
                    </div>
                </CardBody>
            </Card>
        </div>
    );
}

/* ─── Purchases list ────────────────────────────────────────────────────────── */

/** What was bought and how much of it is paid, over the filtered purchases — ring, split bar and motion graphics. */
function PurchasesHero({ totals, count }) {
    const t = useT();
    const amount = totals?.amount ?? 0;
    const due = totals?.due ?? 0;
    const paid = Math.max(0, amount - due);
    const rate = amount > 0 ? Math.round((paid / amount) * 100) : 0;
    const tone = rate >= 80 ? "brand" : rate >= 50 ? "info" : "warning";
    return (
        <Card className={`tone-${tone} relative mb-6 animate-rise overflow-hidden`}>
            <span className="absolute inset-x-0 top-0 z-10 h-1 bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue),var(--brand-violet))]" aria-hidden />
            <TechBackdrop variant="shop" />
            <div className="relative flex flex-wrap items-center gap-6 p-5 sm:p-6">
                <ProgressRing value={rate} size={132}>
                    <div>
                        <p className="text-2xl font-bold text-fg tabular">{rate}%</p>
                        <p className="text-[11px] font-semibold tracking-wide text-fg-muted uppercase">{t("list.paidShare")}</p>
                    </div>
                </ProgressRing>
                <div className="min-w-0 flex-1 basis-64">
                    <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                        <span className="relative flex size-2" aria-hidden>
                            <span className="absolute inline-flex size-full animate-ping-soft rounded-full bg-[var(--tone)]" />
                            <span className="relative inline-flex size-2 rounded-full bg-[var(--tone-2)]" />
                        </span>
                        {t("list.heroLabel")}
                    </p>
                    <p className="mt-1 text-3xl font-bold tracking-tight [overflow-wrap:anywhere] text-fg tabular sm:text-4xl">
                        <Money v={amount} />
                    </p>
                    <p className="text-sm text-fg-muted">{t("list.heroHint", { count })}</p>
                    <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-danger-soft">
                        <div className="tech-bar h-full rounded-full bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue))]" style={{ width: `${rate}%` }} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap justify-between gap-2 text-xs font-semibold tabular">
                        <span className="text-accent-ink">
                            {t("list.paidToSuppliers")} <Money v={paid} />
                        </span>
                        <span className="text-danger">
                            {t("list.totalDue")} <Money v={due} />
                        </span>
                    </div>
                </div>
            </div>
        </Card>
    );
}

export function PurchasesList() {
    const t = useT();
    useDocumentTitle(t("list.title"));
    const fmt = useFormat();
    const navigate = useNavigate();
    const { can } = useAuth();
    const [params] = useSearchParams();
    const [status, setStatus] = useState(params.get("status") ?? "all");
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [view, setView] = useState("grid"); // "grid" (box shape) | "table"
    const q = useDebounce(search.trim(), 300);
    const { data, error, loading, fetching, reload } = useApiQuery(`/purchases${qs({ status, search: q, page, limit: 20 })}`, { staleMs: 5_000 });
    const columns = [
        { key: "num", header: t("common.purchase"), render: (p) => <span className="font-mono text-sm">{p.purchaseNumber}</span> },
        { key: "date", header: t("common.date"), render: (p) => <span className="whitespace-nowrap">{fmt.dateTime(p.createdAt)}</span> },
        { key: "sup", header: t("common.supplier"), render: (p) => p.supplier.name },
        { key: "total", header: t("common.total"), render: (p) => <Money v={p.total} /> },
        { key: "due", header: t("common.due"), render: (p) => <Money v={p.balanceDue} className={p.balanceDue > 0 ? "font-semibold text-danger" : ""} /> },
        { key: "status", header: t("common.status"), render: (p) => <StatusBadge status={p.overdue ? "overdue" : p.status} /> },
        { key: "by", header: t("common.employee"), hideBelow: "lg", render: (p) => p.createdBy.name },
    ];
    return (
        <div>
            <PageHeader
                eyebrow={t("nav")}
                title={t("list.title")}
                description={t("list.subtitle")}
                actions={
                    can("purchases:create") && (
                        <Button leftIcon={ShoppingBag} to="/purchases/new">
                            {t("newPurchase.title")}
                        </Button>
                    )
                }
            />
            {data && <PurchasesHero totals={data.totals} count={data.total} />}
            <Card>
                <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex flex-wrap items-center gap-3">
                        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("list.search")} className="lg:w-80!" aria-label={t("list.search")} />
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
                                { value: "open", label: t("list.open") },
                                { value: "overdue", label: t("status.overdue") },
                                { value: "paid", label: t("status.paid") },
                            ]}
                        />
                    </div>
                    <div className="flex items-center gap-1 self-end lg:self-auto">
                        <IconButton
                            icon={LayoutGrid}
                            label={tx("Box view")}
                            size="sm"
                            variant={view === "grid" ? "secondary" : "ghost"}
                            onClick={() => setView("grid")}
                        />
                        <IconButton
                            icon={List}
                            label={tx("Table view")}
                            size="sm"
                            variant={view === "table" ? "secondary" : "ghost"}
                            onClick={() => setView("table")}
                        />
                    </div>
                </div>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading ? (
                    <Skeleton className="m-5 h-60" />
                ) : (
                    <>
                        <div className="flex flex-wrap gap-x-6 gap-y-1 border-b border-line px-5 py-3 text-sm">
                            <span>
                                {t("list.totalBought")}: <strong><Money v={data.totals.amount} /></strong>
                            </span>
                            <span>
                                {t("list.totalDue")}: <strong className="text-danger"><Money v={data.totals.due} /></strong>
                            </span>
                        </div>
                        {!data.items.length ? (
                            <EmptyState compact icon={ShoppingBag} title={t("common.noResults")} />
                        ) : view === "grid" ? (
                            <div className={cn("fit-cards gap-3.5 p-4", fetching && "opacity-60")}>
                                {data.items.map((p) => (
                                    <button
                                        key={p.id}
                                        type="button"
                                        onClick={() => navigate(`/purchases/${p.id}`)}
                                        className="group text-left rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                    >
                                        <Card interactive className={cn("h-full p-4 transition-all duration-150 hover:shadow-md hover:border-accent/40", p.balanceDue > 0 && "border-danger/30")}>
                                            {/* Header: Purchase Number + Date + Status */}
                                            <div className="mb-3 flex flex-wrap items-start justify-between gap-2 border-b border-line/60 pb-3">
                                                <div className="flex min-w-[12rem] flex-1 items-center gap-2.5">
                                                    <div className="flex size-9 items-center justify-center rounded-xl bg-accent/10 text-accent">
                                                        <ShoppingBag className="size-4" />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <span className="font-mono text-sm font-bold text-fg tracking-tight group-hover:text-accent transition-colors block">
                                                            {p.purchaseNumber}
                                                        </span>
                                                        <p className="flex items-center gap-1 text-xs text-fg-muted">
                                                            <Calendar className="size-3 shrink-0 text-fg-subtle" />
                                                            <span>{fmt.dateTime(p.createdAt)}</span>
                                                        </p>
                                                    </div>
                                                </div>
                                                <StatusBadge status={p.overdue ? "overdue" : p.status} />
                                            </div>

                                            {/* Supplier + Employee */}
                                            <div className="mb-3 flex items-center justify-between gap-2 text-xs">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <Truck className="size-3.5 text-fg-subtle shrink-0" />
                                                    <span className="truncate font-semibold text-fg">
                                                        {p.supplier?.name || "—"}
                                                    </span>
                                                </div>
                                                {p.createdBy?.name && (
                                                    <span className="truncate text-fg-muted shrink-0">
                                                        {p.createdBy.name}
                                                    </span>
                                                )}
                                            </div>

                                            {/* Supplier invoice reference if present */}
                                            {p.supplierInvoice && (
                                                <div className="mb-3 text-[11px] text-fg-muted flex items-center gap-1 font-mono">
                                                    <span className="text-fg-subtle">{tx("Ref:")}</span>
                                                    <span>{p.supplierInvoice}</span>
                                                </div>
                                            )}

                                            {/* Financial Box */}
                                            <div className="rounded-xl bg-surface/70 p-3 flex items-center justify-between border border-line/50">
                                                <div>
                                                    <span className="text-[11px] uppercase tracking-wide text-fg-muted font-medium block">
                                                        {t("common.total")}
                                                    </span>
                                                    <span className="text-base font-bold text-fg tabular">
                                                        <Money v={p.total} />
                                                    </span>
                                                </div>
                                                {p.balanceDue > 0 ? (
                                                    <div className="text-right">
                                                        <span className="text-[11px] uppercase tracking-wide text-danger font-medium block">
                                                            {t("common.due")}
                                                        </span>
                                                        <span className="text-base font-bold text-danger tabular">
                                                            <Money v={p.balanceDue} />
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <div className="text-right">
                                                        <span className="text-[11px] uppercase tracking-wide text-success font-medium block">
                                                            {t("common.paid")}
                                                        </span>
                                                        <span className="text-base font-bold text-success tabular">
                                                            <Money v={p.total} />
                                                        </span>
                                                    </div>
                                                )}
                                            </div>
                                        </Card>
                                    </button>
                                ))}
                            </div>
                        ) : (
                            <Table caption={t("list.title")} columns={columns} rows={data.items} loading={fetching} onRowClick={(p) => navigate(`/purchases/${p.id}`)} empty={<EmptyState compact icon={ShoppingBag} title={t("common.noResults")} />} />
                        )}
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={t("list.title").toLowerCase()} />
                    </>
                )}
            </Card>
        </div>
    );
}
