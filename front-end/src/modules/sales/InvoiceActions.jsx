import { useState } from "react";
import { Ban, CheckCircle2 } from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Button, Dialog, Field, Input, Select, Textarea } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { isoDay, r2, useMoney, useSalesSettings, useT } from "./shared.js";
import { useOverride } from "./CustomerManage.jsx";

const refreshAll = () => ["/sales", "/customers", "/payments", "/finance", "/products", "/inventory"].forEach(invalidate);

/**
 * Complete a pending invoice — or the difference still waiting after an edit: the customer pays now,
 * and/or the rest is registered as their debt. Store credit is used first (as on the server).
 */
export function CompleteDialog({ sale, open, onClose, onDone }) {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    const toast = useToast();
    const { can } = useAuth();
    const settings = useSalesSettings();
    const { data: cust } = useApiQuery(sale.customer && can("customers:view") ? `/customers/${sale.customer.id}` : null);
    const [received, setReceived] = useState(null); // null = full amount
    const [method, setMethod] = useState("cash");
    const [reference, setReference] = useState("");
    const [dueDate, setDueDate] = useState("");
    const [openedAt] = useState(() => Date.now());
    const ov = useOverride();

    const due = sale.pendingAmount;
    const creditApplied = Math.min(cust?.customer?.storeCredit ?? 0, due);
    const dueNow = r2(due - creditApplied);
    const paid = received === null ? dueNow : Math.min(r2(received), dueNow);
    const changeBack = received === null ? 0 : r2(Math.max(r2(received) - dueNow, 0));
    const remaining = r2(dueNow - paid);
    const problem = remaining > 0 ? (!sale.customer ? t("newSale.needCustomer") : !can("sales:credit") ? t("newSale.noCreditPermission") : null) : null;

    const submit = useAction(async () => {
        const res = await ov.run((override) => api.post(`/sales/${sale.id}/complete`, { amountPaid: paid, paymentMethod: method, paymentReference: reference, dueDate: remaining > 0 ? dueDate || undefined : undefined, override }));
        refreshAll();
        toast.success(t("stage.completed"), `${res.sale.invoiceNumber}${changeBack > 0 ? ` · ${t("newSale.change")}: ${money(changeBack)}` : ""}`);
        onDone?.(res.sale);
        onClose();
    });

    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={CheckCircle2}
            tone="success"
            title={t("stage.completeTitle")}
            description={`${sale.invoiceNumber} · ${sale.customerName}`}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button loading={submit.loading} disabled={Boolean(problem)} onClick={() => submit.run()}>
                        {t("stage.complete")} · {money(due)}
                    </Button>
                </>
            }
        >
            <div className="space-y-4 pb-3">
                {ov.dialog}
                {submit.error && <Alert tone="danger">{submit.error.message}</Alert>}
                <dl className="space-y-1.5 rounded-xl bg-surface-2/70 p-4 text-sm">
                    <div className="flex justify-between">
                        <dt className="text-fg-muted">{sale.completed ? t("stage.difference") : t("invoice.total")}</dt>
                        <dd className="font-semibold tabular">{money(due)}</dd>
                    </div>
                    {creditApplied > 0 && (
                        <div className="flex justify-between">
                            <dt className="text-fg-muted">{t("newSale.creditApplied")}</dt>
                            <dd className="tabular text-accent-ink">− {money(creditApplied)}</dd>
                        </div>
                    )}
                    <div className="flex justify-between border-t border-line pt-1.5">
                        <dt className="font-medium text-fg">{t("newSale.dueNow")}</dt>
                        <dd className="font-bold tabular">{money(dueNow)}</dd>
                    </div>
                </dl>
                <Field label={t("newSale.amountPaid")}>
                    <Input type="number" inputMode="decimal" min={0} step="0.01" value={received === null ? String(dueNow) : received} onChange={(e) => setReceived(e.target.value)} className="h-11 text-lg font-semibold" />
                </Field>
                <div className="flex gap-2">
                    <Button size="sm" variant="secondary" className="flex-1" onClick={() => setReceived(null)}>
                        {t("newSale.payFull")}
                    </Button>
                    <Button size="sm" variant="secondary" className="flex-1" onClick={() => setReceived("0")}>
                        {t("newSale.payNothing")}
                    </Button>
                </div>
                {paid > 0 && (
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label={t("newSale.paymentMethod")}>
                            <Select value={method} onChange={(e) => setMethod(e.target.value)} options={settings.paymentMethods.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
                        </Field>
                        {method !== "cash" && (
                            <Field label={t("payment.reference")} optional>
                                <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />
                            </Field>
                        )}
                    </div>
                )}
                {changeBack > 0 && (
                    <div className="flex items-center justify-between rounded-xl border border-success/20 bg-success-soft px-4 py-3">
                        <span className="text-sm font-medium text-success">{t("newSale.change")}</span>
                        <span className="text-lg font-bold text-success tabular">{money(changeBack)}</span>
                    </div>
                )}
                {remaining > 0 && (
                    <div className={cn("space-y-3 rounded-xl border p-4", problem ? "border-danger/20 bg-danger-soft" : "border-warning/20 bg-warning-soft/70")}>
                        <div className="flex justify-between text-sm">
                            <span className="font-medium text-fg">{t("newSale.remaining")}</span>
                            <span className="font-bold text-danger tabular">{money(remaining)}</span>
                        </div>
                        {problem ? (
                            <p className="text-sm font-medium text-danger">{problem}</p>
                        ) : (
                            !sale.dueDate && (
                                <Field label={t("newSale.dueDate")} hint={!dueDate && settings.defaultDueDays ? fmt.date(new Date(openedAt + settings.defaultDueDays * 86_400_000)) : undefined}>
                                    <Input type="date" min={isoDay(0)} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                                </Field>
                            )
                        )}
                    </div>
                )}
            </div>
        </Dialog>
    );
}

/** Cancel a pending invoice that was never completed: products go back into stock. */
export function CancelPendingDialog({ sale, open, onClose, onDone }) {
    const t = useT();
    const toast = useToast();
    const [reason, setReason] = useState("");
    const submit = useAction(async () => {
        const res = await api.post(`/sales/${sale.id}/cancel`, { reason });
        refreshAll();
        toast.success(t("stage.cancelledDone"), res.sale.invoiceNumber);
        onDone?.(res.sale);
        onClose();
    });
    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={Ban}
            tone="danger"
            title={t("stage.cancelTitle")}
            description={t("stage.cancelText")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button variant="danger" loading={submit.loading} disabled={reason.trim().length < 3} onClick={() => submit.run()}>
                        {t("stage.cancel")}
                    </Button>
                </>
            }
        >
            <div className="space-y-4 pb-3">
                {submit.error && <Alert tone="danger">{submit.error.message}</Alert>}
                <Field label={t("common.reason")}>
                    <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="min-h-14" />
                </Field>
            </div>
        </Dialog>
    );
}

/** One "taken" tick for an invoice line. Unticked = not known whether the customer took it. */
export function TakenTick({ sale, index, item, onChanged }) {
    const t = useT();
    const toast = useToast();
    const { can } = useAuth();
    const [busy, setBusy] = useState(false);
    const toggle = async () => {
        setBusy(true);
        try {
            const res = await api.put(`/sales/${sale.id}/items/${index}/taken`, { taken: !item.taken });
            onChanged?.(res.sale);
        } catch (err) {
            toast.fromError(err, err.message);
        } finally {
            setBusy(false);
        }
    };
    const editable = can("sales:deliver") && sale.completed && sale.stage !== "cancelled";
    return (
        <button
            type="button"
            disabled={!editable || busy}
            onClick={toggle}
            title={item.taken ? t("stage.takenBy", { name: item.takenBy ?? "" }) : t("stage.takenHint")}
            aria-label={t("stage.taken")}
            aria-pressed={item.taken}
            className={cn(
                "inline-flex size-6 items-center justify-center rounded-md border text-sm font-bold transition-colors",
                item.taken ? "border-success bg-success text-white" : "border-line bg-surface text-transparent",
                editable ? "cursor-pointer hover:border-success" : "cursor-default opacity-70",
                "print:opacity-100"
            )}
        >
            ✓
        </button>
    );
}
