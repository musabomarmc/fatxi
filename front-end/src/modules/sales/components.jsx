import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, CalendarClock, Copy, FileText, PackageCheck, PackageOpen, Phone, Printer, Search, User, UserPlus, X } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery, useDebounce } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Badge, Button, Card, Dialog, Field, Input, Select, SettingRow, Spinner, Switch, Textarea, Segmented } from "../../components/ui/index.js";
import { APP } from "../../config/app.js";
import { cn } from "../../lib/utils.js";
import { STATUS_TONE, isoDay, newIdempotencyKey, r2, useMoney, useSalesSettings, useT } from "./shared.js";
import { AgreementFields } from "./DebtManagement.jsx";

/* Small pieces ───────────────────────────────────────────────────────────────────────── */

export function StatusBadge({ status }) {
    const t = useT();
    if (!status) return null;
    return <Badge tone={STATUS_TONE[status] ?? "neutral"}>{t(`status.${status}`)}</Badge>;
}

/** Shown on printable pages: hidden when printing. */
export function PrintBar({ children }) {
    const t = useT();
    return (
        <div className="mb-4 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-line/70 bg-surface/70 p-2 shadow-xs backdrop-blur-sm print:hidden">
            {children}
            <Button leftIcon={Printer} onClick={() => window.print()}>
                {t("common.print")}
            </Button>
        </div>
    );
}

/** Store header for invoices, receipts and statements. */
export function DocumentHeader({ title, number, date }) {
    const fmt = useFormat();
    return (
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
            <div className="flex items-center gap-3">
                <img src={APP.logo} alt={APP.name} className="h-14 w-auto dark:h-16 dark:rounded-xl dark:bg-white dark:p-1.5 print:h-14 print:bg-transparent print:p-0" />
            </div>
            <div className="text-right">
                <p className="text-lg font-bold tracking-tight text-fg uppercase">{title}</p>
                {number && <p className="font-mono text-sm text-fg">{number}</p>}
                {date && <p className="text-sm text-fg-muted">{fmt.dateTime(date)}</p>}
            </div>
        </div>
    );
}

/* Customer form (create / edit) ─────────────────────────────────────────────────────── */

/**
 * Create or edit a customer. Customers are records only — no email, password or login.
 * On possible duplicates the server answers 409 with the matches; the employee can pick one of
 * them instead (onPickExisting) or confirm creating a new customer.
 */
export function CustomerFormDialog({ open, onClose, onSaved, customer, initial = {}, onPickExisting }) {
    const t = useT();
    const toast = useToast();
    const { can } = useAuth();
    const editing = Boolean(customer);
    const [v, setV] = useState(() => ({ name: customer?.name ?? initial.name ?? "", phone: customer?.phone ?? initial.phone ?? "", address: customer?.address ?? "", notes: customer?.notes ?? "" }));
    // Optional sign-in: only with an email. Without one, the customer is a record and can't sign in.
    const [login, setLogin] = useState(() => ({ enabled: Boolean(customer?.login?.enabled), email: customer?.login?.email ?? "" }));
    const canLogin = editing ? can("customers:edit") : can("customers:create");
    const [similar, setSimilar] = useState(null);
    const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
    const save = useAction(async (confirmDuplicate = false) => {
        try {
            let res = editing ? await api.patch(`/customers/${customer.id}`, { ...v, confirmDuplicate }) : await api.post("/customers", { ...v, confirmDuplicate, canSignIn: login.enabled, email: login.enabled ? login.email : undefined });
            // Editing: apply a sign-in change separately (on/off, or a new email).
            if (editing && canLogin && (login.enabled !== Boolean(customer.login?.enabled) || (login.enabled && login.email !== (customer.login?.email ?? "")))) {
                res = await api.post(`/customers/${customer.id}/login`, { enabled: login.enabled, email: login.enabled ? login.email : undefined });
            }
            invalidate("/customers");
            toast.success(editing ? t("customerForm.editTitle") : t("customerForm.createTitle"), res.customer.name);
            setSimilar(null);
            onSaved?.(res.customer);
            onClose();
        } catch (err) {
            if (err.code === "SIMILAR_CUSTOMERS") setSimilar(err.details.similar ?? []);
            else throw err;
        }
    });
    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={UserPlus}
            title={editing ? t("customerForm.editTitle") : t("customerForm.createTitle")}
            description={editing ? t("customerForm.onlyContact") : t("customers.noAccount")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button type="submit" form="customer-form" loading={save.loading}>
                        {editing ? t("common.save") : t("customerForm.create")}
                    </Button>
                </>
            }
        >
            <form
                id="customer-form"
                noValidate
                className="grid gap-3 pb-2 sm:grid-cols-2"
                onSubmit={(e) => {
                    e.preventDefault();
                    save.run(false);
                }}
            >
                {save.error && !Object.keys(save.fieldErrors).length && <Alert tone="danger" className="sm:col-span-2">{save.error.message}</Alert>}
                {similar && (
                    <Alert tone="warning" className="sm:col-span-2" title={t("customerForm.similarTitle")}>
                        <p>{t("customerForm.similarText")}</p>
                        <ul className="mt-2 space-y-1.5">
                            {similar.map((s) => (
                                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2">
                                    <span className="text-sm text-fg">
                                        {s.name} {s.phone && <span className="text-fg-muted">· {s.phone}</span>} {s.samePhone && <Badge tone="danger">{t("customerForm.samePhone")}</Badge>}
                                    </span>
                                    {onPickExisting && !editing && (
                                        <Button
                                            size="xs"
                                            variant="secondary"
                                            onClick={async () => {
                                                const res = await api.get(`/customers/${s.id}`);
                                                onPickExisting(res.customer);
                                                onClose();
                                            }}
                                        >
                                            {t("customerForm.use")}
                                        </Button>
                                    )}
                                </li>
                            ))}
                        </ul>
                        <Button size="sm" variant="ghost" className="mt-2" leftIcon={Copy} onClick={() => save.run(true)}>
                            {t("customerForm.createAnyway")}
                        </Button>
                    </Alert>
                )}
                <Field label={t("customerForm.name")} error={save.fieldErrors.name} className="sm:col-span-2">
                    <Input value={v.name} onChange={set("name")} placeholder={t("customerForm.namePlaceholder")} maxLength={120} autoFocus autoComplete="off" />
                </Field>
                <Field label={t("common.phone")} optional error={save.fieldErrors.phone}>
                    <Input type="tel" value={v.phone} onChange={set("phone")} placeholder={t("customerForm.phonePlaceholder")} maxLength={30} autoComplete="off" />
                </Field>
                <Field label={t("common.address")} optional error={save.fieldErrors.address}>
                    <Input value={v.address} onChange={set("address")} maxLength={300} />
                </Field>
                <Field label={t("common.notes")} optional className="sm:col-span-2">
                    <Textarea value={v.notes} onChange={set("notes")} maxLength={1000} className="min-h-16" />
                </Field>
                {canLogin && (
                    <div className="space-y-3 rounded-xl border border-line p-3 sm:col-span-2">
                        <SettingRow title={t("login.title")} description={login.enabled ? t("login.onHint") : t("login.offHint")}>
                            <Switch checked={login.enabled} onChange={(on) => setLogin((l) => ({ ...l, enabled: on }))} label={t("login.title")} />
                        </SettingRow>
                        {login.enabled && (
                            <>
                                <Field label={t("login.email")} error={save.fieldErrors.email}>
                                    <Input type="email" value={login.email} onChange={(e) => setLogin((l) => ({ ...l, email: e.target.value }))} autoComplete="off" placeholder="name@example.com" />
                                </Field>
                                {!customer?.login?.enabled && <p className="text-xs text-fg-muted">{t("login.starting", { password: "Cu12345678" })}</p>}
                            </>
                        )}
                    </div>
                )}
            </form>
        </Dialog>
    );
}

/* Customer picker (sales & payments) ─────────────────────────────────────────────────── */

/**
 * Search customers by name or phone; if none match, "Create New Customer" opens the form prefilled
 * with what was typed and selects the new customer automatically.
 */
export function CustomerPicker({ value, onChange, allowWalkIn = false, autoFocus = false }) {
    const t = useT();
    const money = useMoney();
    const { can } = useAuth();
    const [q, setQ] = useState("");
    const [open, setOpen] = useState(false);
    const [creating, setCreating] = useState(false);
    const debounced = useDebounce(q.trim(), 250);
    const { data, fetching } = useApiQuery(open && debounced.length >= 1 ? `/customers${qs({ search: debounced, limit: 8, sort: "recent" })}` : null, { staleMs: 5_000 });
    const box = useRef(null);
    useEffect(() => {
        const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
        document.addEventListener("mousedown", close);
        return () => document.removeEventListener("mousedown", close);
    }, []);
    const looksLikePhone = /^[+\d\s()-]{3,}$/.test(q.trim());

    if (value) {
        return (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-accent/40 bg-accent-soft/40 px-4 py-3">
                <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-fg">
                        {value.name}
                        {value.isSystem && <Badge tone="info">{t("common.systemRecord")}</Badge>}
                    </p>
                    {value.isSystem && <p className="text-xs text-fg-muted">{t("quick.walkingDefault")}</p>}
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
                        {value.phone && (
                            <span className="inline-flex items-center gap-1">
                                <Phone className="size-3" aria-hidden />
                                {value.phone}
                            </span>
                        )}
                        {value.debt > 0 && <Badge tone="danger">{t("picker.owes", { amount: money(value.debt) })}</Badge>}
                        {value.storeCredit > 0 && <Badge tone="accent">{t("picker.credit", { amount: money(value.storeCredit) })}</Badge>}
                    </p>
                </div>
                <Button size="sm" variant="ghost" leftIcon={X} onClick={() => onChange(null)}>
                    {t("picker.change")}
                </Button>
            </div>
        );
    }

    return (
        <div ref={box} className="relative">
            <Input
                leftIcon={Search}
                value={q}
                onChange={(e) => {
                    setQ(e.target.value);
                    setOpen(true);
                }}
                onFocus={() => setOpen(true)}
                placeholder={t("picker.placeholder")}
                aria-label={t("picker.label")}
                autoComplete="off"
                autoFocus={autoFocus}
            />
            {open && (debounced.length >= 1 || can("customers:create")) && (
                <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-xl border border-line bg-elevated shadow-pop">
                    {debounced.length >= 1 && (
                        <ul className="max-h-72 overflow-y-auto">
                            {fetching && !data && (
                                <li className="flex justify-center p-3">
                                    <Spinner />
                                </li>
                            )}
                            {data?.items.map((c) => (
                                <li key={c.id}>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onChange(c);
                                            setQ("");
                                            setOpen(false);
                                        }}
                                        className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-surface-2"
                                    >
                                        <span className="min-w-0">
                                            <span className="block truncate text-sm font-medium text-fg">{c.name}</span>
                                            <span className="block truncate text-xs text-fg-muted">{c.phone || "—"}</span>
                                        </span>
                                        {c.debt > 0 && <Badge tone="danger">{money(c.debt)}</Badge>}
                                    </button>
                                </li>
                            ))}
                            {data && !data.items.length && <li className="px-4 py-3 text-sm text-fg-muted">{t("common.noResults")}</li>}
                        </ul>
                    )}
                    {can("customers:create") && (
                        <button
                            type="button"
                            onClick={() => {
                                setCreating(true);
                                setOpen(false);
                            }}
                            className="flex w-full items-center gap-2 border-t border-line bg-surface-2/60 px-4 py-3 text-left text-sm font-semibold text-accent-ink hover:bg-surface-2"
                        >
                            <UserPlus className="size-4" aria-hidden />
                            {t("picker.createNew")}
                            {q.trim() && <span className="truncate font-normal text-fg-muted">“{q.trim()}”</span>}
                        </button>
                    )}
                </div>
            )}
            {allowWalkIn && <p className="mt-1.5 text-xs text-fg-subtle">{t("picker.walkIn")}</p>}
            {creating && (
                <CustomerFormDialog
                    open
                    onClose={() => setCreating(false)}
                    initial={looksLikePhone ? { phone: q.trim() } : { name: q.trim() }}
                    onSaved={(c) => {
                        onChange(c);
                        setQ("");
                    }}
                    onPickExisting={(c) => {
                        onChange(c);
                        setQ("");
                    }}
                />
            )}
        </div>
    );
}

/* Receive payment ────────────────────────────────────────────────────────────────────── */

/**
 * Payment form for one customer. Shows the open invoices; the employee can leave allocation automatic
 * (oldest first) or set amounts per invoice. The server does the real allocation and maths.
 */
export function ReceivePaymentForm({ customer, preselect = [], onDone, onCancel, withAgreement = false, currentAgreement = null }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const toast = useToast();
    const settings = useSalesSettings();
    const { data: inv } = useApiQuery(`/customers/${customer.id}/invoices${qs({ status: "open", limit: 200 })}`, { staleMs: 2_000 });
    const open = useMemo(() => inv?.items ?? [], [inv]);
    const [amount, setAmount] = useState(() => (preselect.length ? String(r2(preselect.reduce((s, x) => s + x.balanceDue, 0))) : customer.debt > 0 ? String(customer.debt) : ""));
    const [method, setMethod] = useState("cash");
    const [paidAt, setPaidAt] = useState(isoDay(0));
    const [reference, setReference] = useState("");
    const [notes, setNotes] = useState("");
    const [manual, setManual] = useState(() => Object.fromEntries(preselect.map((s) => [s.id, String(s.balanceDue)])));
    const [key, setKey] = useState(newIdempotencyKey);
    // Option A: agree the next payment (date, optional amount, notes). Option B: no fixed date.
    const [plan, setPlan] = useState("none");
    const [next, setNext] = useState({ dueDate: "", expectedAmount: "", notes: "" });
    const manualTotal = Object.values(manual).reduce((s, v) => s + (Number(v) || 0), 0);
    const amt = Number(amount) || 0;
    const debtAfter = Math.max(r2(customer.debt - amt), 0);
    const creditAdded = Math.max(r2(amt - customer.debt), 0);

    const submit = useAction(async () => {
        const allocations = Object.entries(manual)
            .filter(([, v]) => Number(v) > 0)
            .map(([saleId, v]) => ({ saleId, amount: v }));
        const agreement = withAgreement && plan === "date" ? { dueDate: next.dueDate || null, expectedAmount: next.expectedAmount === "" ? null : next.expectedAmount, notes: next.notes } : undefined;
        const res = await api.post("/payments", { customerId: customer.id, amount, method, paidAt, reference, notes, allocations, agreement, idempotencyKey: key });
        invalidate("/customers");
        invalidate("/sales");
        invalidate("/payments");
        invalidate("/finance");
        toast.success(t("payment.recorded"), `${res.payment.receiptNumber} · ${money(res.payment.amount)}`);
        setKey(newIdempotencyKey());
        onDone?.(res.payment);
    });

    return (
        <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
                e.preventDefault();
                submit.run();
            }}
        >
            {submit.error && !Object.keys(submit.fieldErrors).length && <Alert tone="danger">{submit.error.message}</Alert>}
            {customer.debt <= 0 && <Alert tone="info">{t("payment.noDebt")}</Alert>}
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("payment.amount")} error={submit.fieldErrors.amount}>
                    <Input type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus className="text-lg font-semibold" />
                </Field>
                <Field label={t("payment.method")}>
                    <Select value={method} onChange={(e) => setMethod(e.target.value)} options={settings.paymentMethods.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
                </Field>
                <Field label={t("payment.date")} error={submit.fieldErrors.paidAt}>
                    <Input type="date" max={isoDay(0)} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
                </Field>
                <Field label={t("payment.reference")} optional>
                    <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />
                </Field>
            </div>
            {open.length > 0 && (
                <div className="rounded-xl border border-line">
                    <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                        <p className="text-sm font-medium text-fg">{t("payment.allocate")}</p>
                        {manualTotal > 0 && (
                            <button type="button" className="text-xs text-accent-ink hover:underline" onClick={() => setManual({})}>
                                {t("payment.auto")}
                            </button>
                        )}
                    </div>
                    <ul className="max-h-64 divide-y divide-line overflow-y-auto">
                        {open.map((s) => (
                            <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                                <span className="min-w-0 flex-1">
                                    <span className="font-mono text-fg">{s.invoiceNumber}</span> <span className="text-fg-muted">· {fmt.date(s.createdAt)}</span>
                                    <span className="block text-xs text-fg-muted">
                                        {t("common.due")}: <strong className="text-fg">{money(s.balanceDue)}</strong> {s.overdue && <Badge tone="danger">{t("status.overdue")}</Badge>}
                                    </span>
                                </span>
                                <Input
                                    type="number"
                                    inputMode="decimal"
                                    min={0}
                                    max={s.balanceDue}
                                    step="0.01"
                                    placeholder={t("payment.auto")}
                                    value={manual[s.id] ?? ""}
                                    onChange={(e) => setManual((m) => ({ ...m, [s.id]: e.target.value }))}
                                    className="h-9 w-32!"
                                    aria-label={`${t("common.amount")} ${s.invoiceNumber}`}
                                />
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            <Field label={t("common.notes")} optional>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} className="min-h-14" />
            </Field>
            {withAgreement && debtAfter > 0 && (
                <div className="space-y-3 rounded-xl border border-line p-4">
                    <p className="text-sm font-medium text-fg">{t("debt.nextPayment")}</p>
                    <Segmented
                        label={t("debt.nextPayment")}
                        value={plan}
                        onChange={setPlan}
                        options={[
                            { value: "date", label: t("debt.optionA") },
                            { value: "none", label: t("debt.optionB") },
                        ]}
                    />
                    {plan === "date" ? <AgreementFields value={next} onChange={setNext} /> : <p className="text-xs text-fg-muted">{t("debt.optionBHint")}</p>}
                    {currentAgreement && <p className="text-xs text-fg-subtle">{t("debt.closesCurrent")}</p>}
                </div>
            )}
            <div className="grid gap-2 rounded-xl bg-surface-2/70 p-4 text-sm sm:grid-cols-2">
                <p className="flex justify-between gap-2">
                    <span className="text-fg-muted">{t("payment.afterDebt")}</span>
                    <strong className={cn("tabular", debtAfter > 0 ? "text-danger" : "text-success")}>{money(debtAfter)}</strong>
                </p>
                {creditAdded > 0 && (
                    <p className="flex justify-between gap-2">
                        <span className="text-fg-muted">{t("payment.creditAdded")}</span>
                        <strong className="text-accent-ink tabular">{money(creditAdded)}</strong>
                    </p>
                )}
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                {onCancel && (
                    <Button variant="secondary" onClick={onCancel}>
                        {t("common.cancel")}
                    </Button>
                )}
                <Button type="submit" size="lg" loading={submit.loading} disabled={!(amt > 0) || (withAgreement && plan === "date" && debtAfter > 0 && !next.dueDate)}>
                    {t("payment.submit")} {amt > 0 && `· ${money(amt)}`}
                </Button>
            </div>
        </form>
    );
}

/* Customer on the sale screen: type name + phone ──────────────────────────────────────── */

const digitsOf = (p) => String(p ?? "").replace(/\D/g, "");

/**
 * Looks up what is typed. `exact` = an existing customer with exactly this phone number (it is used
 * automatically); `suggestions` = customers matching the phone or name, to pick from.
 */
export function useCustomerLookup(draft, enabled = true) {
    const phone = digitsOf(draft.phone);
    const name = draft.name.trim();
    const q = useDebounce(phone.length >= 3 ? phone : name.length >= 2 ? name : "", 250);
    const { data, fetching } = useApiQuery(enabled && q ? `/customers${qs({ search: q, limit: 6, sort: "recent" })}` : null, { staleMs: 5_000 });
    const suggestions = data?.items ?? [];
    // 0617…, 617… and +252 617… are the same number.
    const core = (d) => d.replace(/^252/, "").replace(/^0/, "");
    const exact = phone.length >= 6 ? suggestions.find((c) => core(digitsOf(c.phone)) === core(phone)) ?? null : null;
    return { suggestions, exact, fetching: fetching && !data };
}

/**
 * Name + phone fields. Picking a suggestion (or typing an existing phone number) fills in the
 * customer; a name that matches nobody becomes a new customer, saved together with the sale.
 */
export function CustomerQuickFields({ value, onClear, draft, onDraft, onPick, lookup }) {
    const t = useT();
    const money = useMoney();
    const { can } = useAuth();
    const [focused, setFocused] = useState(false);
    const box = useRef(null);
    useEffect(() => {
        const close = (e) => box.current && !box.current.contains(e.target) && setFocused(false);
        document.addEventListener("mousedown", close);
        return () => document.removeEventListener("mousedown", close);
    }, []);

    if (value) {
        return (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-accent/40 bg-accent-soft/40 px-4 py-3">
                <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-fg">
                        {value.name}
                        {value.isSystem && <Badge tone="info">{t("common.systemRecord")}</Badge>}
                    </p>
                    {value.isSystem && <p className="text-xs text-fg-muted">{t("quick.walkingDefault")}</p>}
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
                        {value.phone && (
                            <span className="inline-flex items-center gap-1">
                                <Phone className="size-3" aria-hidden />
                                {value.phone}
                            </span>
                        )}
                        {value.debt > 0 && <Badge tone="danger">{t("picker.owes", { amount: money(value.debt) })}</Badge>}
                        {value.storeCredit > 0 && <Badge tone="accent">{t("picker.credit", { amount: money(value.storeCredit) })}</Badge>}
                    </p>
                </div>
                <Button size="sm" variant="ghost" leftIcon={X} onClick={onClear}>
                    {t("picker.change")}
                </Button>
            </div>
        );
    }

    const typed = draft.name.trim() || draft.phone.trim();
    const isNew = draft.name.trim().length >= 2 && !lookup.fetching;
    return (
        <div ref={box} className="relative">
            <div className="grid gap-3 sm:grid-cols-2">
                <Input value={draft.name} onChange={(e) => onDraft({ ...draft, name: e.target.value })} onFocus={() => setFocused(true)} placeholder={t("quick.name")} aria-label={t("quick.name")} autoComplete="off" maxLength={120} leftIcon={UserPlus} />
                <Input type="tel" value={draft.phone} onChange={(e) => onDraft({ ...draft, phone: e.target.value })} onFocus={() => setFocused(true)} placeholder={t("quick.phone")} aria-label={t("quick.phone")} autoComplete="off" maxLength={30} leftIcon={Phone} />
            </div>
            {focused && typed && lookup.suggestions.length > 0 && (
                <ul className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-line bg-elevated shadow-pop">
                    <li className="px-4 pt-2.5 pb-1 text-xs font-medium text-fg-subtle">{t("quick.existing")}</li>
                    {lookup.suggestions.map((c) => (
                        <li key={c.id}>
                            <button
                                type="button"
                                onClick={() => {
                                    onPick(c);
                                    setFocused(false);
                                }}
                                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-surface-2"
                            >
                                <span className="min-w-0">
                                    <span className="block truncate text-sm font-medium text-fg">{c.name}</span>
                                    <span className="block truncate text-xs text-fg-muted">{c.phone || "—"}</span>
                                </span>
                                {c.debt > 0 && <Badge tone="danger">{money(c.debt)}</Badge>}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            <p className="mt-1.5 text-xs text-fg-subtle">
                {!typed ? (
                    t("picker.walkIn")
                ) : isNew ? (
                    can("customers:create") ? (
                        <span className="font-medium text-accent-ink">{t("quick.willCreate", { name: draft.name.trim() })}</span>
                    ) : (
                        <span className="text-danger">{t("quick.noCreate")}</span>
                    )
                ) : (
                    t("quick.typeName")
                )}
            </p>
        </div>
    );
}

/* Invoice as a box ───────────────────────────────────────────────────────────────────── */

const CARD_TONE = { overdue: "danger", unpaid: "danger", partial: "warning", paid: "success", pending: "warning", cancelled: "neutral", returned: "neutral" };

/**
 * One invoice as a card: number, date, status, customer, total / paid / still due, a paid bar and
 * the due date. The box lifts and a light beam crosses it on hover. Optional tick box (selecting
 * invoices to pay) and an action under the money box.
 */
/* ─── Product collection (has the customer taken the goods?) — separate from payment ───────── */

const COLLECTION_TONE = { collected: "success", partial: "warning", waiting: "info" };

/** "All collected" · "Collected 2 of 5" · "Waiting for collection". Nothing for pending / empty invoices. */
export function CollectionBadge({ collection: c, className }) {
    const t = useT();
    if (!c || !COLLECTION_TONE[c.status]) return null;
    const Icon = c.status === "collected" ? PackageCheck : PackageOpen;
    return (
        <Badge tone={COLLECTION_TONE[c.status]} className={cn("gap-1", className)} title={t("collection.hint")}>
            <Icon className="size-3.5" aria-hidden />
            {c.status === "partial" ? t("collection.partial", { taken: c.taken, total: c.total }) : t(`collection.${c.status}`)}
        </Badge>
    );
}

/** On the invoice: how much was collected, with "the customer took everything" in one step. */
export function CollectionPanel({ sale: s, onChanged }) {
    const t = useT();
    const toast = useToast();
    const fmt = useFormat();
    const { can } = useAuth();
    const [busy, setBusy] = useState(false);
    const c = s.collection;
    if (!c || !COLLECTION_TONE[c.status]) return null;
    const pct = c.total ? Math.round((c.taken / c.total) * 100) : 0;
    const editable = can("sales:deliver");
    const setAll = async (taken) => {
        setBusy(true);
        try {
            const res = await api.put(`/sales/${s.id}/taken`, { taken });
            toast.success(taken ? t("collection.doneToast") : t("collection.undoneToast"), s.invoiceNumber);
            onChanged?.(res.sale);
        } catch (err) {
            toast.fromError(err, err.message);
        } finally {
            setBusy(false);
        }
    };
    const tone = COLLECTION_TONE[c.status];
    return (
        <div className={cn(`tone-${tone === "info" ? "info" : tone}`, "flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-surface-2/60 p-4")}>
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white print:hidden">
                {c.status === "collected" ? <PackageCheck className="size-5" aria-hidden /> : <PackageOpen className="size-5" aria-hidden />}
            </span>
            <div className="min-w-0 flex-1 basis-56">
                <p className="text-xs font-semibold tracking-wide text-fg-muted uppercase">{t("collection.title")}</p>
                <p className="font-semibold text-fg">
                    {c.status === "collected" ? t("collection.allTaken") : c.status === "partial" ? t("collection.someTaken", { taken: c.taken, total: c.total }) : t("collection.noneTaken")}
                </p>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3 print:hidden">
                    <div className="h-full rounded-full bg-[linear-gradient(90deg,var(--tone),var(--tone-2))] transition-[width] duration-500" style={{ width: `${pct}%` }} />
                </div>
                <p className="mt-1 text-xs text-fg-subtle">
                    {c.status === "collected" && c.lastTakenAt ? t("collection.lastTaken", { date: fmt.dateTime(c.lastTakenAt) }) : t("collection.hint")}
                </p>
            </div>
            {editable && (
                <div className="print:hidden">
                    {c.status === "collected" ? (
                        <Button size="sm" variant="ghost" loading={busy} onClick={() => setAll(false)}>
                            {t("collection.undoAll")}
                        </Button>
                    ) : (
                        <Button size="sm" leftIcon={PackageCheck} loading={busy} onClick={() => setAll(true)}>
                            {t("collection.markAll")}
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
}

export function InvoiceCard({ sale: s, onOpen, showCustomer = true, selectable = false, selected = false, onSelect, action }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const [now] = useState(() => Date.now());
    const owes = s.balanceDue > 0;
    const total = s.netTotal ?? s.total;
    const status = s.overdue ? "overdue" : s.stage === "pending" ? "pending" : s.status;
    const tone = CARD_TONE[status] ?? "accent";
    const share = total > 0 ? Math.min(100, Math.round((s.amountPaid / total) * 100)) : 100;
    return (
        <div className={`tone-${tone} tech-lift group relative h-full`}>
            <Card
                className={cn(
                    "pointer-events-none relative flex h-full flex-col overflow-hidden p-4 transition-[border-color,box-shadow] duration-300",
                    "group-hover:border-[color:oklch(from_var(--tone)_l_c_h/0.5)] group-hover:shadow-[0_14px_30px_-14px_oklch(from_var(--tone-2)_l_c_h/0.45)]",
                    selected && "border-accent ring-2 ring-accent/30"
                )}
            >
                <span className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
                <span className="tech-sheen" aria-hidden />
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                    <div className={cn("flex min-w-[11rem] flex-1 items-center gap-2.5", selectable && "ps-7")}>
                        <span className="tone-tile grid size-10 shrink-0 place-items-center rounded-xl transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110">
                            <FileText className="size-[18px]" aria-hidden />
                        </span>
                        <div className="min-w-0">
                            <span className="block font-mono text-sm font-bold tracking-tight text-fg">{s.invoiceNumber}</span>
                            <p className="flex items-center gap-1 text-xs text-fg-muted">
                                <Calendar className="size-3 shrink-0" aria-hidden />
                                <span className="whitespace-nowrap">{fmt.dateTime(s.createdAt)}</span>
                            </p>
                        </div>
                    </div>
                    <span className="flex shrink-0 flex-wrap justify-end gap-1">
                        {s.stage === "pending" && s.completed && <StatusBadge status="pending" />}
                        <StatusBadge status={s.overdue ? "overdue" : s.status} />
                        <CollectionBadge collection={s.collection} />
                    </span>
                </div>

                {showCustomer && (
                    <div className="mb-3 flex items-center justify-between gap-2 rounded-lg bg-surface-2/60 px-2.5 py-1.5 text-xs">
                        <span className="flex min-w-0 items-center gap-1.5">
                            <User className="size-3.5 shrink-0 text-[var(--tone-2)]" aria-hidden />
                            <span className="truncate font-semibold text-fg">{s.customerName}</span>
                        </span>
                        {s.soldBy?.name && <span className="shrink-0 truncate text-fg-muted">{s.soldBy.name}</span>}
                    </div>
                )}

                <div className="mt-auto rounded-xl border border-line/60 bg-surface/70 p-3">
                    <div className="grid grid-cols-3 gap-2">
                        <div>
                            <span className="block text-[11px] leading-tight font-semibold text-fg-muted">{t("common.total")}</span>
                            <span className="text-sm font-bold text-fg tabular">{money(total)}</span>
                        </div>
                        <div>
                            <span className="block text-[11px] leading-tight font-semibold text-success">{t("common.paid")}</span>
                            <span className="text-sm font-bold text-success tabular">{money(s.amountPaid)}</span>
                        </div>
                        <div className="text-end">
                            <span className={cn("block text-[11px] leading-tight font-semibold", owes ? "text-danger" : "text-fg-muted")}>{t("common.due")}</span>
                            <span className={cn("text-sm font-bold tabular", owes ? "text-danger" : "text-fg-muted")}>{money(s.balanceDue)}</span>
                        </div>
                    </div>
                    <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                        <div className="tech-bar h-full rounded-full bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" style={{ width: `${share}%` }} />
                    </div>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    {owes && s.dueDate ? (
                        <span className={cn("flex items-center gap-1", s.overdue ? "font-semibold text-danger" : "text-fg-muted")}>
                            {s.overdue && <span className="tech-blink size-1.5 rounded-full bg-danger" aria-hidden />}
                            <CalendarClock className="size-3.5" aria-hidden />
                            {fmt.date(s.dueDate)}
                            {s.overdue && <span>· {t("debt.daysLate", { count: Math.max(1, Math.floor((now - new Date(s.dueDate)) / 86_400_000)) })}</span>}
                        </span>
                    ) : s.pendingAmount > 0 ? (
                        <span className="font-medium text-warning">
                            {t("stage.waiting")}: {money(s.pendingAmount)}
                        </span>
                    ) : (
                        <span />
                    )}
                    <span className="font-semibold text-fg-muted tabular">{share}%</span>
                </div>
                {action && <div className="pointer-events-auto relative z-10 mt-3 border-t border-line/60 pt-2.5">{action}</div>}
            </Card>
            {/* The whole box opens the invoice; the tick box and the action sit above it. */}
            <button type="button" onClick={onOpen} aria-label={s.invoiceNumber} className="absolute inset-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" />
            {selectable && (
                <input
                    type="checkbox"
                    className="absolute start-4 top-[30px] z-10 size-4 accent-[var(--accent)]"
                    checked={selected}
                    onChange={(e) => onSelect?.(e.target.checked)}
                    aria-label={s.invoiceNumber}
                />
            )}
        </div>
    );
}

/** A grid of invoice boxes that rise in one after another. */
export function InvoiceGrid({ children, className }) {
    return <div className={cn("fit-cards stagger gap-3.5 p-4", className)}>{children}</div>;
}
