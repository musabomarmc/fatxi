import { DEFAULT_METHOD } from "@shared/paymentMethods.js";
import { useState } from "react";
import { Undo2 } from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useAction } from "../../hooks/index.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Button, Checkbox, Dialog, Field, Input, Segmented, Select, Textarea } from "../../components/ui/index.js";
import { newIdempotencyKey, r2, useMoney, useSalesSettings, useT } from "./shared.js";

/**
 * Return goods from an invoice, or cancel it (cancel = everything left). The preview mirrors the
 * server's rules; the server computes the real amounts.
 */
export function ReturnDialog({ sale, cancel = false, open, onClose, onDone }) {
    const t = useT();
    const money = useMoney();
    const toast = useToast();
    const settings = useSalesSettings();
    const remaining = (i) => i.quantity - (i.returnedQuantity ?? 0);
    const [lines, setLines] = useState(() => sale.items.map((i) => ({ quantity: cancel ? String(remaining(i)) : "", restock: true })));
    const [refundMethod, setRefundMethod] = useState(sale.customer ? "store_credit" : "cash");
    const [payMethod, setPayMethod] = useState(DEFAULT_METHOD);
    const [reason, setReason] = useState("");
    const [key] = useState(newIdempotencyKey);

    const qty = (i) => Math.min(Math.max(Math.trunc(Number(lines[i].quantity) || 0), 0), remaining(sale.items[i]));
    const amount = r2(sale.items.reduce((s, it, i) => s + (sale.subtotal ? (it.lineTotal * qty(i) * sale.total) / (it.quantity * sale.subtotal) : 0), 0));
    // A difference still waiting after an edit is used up first, then what is owed (as on the server).
    const clears = Math.min(amount, sale.balanceDue + (sale.pendingAmount ?? 0));
    const refund = r2(amount - clears);

    const submit = useAction(async () => {
        const body = cancel
            ? { cancel: true, reason, refundMethod: refund > 0 ? refundMethod : undefined, refundPaymentMethod: payMethod, idempotencyKey: key }
            : { items: sale.items.map((_, i) => ({ itemIndex: i, quantity: qty(i), restock: lines[i].restock })).filter((x) => x.quantity > 0), reason, refundMethod: refund > 0 ? refundMethod : undefined, refundPaymentMethod: payMethod, idempotencyKey: key };
        const res = await api.post(`/sales/${sale.id}/returns`, body);
        ["/sales", "/customers", "/payments", "/finance", "/products", "/inventory"].forEach(invalidate);
        toast.success(t("returns.done"), `${res.saleReturn.returnNumber} · ${money(res.saleReturn.amount)}`);
        onDone?.(res.saleReturn);
        onClose();
    });

    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={Undo2}
            tone={cancel ? "danger" : "warning"}
            size="lg"
            title={cancel ? t("returns.cancelTitle") : t("returns.title")}
            description={cancel ? t("returns.cancelText") : `${sale.invoiceNumber} · ${sale.customerName}`}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button variant={cancel ? "danger" : "primary"} loading={submit.loading} disabled={!(amount > 0) || reason.trim().length < 3} onClick={() => submit.run()}>
                        {cancel ? t("returns.cancelSale") : t("returns.submit")} · {money(amount)}
                    </Button>
                </>
            }
        >
            <div className="space-y-4 pb-3">
                {submit.error && <Alert tone="danger">{submit.error.message}</Alert>}
                <ul className="divide-y divide-line rounded-xl border border-line">
                    {sale.items.map((it, i) => it.removed ? null : (
                        <li key={i} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                            <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-fg">
                                    {it.productName} <span className="text-fg-muted">· {it.levelName}</span>
                                </p>
                                <p className="text-xs text-fg-muted">
                                    {t("returns.sold")}: {it.quantity}
                                    {it.returnedQuantity > 0 && ` · ${it.returnedQuantity} ${t("returns.alreadyReturned")}`}
                                </p>
                            </div>
                            {remaining(it) > 0 && (
                                <div className="flex flex-wrap items-center gap-3">
                                    <Input type="number" inputMode="numeric" min={0} max={remaining(it)} step={1} value={lines[i].quantity} disabled={cancel} onChange={(e) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, quantity: e.target.value } : l)))} className="h-9 w-20!" aria-label={t("returns.quantity")} placeholder="0" />
                                    {!cancel && <Checkbox checked={lines[i].restock} onChange={(v) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, restock: v } : l)))} label={lines[i].restock ? t("returns.restock") : t("returns.damaged")} />}
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
                <dl className="space-y-1.5 rounded-xl bg-surface-2/70 p-4 text-sm">
                    <div className="flex justify-between">
                        <dt className="text-fg-muted">{t("returns.value")}</dt>
                        <dd className="font-semibold tabular">{money(amount)}</dd>
                    </div>
                    {clears > 0 && (
                        <div className="flex justify-between">
                            <dt className="text-fg-muted">{t("returns.clearsDebt")}</dt>
                            <dd className="tabular">{money(clears)}</dd>
                        </div>
                    )}
                    {refund > 0 && (
                        <div className="flex justify-between">
                            <dt className="text-fg-muted">{t("returns.refund")}</dt>
                            <dd className="font-semibold text-danger tabular">{money(refund)}</dd>
                        </div>
                    )}
                </dl>
                {refund > 0 && (
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label={t("returns.refundAs")} hint={!sale.customer ? t("returns.walkInCash") : undefined}>
                            <Segmented
                                label={t("returns.refundAs")}
                                value={refundMethod}
                                onChange={setRefundMethod}
                                options={[...(sale.customer ? [{ value: "store_credit", label: t("returns.storeCredit") }] : []), { value: "cash", label: t("returns.cash") }]}
                            />
                        </Field>
                        {refundMethod === "cash" && (
                            <Field label={t("common.method")}>
                                <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)} options={settings.paymentMethods.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
                            </Field>
                        )}
                    </div>
                )}
                <Field label={t("common.reason")}>
                    <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="min-h-14" />
                </Field>
            </div>
        </Dialog>
    );
}
