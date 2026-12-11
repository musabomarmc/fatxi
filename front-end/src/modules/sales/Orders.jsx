import { translateServer } from "../../i18n/server.js";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Ban, CheckCircle2, ClipboardList, FileText, User } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, Pagination, Segmented, Skeleton, Textarea } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { useMoney, useT } from "./shared.js";
import { OrderTracker } from "./PortalParts.jsx";

export const ORDER_TONE = { pending: "warning", approved: "success", rejected: "danger", cancelled: "neutral" };

/** One order request as a box (staff and customer pages): colour by status, items, estimate and a tracker. */
export function OrderCard({ order: o, showCustomer = true, actions }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const tone = { pending: "warning", approved: "success", rejected: "danger", cancelled: "neutral" }[o.status] ?? "accent";
    const shown = o.items.slice(0, 4);
    const more = o.items.length - shown.length;
    return (
        <div className={`tone-${tone} tech-lift group h-full`}>
            <Card className="relative flex h-full flex-col overflow-hidden p-4 transition-[border-color,box-shadow] duration-300 group-hover:border-[color:oklch(from_var(--tone)_l_c_h/0.5)] group-hover:shadow-[0_14px_30px_-14px_oklch(from_var(--tone-2)_l_c_h/0.45)]">
                <span className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
                <span className="tech-sheen" aria-hidden />
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-[11rem] flex-1 items-center gap-2.5">
                        <span className="tone-tile grid size-10 shrink-0 place-items-center rounded-xl transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110">
                            <ClipboardList className="size-[18px]" aria-hidden />
                        </span>
                        <div className="min-w-0">
                            <p className="font-mono text-sm font-bold text-fg">{o.orderNumber}</p>
                            <p className="text-xs text-fg-muted">{fmt.dateTime(o.createdAt)}</p>
                        </div>
                    </div>
                    <Badge tone={ORDER_TONE[o.status]}>{t(`orders.status.${o.status}`)}</Badge>
                </div>
                {showCustomer && (
                    <p className="mb-2 flex items-center gap-1.5 rounded-lg bg-surface-2/60 px-2.5 py-1.5 text-sm font-semibold text-fg">
                        <User className="size-3.5 text-[var(--tone-2)]" aria-hidden />
                        {o.customer.name}
                    </p>
                )}
                <ul className="mb-3 space-y-1.5 text-sm">
                    {shown.map((i, n) => (
                        <li key={n} className="flex items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-2">
                                <span className="grid h-6 min-w-6 shrink-0 place-items-center rounded-md bg-[oklch(from_var(--tone)_l_c_h/0.15)] px-1 text-xs font-bold text-[var(--tone-2)] tabular">{i.quantity}</span>
                                <span className="min-w-0 truncate text-fg">
                                    {i.productName} <span className="text-fg-muted">· {i.levelName}</span>
                                </span>
                            </span>
                            <span className="shrink-0 tabular text-fg-muted">{money(i.lineTotal)}</span>
                        </li>
                    ))}
                    {more > 0 && <li className="text-xs font-medium text-[var(--tone-2)]">{t("orders.more", { count: more })}</li>}
                </ul>
                <div className="mt-auto space-y-3">
                    <div className="flex items-center justify-between rounded-xl border border-line/60 bg-surface/70 px-3 py-2.5">
                        <span className="text-xs font-semibold tracking-wide text-fg-muted uppercase">{t("orders.estimate")}</span>
                        <span className="text-lg font-bold text-fg tabular">{money(o.total)}</span>
                    </div>
                    <OrderTracker order={o} />
                    {o.note && <p className="rounded-lg bg-surface-2/60 px-2.5 py-1.5 text-xs text-fg-muted">“{o.note}”</p>}
                    {o.status !== "pending" && (o.decidedBy || o.reason) && (
                        <p className={cn("text-xs", o.status === "rejected" ? "text-danger" : "text-fg-subtle")}>
                            {translateServer(o.decidedBy ?? "")} {o.decidedAt ? `· ${fmt.dateTime(o.decidedAt)}` : ""}
                            {o.reason && <span className="block font-medium">“{translateServer(o.reason)}”</span>}
                        </p>
                    )}
                    {actions}
                </div>
            </Card>
        </div>
    );
}

/** Staff: customers' order requests — approve into a pending invoice, or reject with a reason. */
export default function OrdersPage() {
    const t = useT();
    useDocumentTitle(t("orders.title"));
    const navigate = useNavigate();
    const toast = useToast();
    const { can } = useAuth();
    const [params, setParams] = useSearchParams();
    const status = params.get("status") || "pending";
    const [page, setPage] = useState(1);
    const [rejecting, setRejecting] = useState(null);
    const { data, error, loading, reload } = useApiQuery(`/orders${qs({ status, page, limit: 24 })}`, { staleMs: 3_000 });
    const approve = useAction(async (o) => {
        const res = await api.post(`/orders/${o.id}/approve`, {});
        ["/orders", "/sales", "/products", "/inventory", "/customers"].forEach(invalidate);
        toast.success(t("orders.approved"), `${o.orderNumber} → ${res.sale.invoiceNumber}`);
        navigate(`/sales/${res.sale.id}`);
    });

    return (
        <div>
            <PageHeader eyebrow={t("common.customers")} title={t("orders.title")} description={t("orders.subtitle")} />
            <Card>
                <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
                    <Segmented
                        label={t("common.status")}
                        size="sm"
                        value={status}
                        onChange={(v) => {
                            setParams({ status: v }, { replace: true });
                            setPage(1);
                        }}
                        options={["pending", "approved", "rejected", "cancelled", "all"].map((s) => ({ value: s, label: s === "all" ? t("common.all") : t(`orders.status.${s}`) }))}
                    />
                    {data?.pending > 0 && <Badge tone="warning">{t("orders.waiting", { count: data.pending })}</Badge>}
                </div>
                {approve.error && (
                    <div className="p-4 pb-0">
                        <Alert tone="danger">{approve.error.message}</Alert>
                    </div>
                )}
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading || !data ? (
                    <Skeleton className="m-4 h-48" />
                ) : !data.items.length ? (
                    <EmptyState compact icon={ClipboardList} title={t("orders.none")} />
                ) : (
                    <>
                        <div className="fit-cards gap-3.5 p-4">
                            {data.items.map((o) => (
                                <OrderCard
                                    key={o.id}
                                    order={o}
                                    actions={
                                        o.status === "pending" && can("sales:sell") ? (
                                            <div className="flex gap-2 pt-1">
                                                <Button size="sm" className="flex-1" leftIcon={CheckCircle2} loading={approve.loading} onClick={() => approve.run(o)}>
                                                    {t("orders.approve")}
                                                </Button>
                                                <Button size="sm" variant="danger-soft" leftIcon={Ban} onClick={() => setRejecting(o)}>
                                                    {t("orders.reject")}
                                                </Button>
                                            </div>
                                        ) : o.sale ? (
                                            <Button size="sm" variant="secondary" fullWidth leftIcon={FileText} to={`/sales/${o.sale}`}>
                                                {o.invoiceNumber}
                                            </Button>
                                        ) : null
                                    }
                                />
                            ))}
                        </div>
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
                    </>
                )}
            </Card>
            {rejecting && <RejectDialog order={rejecting} onClose={() => setRejecting(null)} onDone={reload} />}
        </div>
    );
}

function RejectDialog({ order, onClose, onDone }) {
    const t = useT();
    const toast = useToast();
    const [reason, setReason] = useState("");
    const reject = useAction(async () => {
        await api.post(`/orders/${order.id}/reject`, { reason });
        invalidate("/orders");
        toast.success(t("orders.rejected"), order.orderNumber);
        onDone?.();
        onClose();
    });
    return (
        <Dialog
            open
            onClose={onClose}
            icon={Ban}
            tone="danger"
            title={t("orders.rejectTitle")}
            description={`${order.orderNumber} · ${order.customer.name}`}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button variant="danger" loading={reject.loading} disabled={reason.trim().length < 3} onClick={() => reject.run()}>
                        {t("orders.reject")}
                    </Button>
                </>
            }
        >
            <div className="space-y-3 pb-3">
                {reject.error && <Alert tone="danger">{reject.error.message}</Alert>}
                <Field label={t("orders.reasonForCustomer")}>
                    <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="min-h-16" autoFocus />
                </Field>
            </div>
        </Dialog>
    );
}
