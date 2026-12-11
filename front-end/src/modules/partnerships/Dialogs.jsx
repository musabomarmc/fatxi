/**
 * Partnership dialogs: add/edit a partner, add or take out a partner's money, partner sign-in,
 * approve that a partner took their profit, and "why?" dialogs for deactivating and voiding.
 */
import { useState } from "react";
import { AlertTriangle, ArrowDownCircle, ArrowUpCircle, HandCoins, KeyRound, UserRound } from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Button, Checkbox, Dialog, Field, Input, Segmented, Select, Textarea } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";
import { DEFAULT_METHOD, METHODS, isoDay, newIdempotencyKey, refreshPartnerships, useMethodLabel, useMoney, useMonthLabel } from "./shared.jsx";

/** Shares as they would be with these amounts (the same rule as the server: money ÷ all money). */
export function sharesFor(partners, changes = {}) {
    const rows = partners.filter((p) => p.isActive).map((p) => ({ ...p, investment: changes[p.id] ?? p.investment }));
    if (changes.new !== undefined) rows.push({ id: "new", investment: changes.new });
    const total = rows.reduce((s, p) => s + Math.max(0, p.investment), 0);
    return Object.fromEntries(rows.map((p) => [p.id, total > 0 ? Math.round((Math.max(0, p.investment) / total) * 10_000) / 100 : p.isOwner ? 100 : 0]));
}

/* ─── Partner ────────────────────────────────────────────────────────────────────────────────── */

export function PartnerDialog({ partner, partners = [], onClose, onSaved }) {
    const toast = useToast();
    const money = useMoney();
    const editing = Boolean(partner);
    const [v, setV] = useState({
        name: partner?.name ?? "",
        phone: partner?.phone ?? "",
        email: partner?.email ?? "",
        address: partner?.address ?? "",
        investment: "",
        notes: partner?.notes ?? "",
        canSignIn: false,
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
    const amount = Number(v.investment) || 0;
    const preview = editing ? null : sharesFor(partners, { new: amount });
    const ready = v.name.trim().length >= 2 && v.phone.trim().length >= 3 && (!v.canSignIn || v.email.trim());
    const save = async () => {
        setBusy(true);
        setError(null);
        const { canSignIn, investment, ...details } = v;
        try {
            const res = editing
                ? await api.patch(`/partnerships/partners/${partner.id}`, details)
                : await api.post("/partnerships/partners", { ...details, investment: investment || 0, ...(canSignIn ? { login: { enabled: true, email: v.email } } : {}) });
            toast.success(editing ? tx("Details saved") : tx("Partner added"), res.partner.name);
            refreshPartnerships();
            onSaved?.(res.partner);
        } catch (err) {
            setError(err);
        } finally {
            setBusy(false);
        }
    };
    const fieldError = (k) => error?.fields?.[k];
    return (
        <Dialog
            open
            onClose={onClose}
            icon={UserRound}
            size="lg"
            title={editing ? tx("Edit partner") : tx("New partner")}
            description={editing ? tx("To change the partner's money, use Add money / Take out money.") : tx("Enter the money the partner puts in. Everyone's share is worked out from the money.")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button loading={busy} disabled={!ready} onClick={save}>
                        {editing ? tx("Save") : tx("Add partner")}
                    </Button>
                </>
            }
        >
            <div className="grid gap-4 sm:grid-cols-2">
                {error && !Object.keys(error.fields ?? {}).length && (
                    <Alert tone="danger" className="sm:col-span-2">
                        {error.message}
                    </Alert>
                )}
                <Field label={tx("Full name")} error={fieldError("name")} className="sm:col-span-2">
                    <Input value={v.name} onChange={set("name")} maxLength={120} autoFocus />
                </Field>
                <Field label={tx("Phone number")} error={fieldError("phone")}>
                    <Input value={v.phone} onChange={set("phone")} inputMode="tel" maxLength={30} />
                </Field>
                {!editing && (
                    <Field label={tx("Money put in")} error={fieldError("investment")} hint={amount > 0 ? tx("Share: {{n}}%", { n: preview.new }) : tx("The share is worked out from this")}>
                        <Input value={v.investment} onChange={set("investment")} inputMode="decimal" placeholder="0.00" />
                    </Field>
                )}
                <Field label={tx("Email")} error={fieldError("email")} optional={!v.canSignIn}>
                    <Input type="email" value={v.email} onChange={set("email")} maxLength={120} />
                </Field>
                <Field label={tx("Address")} optional>
                    <Input value={v.address} onChange={set("address")} maxLength={300} />
                </Field>
                <Field label={tx("Notes")} optional className="sm:col-span-2">
                    <Textarea value={v.notes} onChange={set("notes")} maxLength={1000} rows={2} />
                </Field>
                {!editing && (
                    <Checkbox className="sm:col-span-2" checked={v.canSignIn} onChange={(checked) => setV((s) => ({ ...s, canSignIn: checked }))} label={tx("The partner can sign in")} description={tx("They sign in with their email and see only their own page. The starting password is the same as for customers; they choose their own at first sign-in.")} />
                )}
                {!editing && amount > 0 && (
                    <div className="rounded-xl border border-line bg-surface-2/50 p-3 text-sm sm:col-span-2">
                        <p className="mb-1 text-xs font-semibold text-fg-subtle uppercase">{tx("Shares after adding")}</p>
                        {partners
                            .filter((p) => p.isActive)
                            .map((p) => (
                                <p key={p.id} className="flex justify-between">
                                    <span>{p.name}</span>
                                    <span className="tabular">
                                        {money(p.investment)} · {preview[p.id]}%
                                    </span>
                                </p>
                            ))}
                        <p className="flex justify-between font-semibold">
                            <span>{v.name || tx("New partner")}</span>
                            <span className="tabular">
                                {money(amount)} · {preview.new}%
                            </span>
                        </p>
                    </div>
                )}
            </div>
        </Dialog>
    );
}

/* ─── Add or take out money ──────────────────────────────────────────────────────────────────── */

export function CapitalDialog({ partner, partners = [], initial = "increase", onClose, onDone }) {
    const toast = useToast();
    const money = useMoney();
    const [v, setV] = useState({ direction: initial, amount: "", reason: "", date: isoDay(0) });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const amount = Number(v.amount) || 0;
    const after = v.direction === "decrease" ? partner.investment - amount : partner.investment + amount;
    const tooMuch = after < 0;
    const preview = amount > 0 && !tooMuch ? sharesFor(partners, { [partner.id]: after }) : null;
    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = await api.post(`/partnerships/partners/${partner.id}/capital`, v);
            toast.success(v.direction === "decrease" ? tx("Money taken out") : tx("Money added"), `${res.partner.name} · ${money(res.partner.investment)} · ${res.partner.share}%`);
            refreshPartnerships();
            onDone?.(res.partner);
        } catch (err) {
            setError(err);
        } finally {
            setBusy(false);
        }
    };
    return (
        <Dialog
            open
            onClose={onClose}
            icon={v.direction === "decrease" ? ArrowDownCircle : ArrowUpCircle}
            tone={v.direction === "decrease" ? "warning" : "success"}
            title={tx("{{name}}'s money", { name: partner.name })}
            description={tx("Every partner's share is worked out again from the new amounts. Months already finalized don't change.")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button loading={busy} disabled={amount <= 0 || tooMuch || v.reason.trim().length < 3} onClick={submit}>
                        {v.direction === "decrease" ? tx("Take out money") : tx("Add money")}
                    </Button>
                </>
            }
        >
            <div className="space-y-4">
                {error && !error.fields?.amount && <Alert tone="danger">{error.message}</Alert>}
                <Segmented
                    label={tx("Change")}
                    value={v.direction}
                    onChange={(x) => setV((s) => ({ ...s, direction: x }))}
                    options={[
                        { value: "increase", label: tx("Add money") },
                        { value: "decrease", label: tx("Take out money") },
                    ]}
                />
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={tx("Amount")} error={error?.fields?.amount ?? (tooMuch ? tx("At most {{amount}}", { amount: money(partner.investment) }) : undefined)}>
                        <Input value={v.amount} onChange={(e) => setV((s) => ({ ...s, amount: e.target.value }))} inputMode="decimal" autoFocus />
                    </Field>
                    <Field label={tx("Date")}>
                        <Input type="date" value={v.date} max={isoDay(0)} onChange={(e) => setV((s) => ({ ...s, date: e.target.value }))} />
                    </Field>
                    <Field label={tx("Reason")} className="sm:col-span-2" hint={tx("Kept in the history with your name")}>
                        <Input value={v.reason} onChange={(e) => setV((s) => ({ ...s, reason: e.target.value }))} maxLength={300} />
                    </Field>
                </div>
                <div className="rounded-xl border border-line bg-surface-2/50 p-3 text-sm">
                    <p className="flex justify-between">
                        <span className="text-fg-muted">{tx("Money now")}</span>
                        <span className="tabular">
                            {money(partner.investment)} · {partner.share}%
                        </span>
                    </p>
                    <p className={cn("flex justify-between font-semibold", tooMuch && "text-danger")}>
                        <span>{tx("After")}</span>
                        <span className="tabular">
                            {money(Math.max(0, after))}
                            {preview ? ` · ${preview[partner.id]}%` : ""}
                        </span>
                    </p>
                    {preview &&
                        partners
                            .filter((p) => p.isActive && p.id !== partner.id)
                            .map((p) => (
                                <p key={p.id} className="flex justify-between text-xs text-fg-muted">
                                    <span>{p.name}</span>
                                    <span className="tabular">
                                        {p.share}% → {preview[p.id]}%
                                    </span>
                                </p>
                            ))}
                </div>
            </div>
        </Dialog>
    );
}

/* ─── Partner sign-in ────────────────────────────────────────────────────────────────────────── */

export function LoginDialog({ partner, onClose }) {
    const toast = useToast();
    const [email, setEmail] = useState(partner.email ?? "");
    const [busy, setBusy] = useState(null);
    const [error, setError] = useState(null);
    const run = async (what, fn) => {
        setBusy(what);
        setError(null);
        try {
            await fn();
            refreshPartnerships();
            onClose();
        } catch (err) {
            setError(err);
        } finally {
            setBusy(null);
        }
    };
    const on = partner.login.enabled;
    return (
        <Dialog
            open
            onClose={onClose}
            icon={KeyRound}
            title={tx("{{name}}'s sign-in", { name: partner.name })}
            description={tx("A partner who signs in sees only their own page: their money, share, profit by month, pending profit and what they took.")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Close")}
                    </Button>
                    {on && (
                        <Button variant="secondary" loading={busy === "reset"} onClick={() => run("reset", async () => { await api.post(`/partnerships/partners/${partner.id}/login/reset`); toast.success(tx("Password reset"), tx("They sign in with the starting password and choose a new one.")); })}>
                            {tx("Reset password")}
                        </Button>
                    )}
                    {on ? (
                        <Button variant="danger" loading={busy === "off"} onClick={() => run("off", async () => { await api.put(`/partnerships/partners/${partner.id}/login`, { enabled: false }); toast.success(tx("Sign-in turned off")); })}>
                            {tx("Turn off sign-in")}
                        </Button>
                    ) : (
                        <Button loading={busy === "on"} disabled={!email.trim()} onClick={() => run("on", async () => { await api.put(`/partnerships/partners/${partner.id}/login`, { enabled: true, email }); toast.success(tx("Sign-in turned on"), email); })}>
                            {tx("Let them sign in")}
                        </Button>
                    )}
                </>
            }
        >
            <div className="space-y-3">
                {error && !error.fields?.email && <Alert tone="danger">{error.message}</Alert>}
                <Field label={tx("Email")} error={error?.fields?.email} hint={on ? tx("They can sign in now.") : tx("They sign in with this email and the starting password, then choose their own.")}>
                    <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={on} maxLength={120} />
                </Field>
            </div>
        </Dialog>
    );
}

/* ─── Approve that a partner took their profit ───────────────────────────────────────────────── */

export function PayDialog({ distribution, allocation, onClose, onDone }) {
    const toast = useToast();
    const money = useMoney();
    const methodLabel = useMethodLabel();
    const monthLabel = useMonthLabel();
    const [key] = useState(() => newIdempotencyKey());
    const [v, setV] = useState({ amount: String(allocation.outstanding), method: DEFAULT_METHOD, paidAt: isoDay(0), reference: "", note: "" });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
    const amount = Number(v.amount) || 0;
    const tooMuch = amount > allocation.outstanding + 1e-9;
    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = await api.post(`/partnerships/distributions/${distribution.id}/payments`, { partnerId: allocation.partner.id, ...v, idempotencyKey: key });
            toast.success(tx("Approved as taken"), `${res.payment.number} · ${money(res.payment.amount)}`);
            refreshPartnerships();
            onDone?.(res.payment);
        } catch (err) {
            setError(err);
        } finally {
            setBusy(false);
        }
    };
    return (
        <Dialog
            open
            onClose={onClose}
            icon={HandCoins}
            tone="success"
            title={tx("Approve that {{name}} took the money", { name: allocation.partner.name })}
            description={tx("Profit for {{month}}. It stays pending until you approve it was taken. Taking profit does not change the partner's share or money.", { month: monthLabel(distribution.period) })}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button loading={busy} disabled={amount <= 0 || tooMuch} onClick={submit}>
                        {tx("Approve taken")}
                    </Button>
                </>
            }
        >
            <div className="space-y-4">
                <dl className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-surface-2/50 p-3 text-sm">
                    <div>
                        <dt className="text-xs text-fg-subtle">{tx("Profit share")}</dt>
                        <dd className="font-semibold tabular">{money(allocation.amount)}</dd>
                    </div>
                    <div>
                        <dt className="text-xs text-fg-subtle">{tx("Taken")}</dt>
                        <dd className="font-semibold text-success tabular">{money(allocation.paid)}</dd>
                    </div>
                    <div>
                        <dt className="text-xs text-fg-subtle">{tx("Pending")}</dt>
                        <dd className="font-semibold text-warning tabular">{money(allocation.outstanding)}</dd>
                    </div>
                </dl>
                {error && !error.fields?.amount && <Alert tone="danger">{error.message}</Alert>}
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={tx("Amount taken")} error={error?.fields?.amount ?? (tooMuch ? tx("At most {{amount}}", { amount: money(allocation.outstanding) }) : undefined)} hint={tx("All of it or part of it")}>
                        <Input value={v.amount} onChange={set("amount")} inputMode="decimal" autoFocus />
                    </Field>
                    <Field label={tx("Payment method")}>
                        <Select value={v.method} onChange={set("method")} options={METHODS.map((x) => ({ value: x, label: methodLabel(x) }))} />
                    </Field>
                    <Field label={tx("Date taken")}>
                        <Input type="date" value={v.paidAt} onChange={set("paidAt")} max={isoDay(0)} />
                    </Field>
                    <Field label={tx("Reference")} optional hint={tx("Transaction number")}>
                        <Input value={v.reference} onChange={set("reference")} maxLength={80} />
                    </Field>
                    <Field label={tx("Note")} optional className="sm:col-span-2">
                        <Input value={v.note} onChange={set("note")} maxLength={300} />
                    </Field>
                </div>
            </div>
        </Dialog>
    );
}

/* ─── A reason, then post ────────────────────────────────────────────────────────────────────── */

export function ReasonDialog({ title, description, confirmLabel, url, onClose, onDone }) {
    const toast = useToast();
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = await api.post(url, { reason });
            toast.success(tx("Done"));
            refreshPartnerships();
            onDone?.(res);
        } catch (err) {
            setError(err);
        } finally {
            setBusy(false);
        }
    };
    return (
        <Dialog
            open
            onClose={onClose}
            icon={AlertTriangle}
            tone="danger"
            title={title}
            description={description}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={submit}>
                        {confirmLabel}
                    </Button>
                </>
            }
        >
            <div className="space-y-3">
                {error && <Alert tone="danger">{error.message}</Alert>}
                <Field label={tx("Reason")} hint={tx("Kept in the history with your name")}>
                    <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3} autoFocus />
                </Field>
            </div>
        </Dialog>
    );
}
