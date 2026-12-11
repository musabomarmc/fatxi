import { useState } from "react";
import { AlertTriangle, CalendarClock, CalendarX2, FileText, History, Percent, ShieldCheck, ShieldOff, StickyNote, UserCog, Wallet } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Badge, Button, Checkbox, Dialog, EmptyState, Field, Input, Pagination, Segmented, Select, Skeleton, Textarea } from "../../components/ui/index.js";
import { StatCard } from "../products/components.jsx";
import { useMoney, useT } from "./shared.js";

export const ACCOUNT_TONE = { active: "success", pending: "warning", suspended: "danger", cancelled: "neutral" };

/** Status badge for a customer account (shown only when it matters, unless `always`). */
export function AccountBadge({ customer, always = false }) {
    const t = useT();
    const s = customer.accountStatus ?? "active";
    if (s === "active" && !always) return null;
    return <Badge tone={ACCOUNT_TONE[s]}>{t(`account.status.${s}`)}</Badge>;
}

/* ─── Manage this customer ─────────────────────────────────────────────────────────────── */

/**
 * Account status and credit rules for one customer — each setting independent of the others.
 * Every change is recorded in the customer's activity history (with the reason).
 */
export function ManageCustomerDialog({ customer: c, open, onClose, onSaved }) {
    const t = useT();
    const toast = useToast();
    const [v, setV] = useState({
        accountStatus: c.accountStatus ?? "active",
        allowPendingPurchases: Boolean(c.allowPendingPurchases),
        creditAllowed: c.creditAllowed !== false,
        debtLimit: c.debtLimit === null || c.debtLimit === undefined ? "" : String(c.debtLimit),
        blockWhenOverdue: Boolean(c.blockWhenOverdue),
        reason: "",
    });
    const set = (k) => (val) => setV((s) => ({ ...s, [k]: val }));
    const needsReason = v.accountStatus !== (c.accountStatus ?? "active") && ["suspended", "cancelled"].includes(v.accountStatus);

    const save = useAction(async () => {
        const body = {};
        if (v.accountStatus !== (c.accountStatus ?? "active")) body.accountStatus = v.accountStatus;
        if (v.allowPendingPurchases !== Boolean(c.allowPendingPurchases)) body.allowPendingPurchases = v.allowPendingPurchases;
        if (v.creditAllowed !== (c.creditAllowed !== false)) body.creditAllowed = v.creditAllowed;
        const limit = v.debtLimit.trim() === "" ? null : Number(v.debtLimit);
        if (limit !== (c.debtLimit ?? null)) body.debtLimit = limit;
        if (v.blockWhenOverdue !== Boolean(c.blockWhenOverdue)) body.blockWhenOverdue = v.blockWhenOverdue;
        const res = await api.put(`/customers/${c.id}/rules`, { ...body, reason: v.reason });
        ["/customers"].forEach(invalidate);
        toast.success(t("account.saved"), res.customer.name);
        onSaved?.(res.customer);
        onClose();
    });

    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={UserCog}
            size="lg"
            title={t("account.manageTitle")}
            description={c.name}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button loading={save.loading} disabled={needsReason && v.reason.trim().length < 3} onClick={() => save.run()}>
                        {t("account.save")}
                    </Button>
                </>
            }
        >
            <div className="space-y-5 pb-3">
                {save.error && <Alert tone="danger">{save.error.message}</Alert>}
                <section className="space-y-2">
                    <h3 className="text-sm font-semibold text-fg">{t("account.statusTitle")}</h3>
                    <Segmented
                        label={t("account.statusTitle")}
                        value={v.accountStatus}
                        onChange={set("accountStatus")}
                        options={["active", "pending", "suspended", "cancelled"].map((s) => ({ value: s, label: t(`account.status.${s}`) }))}
                    />
                    <p className="text-xs text-fg-muted">{t(`account.statusHelp.${v.accountStatus}`)}</p>
                    {v.accountStatus === "pending" && <Checkbox checked={v.allowPendingPurchases} onChange={set("allowPendingPurchases")} label={t("account.allowPending")} />}
                </section>

                <section className="space-y-3 border-t border-line pt-4">
                    <h3 className="text-sm font-semibold text-fg">{t("account.creditTitle")}</h3>
                    <Segmented
                        label={t("account.creditTitle")}
                        value={v.creditAllowed ? "yes" : "no"}
                        onChange={(x) => set("creditAllowed")(x === "yes")}
                        options={[
                            { value: "yes", label: t("account.creditAllowed") },
                            { value: "no", label: t("account.creditDenied") },
                        ]}
                    />
                    <p className="text-xs text-fg-muted">{v.creditAllowed ? t("account.creditAllowedHelp") : t("account.creditDeniedHelp")}</p>
                    <Field label={t("account.debtLimit")} hint={t("account.debtLimitHint")} optional>
                        <Input type="number" inputMode="decimal" min={0} step="0.01" value={v.debtLimit} onChange={(e) => set("debtLimit")(e.target.value)} placeholder={t("account.noLimit")} className="sm:w-48!" />
                    </Field>
                </section>

                <section className="space-y-2 border-t border-line pt-4">
                    <h3 className="text-sm font-semibold text-fg">{t("account.restrictionsTitle")}</h3>
                    <Checkbox checked={v.blockWhenOverdue} onChange={set("blockWhenOverdue")} label={t("account.blockOverdue")} description={t("account.blockOverdueHelp")} />
                </section>

                <Field label={t("common.reason")} hint={needsReason ? t("account.reasonRequired") : t("account.reasonHint")} optional={!needsReason}>
                    <Textarea value={v.reason} onChange={(e) => set("reason")(e.target.value)} maxLength={300} className="min-h-14" />
                </Field>
            </div>
        </Dialog>
    );
}

export function CustomerDiscountDialog({ customer: c, open, onClose, onSaved }) {
    const t = useT();
    const toast = useToast();
    const [percent, setPercent] = useState(String(c.discountPercent ?? 0));
    const save = useAction(async () => {
        const res = await api.put(`/customers/${c.id}/discount`, { percent: Number(percent) });
        ["/customers"].forEach(invalidate);
        toast.success(t("customers.discountSaved"), c.name);
        onSaved?.(res.customer);
        onClose();
    });

    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={Percent}
            size="sm"
            title={t("customers.discountTitle")}
            description={t("customers.discountHelp")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
                    <Button loading={save.loading} onClick={() => save.run()}>{t("common.save")}</Button>
                </>
            }
        >
            <div className="space-y-3 pb-3">
                {save.error && <Alert tone="danger">{save.error.message}</Alert>}
                <Field label={t("customers.discountPercent")} hint={t("customers.discountMarginHint")}>
                    <Input type="number" inputMode="decimal" min={0} max={100} step="0.01" value={percent} onChange={(e) => setPercent(e.target.value)} />
                </Field>
            </div>
        </Dialog>
    );
}

/** What the account can't do right now — shown on the profile. */
export function AccountRulesBanner({ customer: c }) {
    const t = useT();
    const money = useMoney();
    const s = c.accountStatus ?? "active";
    const chips = [];
    if (c.creditAllowed === false) chips.push(t("account.creditDenied"));
    if (c.debtLimit !== null && c.debtLimit !== undefined) chips.push(`${t("account.debtLimit")}: ${money(c.debtLimit)}`);
    if (c.blockWhenOverdue) chips.push(t("account.blockOverdueShort"));
    if (s === "active" && !chips.length) return null;
    return (
        <Alert tone={s === "active" ? "info" : s === "pending" ? "warning" : "danger"} className="mb-6" title={s === "active" ? t("account.rulesTitle") : t(`account.banner.${s}`)}>
            {s !== "active" && c.statusReason && <p>{c.statusReason}</p>}
            {s === "pending" && c.allowPendingPurchases && <p>{t("account.allowPending")}</p>}
            {chips.length > 0 && <p className="mt-1">{chips.join(" · ")}</p>}
        </Alert>
    );
}

/* ─── Financial overview ───────────────────────────────────────────────────────────────── */

export function OverviewCards({ customerId }) {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    const { data } = useApiQuery(`/customers/${customerId}/overview`, { staleMs: 3_000 });
    const o = data?.overview;
    if (!o) return <Skeleton className="mb-6 h-24" />;
    return (
        <div className="fit-stats mb-6 gap-3">
            <StatCard icon={CalendarX2} tone={o.overdue > 0 ? "danger" : "success"} label={t("account.overdueDebt")} value={money(o.overdue)} hint={`${o.overdueInvoices} ${t("common.invoices").toLowerCase()}`} />
            <StatCard icon={Wallet} tone="purple" label={t("account.availableCredit")} value={o.availableCredit === null ? t("account.noLimit") : money(o.availableCredit)} hint={o.debtLimit === null ? undefined : `${t("account.debtLimit")}: ${money(o.debtLimit)}`} />
            <StatCard icon={FileText} tone={o.unpaidInvoices ? "warning" : "success"} label={t("account.unpaidInvoices")} value={o.unpaidInvoices} hint={`${t("account.partialInvoices")}: ${o.partialInvoices}`} />
            <StatCard icon={CalendarClock} tone="info" label={t("account.lastPayment")} value={o.lastPaymentAt ? fmt.date(o.lastPaymentAt) : t("customers.never")} hint={o.pendingInvoices ? `${t("account.pendingInvoices")}: ${o.pendingInvoices}` : undefined} />
        </div>
    );
}

/* ─── Debts: due date + note per invoice ───────────────────────────────────────────────── */

export function DebtDialog({ customerId, sale, open, onClose, onDone }) {
    const t = useT();
    const toast = useToast();
    const money = useMoney();
    const { can } = useAuth();
    const [dueDate, setDueDate] = useState(sale.dueDate ? String(sale.dueDate).slice(0, 10) : "");
    const [note, setNote] = useState("");
    const save = useAction(async () => {
        const before = sale.dueDate ? String(sale.dueDate).slice(0, 10) : "";
        if (can("customers:restrict") && dueDate !== before) await api.patch(`/sales/${sale.id}/due-date`, { dueDate: dueDate || null, reason: note });
        if (note.trim()) await api.post(`/customers/${customerId}/notes`, { kind: "debt", text: note.trim(), saleId: sale.id });
        ["/customers", "/sales", "/finance"].forEach(invalidate);
        toast.success(t("account.debtSaved"), sale.invoiceNumber);
        onDone?.();
        onClose();
    });
    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={CalendarClock}
            title={t("account.debtTitle")}
            description={`${sale.invoiceNumber} · ${t("common.due")}: ${money(sale.balanceDue)}`}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button loading={save.loading} onClick={() => save.run()}>
                        {t("account.save")}
                    </Button>
                </>
            }
        >
            <div className="space-y-4 pb-3">
                {save.error && <Alert tone="danger">{save.error.message}</Alert>}
                {can("customers:restrict") && (
                    <Field label={t("common.dueDate")} optional>
                        <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="sm:w-48!" />
                    </Field>
                )}
                <Field label={t("account.debtNote")} optional>
                    <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} className="min-h-16" />
                </Field>
            </div>
        </Dialog>
    );
}

/* ─── Notes ────────────────────────────────────────────────────────────────────────────── */

const NOTE_KINDS = ["general", "agreement", "condition", "restriction", "debt"];

export function NotesPanel({ customerId }) {
    const t = useT();
    const fmt = useFormat();
    const { can } = useAuth();
    const [page, setPage] = useState(1);
    const [kind, setKind] = useState("general");
    const [text, setText] = useState("");
    const { data, reload } = useApiQuery(`/customers/${customerId}/notes${qs({ page, limit: 20 })}`, { staleMs: 2_000 });
    const add = useAction(async () => {
        await api.post(`/customers/${customerId}/notes`, { kind, text });
        setText("");
        reload();
    });
    return (
        <div>
            {can("customers:edit") && (
                <div className="space-y-3 border-b border-line p-5">
                    {add.error && <Alert tone="danger">{add.error.message}</Alert>}
                    <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
                        <Select aria-label={t("account.noteType")} value={kind} onChange={(e) => setKind(e.target.value)} options={NOTE_KINDS.map((k) => ({ value: k, label: t(`account.noteKinds.${k}`) }))} />
                        <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder={t("account.notePlaceholder")} className="min-h-14" />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                        <p className="text-xs text-fg-subtle">{t("account.notesPrivate")}</p>
                        <Button size="sm" leftIcon={StickyNote} loading={add.loading} disabled={text.trim().length < 2} onClick={() => add.run()}>
                            {t("account.addNote")}
                        </Button>
                    </div>
                </div>
            )}
            {!data ? (
                <Skeleton className="m-5 h-24" />
            ) : !data.items.length ? (
                <EmptyState compact icon={StickyNote} title={t("account.noNotes")} />
            ) : (
                <>
                    <ul className="divide-y divide-line">
                        {data.items.map((n) => (
                            <li key={n.id} className="space-y-1 px-5 py-3 text-sm">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                                    <Badge>{t(`account.noteKinds.${n.kind}`)}</Badge>
                                    {n.invoiceNumber && <span className="font-mono">{n.invoiceNumber}</span>}
                                    <span>
                                        {fmt.dateTime(n.createdAt)} · {n.by}
                                    </span>
                                </div>
                                <p className="whitespace-pre-wrap text-fg">{n.text}</p>
                            </li>
                        ))}
                    </ul>
                    <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
                </>
            )}
        </div>
    );
}

/* ─── Activity history ─────────────────────────────────────────────────────────────────── */

const show = (v, money, key = (k) => k) => {
    if (v === null || v === undefined || v === "") return "—";
    if (typeof v === "boolean") return v ? "✓" : "✗";
    if (typeof v === "number") return money(v);
    if (typeof v === "object")
        return Object.entries(v)
            .filter(([, x]) => x !== null && x !== "" && !(Array.isArray(x) && !x.length))
            .map(([k, x]) => `${key(k)}: ${Array.isArray(x) ? x.join(", ") : typeof x === "number" ? money(x) : x}`)
            .join(" · ");
    return String(v);
};

export function ActivityPanel({ customerId }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const [page, setPage] = useState(1);
    const { data } = useApiQuery(`/customers/${customerId}/activity${qs({ page, limit: 25 })}`, { staleMs: 2_000 });
    if (!data) return <Skeleton className="m-5 h-24" />;
    if (!data.items.length) return <EmptyState compact icon={History} title={t("account.noActivity")} />;
    const label = (a) => t(`account.actions.${a.action.replace(/\./g, "_")}`, { defaultValue: a.action });
    const fieldLabel = (f) => (f ? t(`account.fields.${f.replace(/\./g, "_")}`, { defaultValue: f }) : "");
    return (
        <>
            <ul className="divide-y divide-line">
                {data.items.map((a) => {
                    const icon = a.action === "override" ? ShieldOff : a.action.startsWith("status") ? AlertTriangle : ShieldCheck;
                    const Icon = icon;
                    const isMoneyField = a.field === "debtLimit";
                    const fmtVal = (v) => (a.field === "accountStatus" && typeof v === "string" ? t(`account.status.${v}`) : isMoneyField && typeof v === "number" ? money(v) : isMoneyField && v === null ? t("account.noLimit") : show(v, money, (k) => t(`account.valueKeys.${k}`, { defaultValue: k })));
                    return (
                        <li key={a.id} className="flex gap-3 px-5 py-3 text-sm">
                            <Icon className="mt-0.5 size-4 shrink-0 text-fg-subtle" aria-hidden />
                            <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="font-medium text-fg">
                                    {label(a)}
                                    {a.field && <span className="font-normal text-fg-muted"> · {fieldLabel(a.field)}</span>}
                                    {a.reference && <span className="ml-1.5 font-mono text-xs text-fg-muted">{a.reference}</span>}
                                </p>
                                {(a.previousValue !== null || a.newValue !== null || isMoneyField) && (
                                    <p className="text-xs text-fg-muted">
                                        {(a.previousValue !== null || isMoneyField) && a.action !== "override" && (
                                            <>
                                                {fmtVal(a.previousValue)} →{" "}
                                            </>
                                        )}
                                        <span className="text-fg">{fmtVal(a.newValue)}</span>
                                    </p>
                                )}
                                {a.reason && <p className="text-xs text-fg-muted">“{a.reason}”</p>}
                                <p className="text-xs text-fg-subtle">
                                    {fmt.dateTime(a.createdAt)} · {a.by}
                                </p>
                            </div>
                        </li>
                    );
                })}
            </ul>
            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
        </>
    );
}

/* ─── Overriding a restriction ─────────────────────────────────────────────────────────── */

/**
 * Wrap an action that may hit a customer restriction. If it does and the person may override, ask
 * for a reason and retry with `{ override: { reason } }`. Render `dialog` somewhere in the page.
 * run(fn): fn(override?) → Promise
 */
export function useOverride() {
    const { can } = useAuth();
    const [pending, setPending] = useState(null);
    const run = async (fn) => {
        try {
            return await fn(undefined);
        } catch (err) {
            if (err?.code !== "CUSTOMER_RESTRICTED" || !can("customers:override")) throw err;
            return new Promise((resolve, reject) => setPending({ err, fn, resolve, reject }));
        }
    };
    const dialog = pending ? (
        <OverrideDialog
            message={pending.err.message}
            onCancel={() => {
                pending.reject(pending.err);
                setPending(null);
            }}
            onConfirm={async (reason) => {
                const p = pending;
                setPending(null);
                try {
                    p.resolve(await p.fn({ reason }));
                } catch (e) {
                    p.reject(e);
                }
            }}
        />
    ) : null;
    return { run, dialog };
}

function OverrideDialog({ message, onCancel, onConfirm }) {
    const t = useT();
    const [reason, setReason] = useState("");
    return (
        <Dialog
            open
            onClose={onCancel}
            icon={ShieldOff}
            tone="warning"
            title={t("account.overrideTitle")}
            description={message}
            footer={
                <>
                    <Button variant="secondary" onClick={onCancel}>
                        {t("common.cancel")}
                    </Button>
                    <Button variant="danger" disabled={reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>
                        {t("account.overrideConfirm")}
                    </Button>
                </>
            }
        >
            <div className="space-y-3 pb-3">
                <p className="text-sm text-fg-muted">{t("account.overrideText")}</p>
                <Field label={t("common.reason")}>
                    <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="min-h-14" autoFocus />
                </Field>
            </div>
        </Dialog>
    );
}
