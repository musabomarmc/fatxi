import { useState } from "react";
import { BellRing, CalendarCheck, CalendarClock, CalendarPlus, CalendarX2, HandCoins, Pencil, Trash2, UserRound } from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Badge, Button, Card, CardBody, Dialog, EmptyState, Field, Input, Skeleton, Textarea } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { AccountBadge } from "./CustomerManage.jsx";
import { isoDay, useMoney, useT } from "./shared.js";

/*
 * Debt management inside a customer's profile: payment agreements (promises to pay), reminders and
 * upcoming payments. A promise is never money — only registered payments reduce the debt.
 */

export const STATE_TONE = { overdue: "danger", due: "warning", soon: "warning", upcoming: "info", undated: "neutral" };
const CLOSED_TONE = { kept: "success", partly_kept: "warning", replaced: "neutral", cancelled: "neutral" };

export function useAgreements(customerId, enabled = true) {
    return useApiQuery(enabled ? `/customers/${customerId}/agreements` : null, { staleMs: 2_000 });
}

/** Days from today to an ISO date (negative = past). */
const daysUntil = (iso) => {
    const d = new Date(`${iso}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((d - today) / 86_400_000);
};

/** "In 3 days" / "Today" / "2 days late". */
export function useWhen() {
    const t = useT();
    return (iso) => {
        const n = daysUntil(iso);
        return n === 0 ? t("debt.today") : n > 0 ? t("debt.inDays", { count: n }) : t("debt.daysLate", { count: -n });
    };
}

/** Reminder shown at the top of the profile when a promised payment is close, due or overdue. */
export function AgreementBanner({ agreement: a, onPay, onChange }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const when = useWhen();
    if (!a || !["soon", "due", "overdue"].includes(a.state)) return null;
    return (
        <Alert
            tone={a.state === "overdue" ? "danger" : "warning"}
            className="mb-6"
            title={t(`debt.banner.${a.state}`, { date: fmt.date(`${a.dueDate}T12:00:00`), when: when(a.dueDate) })}
            action={
                <div className="flex flex-wrap gap-2">
                    {onPay && (
                        <Button size="sm" leftIcon={HandCoins} onClick={onPay}>
                            {t("debt.registerPayment")}
                        </Button>
                    )}
                    {onChange && (
                        <Button size="sm" variant="secondary" leftIcon={Pencil} onClick={onChange}>
                            {t("debt.changeAgreement")}
                        </Button>
                    )}
                </div>
            }
        >
            {[a.expectedAmount !== null ? `${t("debt.promised")}: ${money(a.expectedAmount)}` : null, a.notes].filter(Boolean).join(" · ")}
        </Alert>
    );
}

/** Customer information and account status (Overview). */
export function CustomerInfoCard({ customer: c }) {
    const t = useT();
    const fmt = useFormat();
    const rows = [
        [t("debt.name"), c.name],
        [t("debt.phone"), c.phone || "—"],
        [t("debt.address"), c.address || "—"],
        [t("debt.customerSince"), `${fmt.date(c.createdAt)} · ${c.createdBy.name}`],
    ];
    return (
        <Card className="mb-6">
            <CardBody className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-fg">
                        <UserRound className="size-4 text-fg-subtle" aria-hidden />
                        {t("debt.customerInfo")}
                    </h3>
                    <AccountBadge customer={c} always />
                </div>
                <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                    {rows.map(([k, v]) => (
                        <div key={k}>
                            <dt className="text-xs text-fg-subtle">{k}</dt>
                            <dd className="text-fg">{v}</dd>
                        </div>
                    ))}
                </dl>
            </CardBody>
        </Card>
    );
}

/** The current agreement as a card (Debt management + Upcoming payments). */
export function AgreementCard({ agreement: a, onChange, onRemove }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const when = useWhen();
    const { can } = useAuth();
    return (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-surface-2/50 p-4">
            <div className="flex gap-3">
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", a ? "bg-accent-soft text-accent-ink" : "bg-surface-3 text-fg-subtle")}>
                    <CalendarClock className="size-5" aria-hidden />
                </span>
                <div className="space-y-0.5 text-sm">
                    <p className="font-semibold text-fg">{t("debt.nextPayment")}</p>
                    {!a ? (
                        <p className="text-fg-muted">{t("debt.noAgreement")}</p>
                    ) : (
                        <>
                            <p className="flex flex-wrap items-center gap-2 text-fg">
                                {a.dueDate ? fmt.date(`${a.dueDate}T12:00:00`) : t("debt.noDate")}
                                {a.dueDate && <span className="text-fg-muted">({when(a.dueDate)})</span>}
                                <Badge tone={STATE_TONE[a.state]}>{t(`debt.state.${a.state}`)}</Badge>
                            </p>
                            <p className="text-fg-muted">
                                {t("debt.expectedAmount")}: <span className="text-fg">{a.expectedAmount !== null ? money(a.expectedAmount) : t("debt.anyAmount")}</span>
                            </p>
                            {a.notes && <p className="text-fg-muted">“{a.notes}”</p>}
                            <p className="text-xs text-fg-subtle">
                                {fmt.dateTime(a.createdAt)} · {a.createdBy}
                            </p>
                        </>
                    )}
                </div>
            </div>
            {can("payments:receive") && (
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" leftIcon={a ? Pencil : CalendarPlus} onClick={onChange}>
                        {a ? t("debt.changeAgreement") : t("debt.setAgreement")}
                    </Button>
                    {a && (
                        <Button size="sm" variant="ghost" leftIcon={Trash2} onClick={onRemove}>
                            {t("debt.removeAgreement")}
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
}

/** Set / change the promise (without a payment). The old one stays in the history. */
export function AgreementDialog({ customerId, agreement, open, onClose, onDone }) {
    const t = useT();
    const toast = useToast();
    const [v, setV] = useState({ dueDate: agreement?.dueDate ?? "", expectedAmount: agreement?.expectedAmount ?? "", notes: agreement?.notes ?? "" });
    const save = useAction(async () => {
        await api.put(`/customers/${customerId}/agreement`, { dueDate: v.dueDate || null, expectedAmount: v.expectedAmount === "" ? null : v.expectedAmount, notes: v.notes });
        ["/customers"].forEach(invalidate);
        toast.success(t("debt.agreementSaved"));
        onDone?.();
        onClose();
    });
    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={CalendarPlus}
            title={agreement ? t("debt.changeAgreement") : t("debt.setAgreement")}
            description={t("debt.agreementHint")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button loading={save.loading} disabled={!v.dueDate && v.expectedAmount === "" && !v.notes.trim()} onClick={() => save.run()}>
                        {t("account.save")}
                    </Button>
                </>
            }
        >
            <div className="space-y-4 pb-3">
                {save.error && <Alert tone="danger">{save.error.message}</Alert>}
                <AgreementFields value={v} onChange={setV} />
            </div>
        </Dialog>
    );
}

/** Date (optional) + expected amount (optional) + promise notes. */
export function AgreementFields({ value: v, onChange }) {
    const t = useT();
    const set = (k) => (e) => onChange((s) => ({ ...s, [k]: e.target.value }));
    return (
        <>
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("debt.nextDate")} hint={t("debt.nextDateHint")} optional>
                    <Input type="date" min={isoDay(0)} value={v.dueDate} onChange={set("dueDate")} />
                </Field>
                <Field label={t("debt.expectedAmount")} optional>
                    <Input type="number" inputMode="decimal" min={0} step="0.01" value={v.expectedAmount} onChange={set("expectedAmount")} placeholder={t("debt.anyAmount")} />
                </Field>
            </div>
            <Field label={t("debt.promiseNotes")} optional>
                <Textarea value={v.notes} onChange={set("notes")} maxLength={1000} className="min-h-14" />
            </Field>
        </>
    );
}

export function RemoveAgreementDialog({ customerId, open, onClose, onDone }) {
    const t = useT();
    const [reason, setReason] = useState("");
    const remove = useAction(async () => {
        await api.post(`/customers/${customerId}/agreement/cancel`, { reason });
        invalidate("/customers");
        onDone?.();
        onClose();
    });
    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={CalendarX2}
            tone="warning"
            title={t("debt.removeAgreement")}
            description={t("debt.removeHint")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button variant="danger" loading={remove.loading} onClick={() => remove.run()}>
                        {t("debt.removeAgreement")}
                    </Button>
                </>
            }
        >
            <div className="space-y-3 pb-3">
                {remove.error && <Alert tone="danger">{remove.error.message}</Alert>}
                <Field label={t("common.reason")} optional>
                    <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="min-h-14" />
                </Field>
            </div>
        </Dialog>
    );
}

/** Upcoming payments: the current promise, its reminder status, and every earlier promise. */
export function UpcomingPanel({ data, onChange, onRemove }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    if (!data) return <Skeleton className="m-5 h-32" />;
    const a = data.active;
    return (
        <div className="space-y-5 p-5">
            <AgreementCard agreement={a} onChange={onChange} onRemove={onRemove} />
            {a?.dueDate && (
                <p className="flex items-start gap-2 text-sm text-fg-muted">
                    <BellRing className="mt-0.5 size-4 shrink-0 text-accent-ink" aria-hidden />
                    {t("debt.reminderInfo", { days: data.reminderDaysBefore })}
                </p>
            )}
            {a && !a.dueDate && <p className="text-sm text-fg-muted">{t("debt.noReminders")}</p>}
            <div>
                <p className="mb-2 text-xs font-medium text-fg-subtle uppercase">{t("debt.previousAgreements")}</p>
                {!data.history.length ? (
                    <EmptyState compact icon={CalendarCheck} title={t("debt.noPrevious")} />
                ) : (
                    <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                        {data.history.map((h) => (
                            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                                <span className="space-y-0.5">
                                    <span className="block text-fg">
                                        {h.dueDate ? fmt.date(`${h.dueDate}T12:00:00`) : t("debt.noDate")}
                                        {h.expectedAmount !== null && <span className="text-fg-muted"> · {money(h.expectedAmount)}</span>}
                                        {h.notes && <span className="text-fg-muted"> · “{h.notes}”</span>}
                                    </span>
                                    <span className="block text-xs text-fg-subtle">
                                        {fmt.date(h.createdAt)} {h.createdBy} → {h.closedAt ? fmt.date(h.closedAt) : ""} {h.closedBy ?? ""} {h.closeReason ? `· ${h.closeReason}` : ""}
                                    </span>
                                </span>
                                <span className="flex items-center gap-2">
                                    {h.paidTowards > 0 && <span className="text-xs text-success tabular">{money(h.paidTowards)}</span>}
                                    <Badge tone={CLOSED_TONE[h.status]}>{t(`debt.closed.${h.status}`)}</Badge>
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}
