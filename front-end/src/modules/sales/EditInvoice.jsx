import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Lock, Minus, Plus, Save, Trash2 } from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Button, EmptyState, ErrorState, Field, IconButton, Input, Segmented, Select, Skeleton } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { ProductGrid } from "./ProductGrid.jsx";
import { useOverride } from "./CustomerManage.jsx";
import { r2, useMoney, useSalesSettings, useT } from "./shared.js";

let seq = 0;

/**
 * Change the products on an invoice. Existing lines keep the price they were sold at; new products
 * use today's price. Products the customer already took (ticked) can't be reduced, and lines with
 * returns can't change — those go through Returns. The server recomputes everything.
 */
export default function EditInvoice() {
    const t = useT();
    const { id } = useParams();
    const { can } = useAuth();
    const { data, error, reload } = useApiQuery(`/sales/${id}`, { staleMs: 0 });
    const s = data?.sale;
    useDocumentTitle(s ? t("stage.editTitle", { number: s.invoiceNumber }) : t("stage.edit"));
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!s) return <Skeleton className="h-96" />;
    const allowed = s.stage !== "cancelled" && s.status !== "returned" && can(s.completed ? "sales:edit" : "sales:sell");
    if (!allowed) return <EmptyState icon={Lock} title={t("stage.edit")} description={t("stage.notAllowed")} />;
    return <Editor key={s.id} sale={s} />;
}

/** Lines start from the invoice as it is now. */
const linesFrom = (s) =>
    s.items
        .map((i, itemIndex) => ({ i, itemIndex }))
        .filter(({ i }) => !i.removed)
        .map(({ i, itemIndex }) => ({
            key: `old-${itemIndex}`,
            itemIndex,
            product: { id: i.product, productName: i.productName },
            levelId: i.levelId,
            levelName: i.levelName,
            unitPrice: i.unitPrice,
            quantity: String(i.quantity),
            discount: i.discount ? String(i.discount) : "",
            original: i,
        }));

function Editor({ sale: s }) {
    const t = useT();
    const { can } = useAuth();
    const money = useMoney();
    const toast = useToast();
    const navigate = useNavigate();
    const settings = useSalesSettings();
    const [lines, setLines] = useState(() => linesFrom(s));
    const [invoiceDiscount, setInvoiceDiscount] = useState(s.discount ? String(s.discount) : "");
    const [refundMethod, setRefundMethod] = useState(s.customer ? "store_credit" : "cash");
    const [payMethod, setPayMethod] = useState("cash");
    const [note, setNote] = useState("");
    const [saving, setSaving] = useState(false);
    const [fieldError, setFieldError] = useState(null);
    const ov = useOverride();

    const minOf = (l) => (l.original?.taken ? l.original.quantity : 1);
    const lockedOf = (l) => (l.original?.returnedQuantity ?? 0) > 0;
    const rows = lines.map((l) => {
        const qty = Math.max(0, Math.trunc(Number(l.quantity) || 0));
        const gross = r2(l.unitPrice * qty);
        const lineDiscount = Math.min(r2(l.discount), gross);
        return { ...l, qty, lineTotal: r2(gross - lineDiscount), lineDiscount };
    });
    const subtotal = r2(rows.reduce((sum, r) => sum + r.lineTotal, 0));
    const discount = Math.min(r2(invoiceDiscount), subtotal);
    const total = r2(subtotal - discount);
    const diff = r2(total - s.total);

    // Preview of what happens to the money (the server decides).
    const dec = Math.max(-diff, 0);
    const fromPending = s.completed ? Math.min(dec, s.pendingAmount) : dec;
    const posted = r2(dec - fromPending);
    const clearsDebt = Math.min(posted, s.balanceDue);
    const refund = r2(posted - clearsDebt);

    const addLine = (product, levelId) => {
        const lid = String(levelId || product.levels[0]?.id);
        const level = product.levels.find((x) => String(x.id) === lid);
        setLines((ls) => {
            const i = ls.findIndex((l) => String(l.product.id) === String(product.id) && String(l.levelId) === lid && !lockedOf(l));
            if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, quantity: String((Number(l.quantity) || 0) + 1) } : l));
            return [...ls, { key: `new-${++seq}`, product, levelId: lid, levelName: level?.levelName ?? "", unitPrice: level?.wholesalePrice ?? 0, quantity: "1", discount: "" }];
        });
    };
    const update = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

    const save = async () => {
        setSaving(true);
        setFieldError(null);
        try {
            const res = await ov.run((override) => api.put(`/sales/${s.id}`, {
                items: rows
                    .filter((r) => r.qty > 0)
                    .map((r) => ({
                        ...(r.itemIndex !== undefined ? { itemIndex: r.itemIndex } : {}),
                        productId: r.product.id,
                        levelId: r.levelId,
                        quantity: r.qty,
                        discount: r.lineDiscount || 0,
                    })),
                discount: discount || 0,
                refundMethod: refund > 0 ? refundMethod : undefined,
                refundPaymentMethod: payMethod,
                note,
                override,
            }));
            ["/sales", "/customers", "/payments", "/finance", "/products", "/inventory"].forEach(invalidate);
            toast.success(t("stage.saved"), `${res.sale.invoiceNumber} · ${money(res.sale.total)}`);
            navigate(`/sales/${s.id}`);
        } catch (err) {
            setFieldError(err.message);
            toast.fromError(err, err.message);
        } finally {
            setSaving(false);
        }
    };

    const nothingLeft = !rows.some((r) => r.qty > 0);

    return (
        <div>
            <PageHeader eyebrow={s.customerName} title={t("stage.editTitle", { number: s.invoiceNumber })} description={s.completed ? t("stage.editSubtitle") : t("stage.editSubtitlePending")} />
            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
                <div className="min-w-0">
                    <ProductGrid onAdd={addLine} lines={lines} money={money} t={t} />
                </div>
                <div className="space-y-4 xl:sticky xl:top-20 xl:self-start">
                    <div className="overflow-hidden rounded-2xl border border-line bg-elevated shadow-sm">
                        <ul className="divide-y divide-line">
                            {rows.map((r) => {
                                const locked = lockedOf(r);
                                const min = minOf(r);
                                return (
                                    <li key={r.key} className={cn("p-3", r.qty === 0 && "opacity-50")}>
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="truncate text-sm font-semibold text-fg">{r.product.productName}</p>
                                                <p className="text-xs text-fg-muted">
                                                    {money(r.unitPrice)} / {r.levelName}
                                                    {r.itemIndex === undefined && <span className="ml-1.5 font-medium text-accent">· {t("stage.newLine")}</span>}
                                                </p>
                                                {r.original?.taken && <p className="text-xs text-success">{t("stage.lockedTaken")}</p>}
                                                {locked && <p className="text-xs text-danger">{t("stage.lockedReturned")}</p>}
                                            </div>
                                            <div className="flex shrink-0 items-center gap-1">
                                                <span className="min-w-[4rem] text-right text-sm font-bold text-fg tabular">{money(r.lineTotal)}</span>
                                                <IconButton icon={Trash2} label={t("newSale.remove")} size="sm" variant="ghost" disabled={locked || r.original?.taken} onClick={() => setLines((ls) => ls.filter((l) => l.key !== r.key))} />
                                            </div>
                                        </div>
                                        {!locked && (
                                            <div className="mt-2 flex flex-wrap items-center gap-2">
                                                <div className="flex items-center gap-1 rounded-lg border border-line bg-surface">
                                                    <button type="button" disabled={r.qty <= min} onClick={() => update(r.key, { quantity: String(Math.max(min, r.qty - 1)) })} className="flex size-8 items-center justify-center rounded-l-lg text-fg-muted hover:bg-surface-2 disabled:opacity-40">
                                                        <Minus className="size-3.5" />
                                                    </button>
                                                    <input type="number" inputMode="numeric" min={min} step={1} value={r.quantity} onChange={(e) => update(r.key, { quantity: e.target.value })} className="w-12 bg-transparent text-center text-sm font-semibold text-fg outline-none" aria-label={t("newSale.quantity")} />
                                                    <button type="button" onClick={() => update(r.key, { quantity: String(r.qty + 1) })} className="flex size-8 items-center justify-center rounded-r-lg text-fg-muted hover:bg-surface-2">
                                                        <Plus className="size-3.5" />
                                                    </button>
                                                </div>
                                                {can("sales:discount") && (
                                                    <Input type="number" inputMode="decimal" min={0} step="0.01" placeholder={t("newSale.lineDiscount")} value={r.discount} onChange={(e) => update(r.key, { discount: e.target.value })} className="h-8 w-24! text-xs" aria-label={t("newSale.lineDiscount")} />
                                                )}
                                            </div>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    </div>

                    <div className="space-y-2.5 rounded-2xl border border-line bg-elevated p-4 shadow-sm">
                        {can("sales:discount") && (
                            <div className="flex items-center justify-between gap-3">
                                <span className="text-sm text-fg-muted">{t("newSale.invoiceDiscount")}</span>
                                <Input type="number" inputMode="decimal" min={0} step="0.01" value={invoiceDiscount} onChange={(e) => setInvoiceDiscount(e.target.value)} className="h-8 w-24! text-right text-sm" aria-label={t("newSale.invoiceDiscount")} />
                            </div>
                        )}
                        <Row label={t("stage.oldTotal")} value={money(s.total)} />
                        <Row label={t("stage.newTotal")} value={money(total)} strong />
                        <Row label={t("stage.difference")} value={`${diff > 0 ? "+" : ""}${money(diff)}`} strong tone={diff > 0 ? "text-warning" : diff < 0 ? "text-success" : ""} />
                    </div>

                    {s.completed && diff > 0 && <Alert tone="warning">{t("stage.increaseNote", { amount: money(diff) })}</Alert>}
                    {s.completed && diff < 0 && (
                        <div className="space-y-3 rounded-2xl border border-line bg-elevated p-4 text-sm shadow-sm">
                            {fromPending > 0 && <Row label={t("stage.fromWaiting")} value={money(fromPending)} />}
                            {clearsDebt > 0 && <Row label={t("returns.clearsDebt")} value={money(clearsDebt)} />}
                            {refund > 0 && (
                                <>
                                    <Row label={t("returns.refund")} value={money(refund)} strong tone="text-danger" />
                                    <Field label={t("returns.refundAs")} hint={!s.customer ? t("returns.walkInCash") : undefined}>
                                        <Segmented label={t("returns.refundAs")} value={refundMethod} onChange={setRefundMethod} options={[...(s.customer ? [{ value: "store_credit", label: t("returns.storeCredit") }] : []), { value: "cash", label: t("returns.cash") }]} />
                                    </Field>
                                    {refundMethod === "cash" && (
                                        <Field label={t("common.method")}>
                                            <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)} options={settings.paymentMethods.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
                                        </Field>
                                    )}
                                </>
                            )}
                        </div>
                    )}

                    <Field label={t("stage.note")} optional>
                        <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
                    </Field>
                    {ov.dialog}
                    {fieldError && <Alert tone="danger">{fieldError}</Alert>}
                    {nothingLeft && <Alert tone="warning">{t("stage.needOne")}</Alert>}
                    <div className="flex gap-2">
                        <Button variant="secondary" className="flex-1" to={`/sales/${s.id}`}>
                            {t("common.cancel")}
                        </Button>
                        <Button className="flex-1" leftIcon={Save} loading={saving} disabled={nothingLeft} onClick={save}>
                            {t("stage.saveChanges")}
                        </Button>
                    </div>
                </div>
            </div>
        </div>
    );
}

const Row = ({ label, value, strong, tone }) => (
    <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-fg-muted">{label}</span>
        <span className={cn("tabular", strong && "font-bold text-fg", tone)}>{value}</span>
    </div>
);
