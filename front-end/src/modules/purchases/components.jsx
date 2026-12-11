/**
 * Shared parts of the Purchases module: status badge, supplier form and picker, pay-supplier form,
 * and refreshAll() to reload purchase data after a change.
 */
import { DEFAULT_METHOD } from "@shared/paymentMethods.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Phone, Search, Truck, X } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery, useDebounce } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Badge, Button, Dialog, Field, Input, Select, Spinner, Textarea } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { PAYMENT_METHODS, STATUS_TONE, isoDay, newIdempotencyKey, r2, useMoney, useT } from "./shared.js";

export const INVALIDATE = ["/suppliers", "/purchases", "/supplier-payments", "/products", "/inventory"];
export const refreshAll = () => INVALIDATE.forEach(invalidate);

export function StatusBadge({ status }) {
    const t = useT();
    if (!status) return null;
    return <Badge tone={STATUS_TONE[status] ?? "neutral"}>{t(`status.${status}`)}</Badge>;
}

/* Supplier form (create / edit) ─────────────────────────────────────────────────────── */

export function SupplierFormDialog({ open, onClose, onSaved, supplier, initial = {}, onPickExisting }) {
    const t = useT();
    const toast = useToast();
    const editing = Boolean(supplier);
    const [v, setV] = useState(() => ({ name: supplier?.name ?? initial.name ?? "", phone: supplier?.phone ?? initial.phone ?? "", address: supplier?.address ?? "", notes: supplier?.notes ?? "" }));
    const [similar, setSimilar] = useState(null);
    const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
    const save = useAction(async (confirmDuplicate = false) => {
        try {
            const res = editing ? await api.patch(`/suppliers/${supplier.id}`, v) : await api.post("/suppliers", { ...v, confirmDuplicate });
            invalidate("/suppliers");
            toast.success(editing ? t("form.editTitle") : t("form.createTitle"), res.supplier.name);
            setSimilar(null);
            onSaved?.(res.supplier);
            onClose();
        } catch (err) {
            if (err.code === "SIMILAR_SUPPLIERS") setSimilar(err.details.similar ?? []);
            else throw err;
        }
    });
    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={Truck}
            title={editing ? t("form.editTitle") : t("form.createTitle")}
            description={editing ? t("form.onlyContact") : t("form.subtitle")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button type="submit" form="supplier-form" loading={save.loading}>
                        {editing ? t("common.save") : t("form.create")}
                    </Button>
                </>
            }
        >
            <form
                id="supplier-form"
                noValidate
                className="grid gap-3 pb-2 sm:grid-cols-2"
                onSubmit={(e) => {
                    e.preventDefault();
                    save.run(false);
                }}
            >
                {save.error && !Object.keys(save.fieldErrors).length && <Alert tone="danger" className="sm:col-span-2">{save.error.message}</Alert>}
                {similar && (
                    <Alert tone="warning" className="sm:col-span-2" title={t("form.similarTitle")}>
                        <p>{t("form.similarText")}</p>
                        <ul className="mt-2 space-y-1.5">
                            {similar.map((s) => (
                                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2">
                                    <span className="text-sm text-fg">
                                        {s.name} {s.phone && <span className="text-fg-muted">· {s.phone}</span>} {s.samePhone && <Badge tone="danger">{t("form.samePhone")}</Badge>}
                                    </span>
                                    {onPickExisting && (
                                        <Button
                                            size="xs"
                                            variant="secondary"
                                            onClick={async () => {
                                                const res = await api.get(`/suppliers/${s.id}`);
                                                onPickExisting(res.supplier);
                                                onClose();
                                            }}
                                        >
                                            {t("form.use")}
                                        </Button>
                                    )}
                                </li>
                            ))}
                        </ul>
                        <Button size="sm" variant="ghost" className="mt-2" leftIcon={Copy} onClick={() => save.run(true)}>
                            {t("form.createAnyway")}
                        </Button>
                    </Alert>
                )}
                <Field label={t("form.name")} error={save.fieldErrors.name} className="sm:col-span-2">
                    <Input value={v.name} onChange={set("name")} placeholder={t("form.namePlaceholder")} maxLength={120} autoFocus autoComplete="off" />
                </Field>
                <Field label={t("common.phone")} optional error={save.fieldErrors.phone}>
                    <Input type="tel" value={v.phone} onChange={set("phone")} maxLength={30} autoComplete="off" />
                </Field>
                <Field label={t("common.address")} optional>
                    <Input value={v.address} onChange={set("address")} maxLength={300} />
                </Field>
                <Field label={t("common.notes")} optional className="sm:col-span-2">
                    <Textarea value={v.notes} onChange={set("notes")} maxLength={1000} className="min-h-16" />
                </Field>
            </form>
        </Dialog>
    );
}

/* Supplier picker ────────────────────────────────────────────────────────────────────── */

export function SupplierPicker({ value, onChange, autoFocus = false }) {
    const t = useT();
    const money = useMoney();
    const { can } = useAuth();
    const [q, setQ] = useState("");
    const [open, setOpen] = useState(false);
    const [creating, setCreating] = useState(false);
    const debounced = useDebounce(q.trim(), 250);
    const { data, fetching } = useApiQuery(open ? `/suppliers${qs({ search: debounced, limit: 8, sort: "recent" })}` : null, { staleMs: 5_000 });
    const box = useRef(null);
    useEffect(() => {
        const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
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
                    {value.isSystem && <p className="text-xs text-fg-muted">{t("picker.unknownDefault")}</p>}
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
                        {value.phone && (
                            <span className="inline-flex items-center gap-1">
                                <Phone className="size-3" aria-hidden />
                                {value.phone}
                            </span>
                        )}
                        {value.owed > 0 && <Badge tone="danger">{t("picker.owed", { amount: money(value.owed) })}</Badge>}
                        {value.advance > 0 && <Badge tone="accent">{t("picker.advance", { amount: money(value.advance) })}</Badge>}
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
            {open && (
                <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-xl border border-line bg-elevated shadow-pop">
                    <ul className="max-h-72 overflow-y-auto">
                        {fetching && !data && (
                            <li className="flex justify-center p-3">
                                <Spinner />
                            </li>
                        )}
                        {data?.items.map((s) => (
                            <li key={s.id}>
                                <button
                                    type="button"
                                    onClick={() => {
                                        onChange(s);
                                        setQ("");
                                        setOpen(false);
                                    }}
                                    className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-surface-2"
                                >
                                    <span className="min-w-0">
                                        <span className="block truncate text-sm font-medium text-fg">{s.name}</span>
                                        <span className="block truncate text-xs text-fg-muted">{s.phone || "—"}</span>
                                    </span>
                                    {s.owed > 0 && <Badge tone="danger">{money(s.owed)}</Badge>}
                                </button>
                            </li>
                        ))}
                        {data && !data.items.length && <li className="px-4 py-3 text-sm text-fg-muted">{t("common.noResults")}</li>}
                    </ul>
                    {can("suppliers:create") && (
                        <button
                            type="button"
                            onClick={() => {
                                setCreating(true);
                                setOpen(false);
                            }}
                            className="flex w-full items-center gap-2 border-t border-line bg-surface-2/60 px-4 py-3 text-left text-sm font-semibold text-accent-ink hover:bg-surface-2"
                        >
                            <Truck className="size-4" aria-hidden />
                            {t("picker.createNew")}
                            {q.trim() && <span className="truncate font-normal text-fg-muted">“{q.trim()}”</span>}
                        </button>
                    )}
                </div>
            )}
            {creating && (
                <SupplierFormDialog
                    open
                    onClose={() => setCreating(false)}
                    initial={/^[+\d\s()-]{3,}$/.test(q.trim()) ? { phone: q.trim() } : { name: q.trim() }}
                    onSaved={(s) => {
                        onChange(s);
                        setQ("");
                    }}
                    onPickExisting={(s) => {
                        onChange(s);
                        setQ("");
                    }}
                />
            )}
        </div>
    );
}

/* Pay supplier ───────────────────────────────────────────────────────────────────────── */

export function PaySupplierForm({ supplier, preselect = [], onDone, onCancel }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const toast = useToast();
    const { data: inv } = useApiQuery(`/purchases${qs({ supplierId: supplier.id, status: "open", limit: 200 })}`, { staleMs: 2_000 });
    const open = useMemo(() => [...(inv?.items ?? [])].reverse(), [inv]);
    const [amount, setAmount] = useState(() => (preselect.length ? String(r2(preselect.reduce((s, x) => s + x.balanceDue, 0))) : supplier.owed > 0 ? String(supplier.owed) : ""));
    const [method, setMethod] = useState(DEFAULT_METHOD);
    const [paidAt, setPaidAt] = useState(isoDay(0));
    const [reference, setReference] = useState("");
    const [notes, setNotes] = useState("");
    const [manual, setManual] = useState(() => Object.fromEntries(preselect.map((s) => [s.id, String(s.balanceDue)])));
    const [key, setKey] = useState(newIdempotencyKey);
    const manualTotal = Object.values(manual).reduce((s, v) => s + (Number(v) || 0), 0);
    const amt = Number(amount) || 0;
    const owedAfter = Math.max(r2(supplier.owed - amt), 0);
    const advanceAdded = Math.max(r2(amt - supplier.owed), 0);

    const submit = useAction(async () => {
        const allocations = Object.entries(manual)
            .filter(([, v]) => Number(v) > 0)
            .map(([purchaseId, v]) => ({ purchaseId, amount: v }));
        const res = await api.post("/supplier-payments", { supplierId: supplier.id, amount, method, paidAt, reference, notes, allocations, idempotencyKey: key });
        refreshAll();
        toast.success(t("pay.recorded"), `${res.payment.paymentNumber} · ${money(res.payment.amount)}`);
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
            {supplier.owed <= 0 && <Alert tone="info">{t("pay.nothingOwed")}</Alert>}
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("pay.amount")} error={submit.fieldErrors.amount}>
                    <Input type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus className="text-lg font-semibold" />
                </Field>
                <Field label={t("pay.method")}>
                    <Select value={method} onChange={(e) => setMethod(e.target.value)} options={PAYMENT_METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
                </Field>
                <Field label={t("pay.date")} error={submit.fieldErrors.paidAt}>
                    <Input type="date" max={isoDay(0)} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
                </Field>
                <Field label={t("pay.reference")} optional>
                    <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />
                </Field>
            </div>
            {open.length > 0 && (
                <div className="rounded-xl border border-line">
                    <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                        <p className="text-sm font-medium text-fg">{t("pay.allocate")}</p>
                        {manualTotal > 0 && (
                            <button type="button" className="text-xs text-accent-ink hover:underline" onClick={() => setManual({})}>
                                {t("pay.auto")}
                            </button>
                        )}
                    </div>
                    <ul className="max-h-64 divide-y divide-line overflow-y-auto">
                        {open.map((p) => (
                            <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                                <span className="min-w-0 flex-1">
                                    <span className="font-mono text-fg">{p.purchaseNumber}</span> <span className="text-fg-muted">· {fmt.date(p.createdAt)}</span>
                                    <span className="block text-xs text-fg-muted">
                                        {t("common.due")}: <strong className="text-fg">{money(p.balanceDue)}</strong> {p.overdue && <Badge tone="danger">{t("status.overdue")}</Badge>}
                                    </span>
                                </span>
                                <Input
                                    type="number"
                                    inputMode="decimal"
                                    min={0}
                                    max={p.balanceDue}
                                    step="0.01"
                                    placeholder={t("pay.auto")}
                                    value={manual[p.id] ?? ""}
                                    onChange={(e) => setManual((m) => ({ ...m, [p.id]: e.target.value }))}
                                    className="h-9 w-32!"
                                    aria-label={`${t("common.amount")} ${p.purchaseNumber}`}
                                />
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            <Field label={t("common.notes")} optional>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} className="min-h-14" />
            </Field>
            <div className="grid gap-2 rounded-xl bg-surface-2/70 p-4 text-sm sm:grid-cols-2">
                <p className="flex justify-between gap-2">
                    <span className="text-fg-muted">{t("pay.owedAfter")}</span>
                    <strong className={cn("tabular", owedAfter > 0 ? "text-danger" : "text-success")}>{money(owedAfter)}</strong>
                </p>
                {advanceAdded > 0 && (
                    <p className="flex justify-between gap-2">
                        <span className="text-fg-muted">{t("pay.advanceAdded")}</span>
                        <strong className="text-accent-ink tabular">{money(advanceAdded)}</strong>
                    </p>
                )}
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                {onCancel && (
                    <Button variant="secondary" onClick={onCancel}>
                        {t("common.cancel")}
                    </Button>
                )}
                <Button type="submit" size="lg" loading={submit.loading} disabled={!(amt > 0)}>
                    {t("pay.submit")} {amt > 0 && `· ${money(amt)}`}
                </Button>
            </div>
        </form>
    );
}
