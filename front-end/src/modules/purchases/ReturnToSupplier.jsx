import { useState } from "react";
import { Ban, Undo2 } from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useAction } from "../../hooks/index.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Button, Dialog, Field, Input, Segmented, Textarea } from "../../components/ui/index.js";
import { newIdempotencyKey, useMoney, useT } from "./shared.js";

/**
 * Send goods back to the supplier, or cancel the whole purchase (everything still returnable).
 * Stock leaves at this purchase's own cost; the preview mirrors the server, which decides.
 */
export function ReturnToSupplierDialog({ purchase: p, cancel = false, onClose, onDone }) {
    const t = useT();
    const money = useMoney();
    const toast = useToast();
    const left = (i) => i.quantity - (i.returnedQuantity ?? 0);
    const [qty, setQty] = useState(() => p.items.map((i) => (cancel ? String(left(i)) : "")));
    const [refundMethod, setRefundMethod] = useState("credit");
    const [reason, setReason] = useState("");
    const [key] = useState(newIdempotencyKey);
    const n = (i) => Math.min(Math.max(Math.trunc(Number(qty[i]) || 0), 0), left(p.items[i]));
    const amount = p.items.reduce((s, it, i) => s + (p.subtotal ? (it.lineTotal * n(i) * p.total) / (it.quantity * p.subtotal) : 0), 0);
    const clears = Math.min(amount, p.balanceDue);
    const refund = Math.max(amount - clears, 0);

    const submit = useAction(async () => {
        const body = cancel
            ? { cancel: true, refundMethod, reason, idempotencyKey: key }
            : { items: p.items.map((_, i) => ({ itemIndex: i, quantity: n(i) })).filter((x) => x.quantity > 0), refundMethod, reason, idempotencyKey: key };
        const res = await api.post(`/purchases/${p.id}/returns`, body);
        ["/purchases", "/suppliers", "/supplier-payments", "/products", "/inventory", "/reports", "/expenses", "/cash"].forEach(invalidate);
        toast.success(t("preturn.done"), `${res.purchaseReturn.returnNumber} · ${money(res.purchaseReturn.amount)}`);
        onDone?.();
        onClose();
    });

    return (
        <Dialog
            open
            onClose={onClose}
            icon={cancel ? Ban : Undo2}
            tone={cancel ? "danger" : "warning"}
            size="lg"
            title={cancel ? t("preturn.cancelTitle") : t("preturn.title")}
            description={cancel ? t("preturn.cancelText") : `${p.purchaseNumber} · ${p.supplier.name}`}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button variant={cancel ? "danger" : "primary"} loading={submit.loading} disabled={!(amount > 0) || reason.trim().length < 3} onClick={() => submit.run()}>
                        {cancel ? t("preturn.cancelButton") : t("preturn.submit")} · {money(amount)}
                    </Button>
                </>
            }
        >
            <div className="space-y-4 pb-3">
                {submit.error && <Alert tone="danger">{submit.error.message}</Alert>}
                <p className="text-sm text-fg-muted">{t("preturn.atCost")}</p>
                <ul className="divide-y divide-line rounded-xl border border-line">
                    {p.items.map((it, i) => (
                        <li key={i} className="flex flex-wrap items-center justify-between gap-3 p-3">
                            <div className="min-w-0">
                                <p className="text-sm font-medium text-fg">
                                    {it.productName} <span className="text-fg-muted">· {it.levelName}</span>
                                </p>
                                <p className="text-xs text-fg-muted">
                                    {t("preturn.bought")}: {it.quantity} · {money(it.unitCost)}
                                    {it.returnedQuantity > 0 && ` · ${it.returnedQuantity} ${t("preturn.already")}`}
                                </p>
                            </div>
                            {left(it) > 0 && (
                                <Input type="number" inputMode="numeric" min={0} max={left(it)} step={1} value={qty[i]} disabled={cancel} placeholder="0" onChange={(e) => setQty((q) => q.map((v, j) => (j === i ? e.target.value : v)))} className="h-9 w-24!" aria-label={t("preturn.quantity")} />
                            )}
                        </li>
                    ))}
                </ul>
                <dl className="space-y-1.5 rounded-xl bg-surface-2/70 p-4 text-sm">
                    <div className="flex justify-between">
                        <dt className="text-fg-muted">{t("preturn.value")}</dt>
                        <dd className="font-semibold tabular">{money(amount)}</dd>
                    </div>
                    {clears > 0 && (
                        <div className="flex justify-between">
                            <dt className="text-fg-muted">{t("preturn.clearsDebt")}</dt>
                            <dd className="tabular">{money(clears)}</dd>
                        </div>
                    )}
                    {refund > 0.004 && (
                        <div className="flex justify-between">
                            <dt className="text-fg-muted">{t("preturn.refund")}</dt>
                            <dd className="font-semibold text-success tabular">{money(refund)}</dd>
                        </div>
                    )}
                </dl>
                {refund > 0.004 && (
                    <Field label={t("preturn.refundAs")}>
                        <Segmented
                            label={t("preturn.refundAs")}
                            value={refundMethod}
                            onChange={setRefundMethod}
                            options={[
                                { value: "credit", label: t("preturn.credit") },
                                { value: "cash", label: t("preturn.cash") },
                            ]}
                        />
                    </Field>
                )}
                <Field label={t("common.reason")}>
                    <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="min-h-14" />
                </Field>
            </div>
        </Dialog>
    );
}
