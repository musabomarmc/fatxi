/**
 * Safekeeping dialogs: add/edit an owner, register a transaction, and a transaction's details/approval.
 */
import { DEFAULT_METHOD } from "@shared/paymentMethods.js";
import { useState } from "react";
import { AlertTriangle, Check, CheckCircle2, ShieldCheck, UserRound, X } from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useApiQuery } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Badge, Button, Checkbox, Dialog, Field, Input, Segmented, Select, Skeleton, Textarea } from "../../components/ui/index.js";
import { useMoney } from "../products/shared.js";
import { newIdempotencyKey } from "../sales/shared.js";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";
import { AUTH_METHODS, METHODS, StatusPill, TYPE, TypeIcon, authLabel, useMethodLabel } from "./shared.jsx";

export const refreshSafekeeping = () => invalidate("/safekeeping");

/* ─── Owner ──────────────────────────────────────────────────────────────────────────────────── */

export function OwnerDialog({ owner, onClose, onSaved }) {
    const toast = useToast();
    const [v, setV] = useState({ name: owner?.name ?? "", phone: owner?.phone ?? "", idNumber: owner?.idNumber ?? "", address: owner?.address ?? "", notes: owner?.notes ?? "" });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
    const save = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = owner ? await api.patch(`/safekeeping/owners/${owner.id}`, v) : await api.post("/safekeeping/owners", v);
            toast.success(owner ? tx("Details saved") : tx("Safekeeping account opened"), res.owner.name);
            refreshSafekeeping();
            onSaved?.(res.owner);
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
            icon={UserRound}
            title={owner ? tx("Edit owner details") : tx("New safekeeping owner")}
            description={tx("Anyone can keep money here — they don't need to be a customer. Past entries keep the name and phone they had.")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button loading={busy} disabled={v.name.trim().length < 2} onClick={save}>
                        {owner ? tx("Save") : tx("Open account")}
                    </Button>
                </>
            }
        >
            <div className="grid gap-4 sm:grid-cols-2">
                {error && !error.fields?.name && !error.fields?.phone && <Alert tone="danger" className="sm:col-span-2">{error.message}</Alert>}
                <Field label={tx("Full name")} error={error?.fields?.name} className="sm:col-span-2">
                    <Input value={v.name} onChange={set("name")} maxLength={120} autoFocus />
                </Field>
                <Field label={tx("Phone number")} error={error?.fields?.phone} optional>
                    <Input value={v.phone} onChange={set("phone")} inputMode="tel" maxLength={30} />
                </Field>
                <Field label={tx("ID number")} optional hint={tx("ID card or passport")}>
                    <Input value={v.idNumber} onChange={set("idNumber")} maxLength={60} />
                </Field>
                <Field label={tx("Address")} optional className="sm:col-span-2">
                    <Input value={v.address} onChange={set("address")} maxLength={300} />
                </Field>
                <Field label={tx("Notes")} optional className="sm:col-span-2">
                    <Textarea value={v.notes} onChange={set("notes")} maxLength={1000} rows={2} />
                </Field>
            </div>
        </Dialog>
    );
}

/* ─── New transaction ────────────────────────────────────────────────────────────────────────── */

const INTRO = {
    DEPOSIT: () => tx("Money the owner (or someone for them) leaves with you. It is added to what you owe them."),
    WITHDRAWAL: () => tx("Give the owner their money back — part or all of it."),
    TRANSFER: () => tx("Pay someone else on the owner's instruction. Record how the owner told you, and confirm the person received it."),
    BUSINESS_USE: () => tx("The business borrows held money. The owner is still owed the full amount — this stays as money the business must repay."),
    BUSINESS_REPAY: () => tx("The business puts back money it used. It goes to the oldest open use unless you choose one."),
    ADJUSTMENT: () => tx("Correct the balance after a counting mistake. Needs a reason; it's recorded with your name."),
};

export function TransactionDialog({ owner, type, openUses = [], onClose, onDone }) {
    const toast = useToast();
    const money = useMoney();
    const methodLabel = useMethodLabel();
    const [key] = useState(() => newIdempotencyKey());
    const [v, setV] = useState({ amount: "", method: DEFAULT_METHOD, depositorName: "", recipientName: "", recipientPhone: "", recipientId: "", authMethod: type === "TRANSFER" ? "" : "in_person", authReference: "", authNote: "", reason: "", externalReference: "", expectedRepaymentDate: "", useId: "", handedOver: true, recipientReceived: false, recipientNote: "", direction: 1 });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const set = (k) => (e) => setV((s) => ({ ...s, [k]: e?.target ? (e.target.type === "checkbox" ? e.target.checked : e.target.value) : e }));
    const T = TYPE[type];
    const amount = Number(v.amount) || 0;
    const out = ["WITHDRAWAL", "TRANSFER", "BUSINESS_USE"].includes(type) || (type === "ADJUSTMENT" && v.direction === -1);
    const tooMuch = (out && amount > owner.held) || (type === "BUSINESS_REPAY" && amount > owner.used);
    const ready = amount > 0 && !tooMuch && (type !== "TRANSFER" || (v.recipientName.trim() && v.authMethod && (!v.handedOver || v.recipientReceived))) && (!["BUSINESS_USE", "ADJUSTMENT"].includes(type) || v.reason.trim().length >= 3);

    const submit = async () => {
        setBusy(true);
        setError(null);
        const body = {
            type,
            amount: v.amount,
            idempotencyKey: key,
            ...(type !== "ADJUSTMENT" ? { method: v.method } : { direction: v.direction }),
            reason: v.reason,
            externalReference: v.externalReference,
            ...(type === "DEPOSIT" ? { depositorName: v.depositorName } : {}),
            ...(type === "TRANSFER" ? { recipient: { name: v.recipientName, phone: v.recipientPhone, idNumber: v.recipientId }, recipientReceived: v.recipientReceived, recipientNote: v.recipientNote } : {}),
            ...(["WITHDRAWAL", "TRANSFER"].includes(type) ? { handedOver: v.handedOver, ...(v.authMethod ? { authorization: { method: v.authMethod, reference: v.authReference, note: v.authNote } } : {}) } : {}),
            ...(type === "BUSINESS_USE" && v.expectedRepaymentDate ? { expectedRepaymentDate: v.expectedRepaymentDate } : {}),
            ...(type === "BUSINESS_REPAY" && v.useId ? { useId: v.useId } : {}),
        };
        try {
            const res = await api.post(`/safekeeping/owners/${owner.id}/transactions`, body);
            const t = res.transaction;
            toast.success(t.status === "completed" ? tx("Recorded") : t.status === "pending_authorization" ? tx("Waiting for approval") : tx("Approved — waiting to hand over"), `${t.reference} · ${money(t.amount)}`);
            refreshSafekeeping();
            onDone?.(t);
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
            icon={T.icon}
            tone={T.tone === "danger" ? "danger" : T.tone === "success" ? "success" : T.tone === "warning" ? "warning" : "accent"}
            title={`${T.label()} · ${owner.name}`}
            description={INTRO[type]()}
            size="lg"
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button loading={busy} disabled={!ready} onClick={submit} leftIcon={Check}>
                        {tx("Register")}
                    </Button>
                </>
            }
        >
            <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2 rounded-2xl bg-surface-2/70 p-3 text-center text-sm">
                    {[
                        [tx("Owed to owner"), owner.owed, "text-fg"],
                        [tx("Held now"), owner.held, "text-success"],
                        [tx("Used by business"), owner.used, owner.used > 0 ? "text-warning" : "text-fg-subtle"],
                    ].map(([l, val, c]) => (
                        <div key={l}>
                            <p className="text-[11px] text-fg-muted">{l}</p>
                            <p className={cn("font-bold tabular", c)}>{money(val)}</p>
                        </div>
                    ))}
                </div>
                {error && !error.fields?.amount && <Alert tone="danger">{error.message}</Alert>}
                {type === "ADJUSTMENT" && (
                    <Segmented
                        label={tx("Direction")}
                        value={String(v.direction)}
                        onChange={(d) => setV((s) => ({ ...s, direction: Number(d) }))}
                        options={[
                            { value: "1", label: tx("Add to what is owed") },
                            { value: "-1", label: tx("Remove from what is owed") },
                        ]}
                    />
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={tx("Amount")} error={error?.fields?.amount ?? (tooMuch ? (type === "BUSINESS_REPAY" ? tx("The business only owes {{v0}}", { v0: money(owner.used) }) : tx("Only {{v0}} is held", { v0: money(owner.held) })) : undefined)}>
                        <Input type="number" inputMode="decimal" min={0} step="0.01" value={v.amount} onChange={set("amount")} autoFocus className="text-lg font-semibold" />
                    </Field>
                    {type !== "ADJUSTMENT" && (
                        <Field label={type === "DEPOSIT" || type === "BUSINESS_REPAY" ? tx("Received as") : tx("Paid with")}>
                            <Select value={v.method} onChange={set("method")} options={METHODS.map((m) => ({ value: m, label: methodLabel(m) }))} />
                        </Field>
                    )}
                </div>

                {type === "DEPOSIT" && (
                    <Field label={tx("Handed over by")} optional hint={tx("Leave empty if the owner brought it")}>
                        <Input value={v.depositorName} onChange={set("depositorName")} placeholder={owner.name} maxLength={120} />
                    </Field>
                )}

                {type === "TRANSFER" && (
                    <fieldset className="space-y-3 rounded-2xl border border-line p-4">
                        <legend className="px-1 text-sm font-semibold text-fg">{tx("Who receives the money")}</legend>
                        <div className="grid gap-3 sm:grid-cols-3">
                            <Field label={tx("Full name")} className="sm:col-span-1">
                                <Input value={v.recipientName} onChange={set("recipientName")} maxLength={120} />
                            </Field>
                            <Field label={tx("Phone")} optional>
                                <Input value={v.recipientPhone} onChange={set("recipientPhone")} inputMode="tel" maxLength={30} />
                            </Field>
                            <Field label={tx("ID number")} optional>
                                <Input value={v.recipientId} onChange={set("recipientId")} maxLength={60} />
                            </Field>
                        </div>
                    </fieldset>
                )}

                {["WITHDRAWAL", "TRANSFER"].includes(type) && (
                    <fieldset className="space-y-3 rounded-2xl border border-line p-4">
                        <legend className="flex items-center gap-1.5 px-1 text-sm font-semibold text-fg">
                            <ShieldCheck className="size-4 text-accent-ink" aria-hidden />
                            {tx("The owner's instruction")}
                            {type === "TRANSFER" && <Badge tone="warning">{tx("Required")}</Badge>}
                        </legend>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field label={tx("How the owner instructed")}>
                                <Select value={v.authMethod} onChange={set("authMethod")} options={[...(type === "TRANSFER" ? [{ value: "", label: tx("Choose…") }] : []), ...AUTH_METHODS.map((m) => ({ value: m, label: authLabel(m) }))]} />
                            </Field>
                            <Field label={tx("Proof / reference")} optional hint={tx("Letter number, message time…")}>
                                <Input value={v.authReference} onChange={set("authReference")} maxLength={120} />
                            </Field>
                        </div>
                        <Field label={tx("Instruction details")} optional>
                            <Textarea value={v.authNote} onChange={set("authNote")} maxLength={500} rows={2} placeholder={type === "TRANSFER" ? tx("e.g. Ahmed called at 10:00 and asked to give $300 to Mohamed") : ""} />
                        </Field>
                        <Checkbox checked={v.handedOver} onChange={(on) => setV((s) => ({ ...s, handedOver: on }))} label={tx("The money is handed over now")} description={tx("Untick to register it now and hand it over later — nothing moves until then.")} />
                        {type === "TRANSFER" && v.handedOver && (
                            <div className="rounded-xl border border-success/30 bg-success-soft/60 p-3">
                                <Checkbox checked={v.recipientReceived} onChange={(on) => setV((s) => ({ ...s, recipientReceived: on }))} label={tx("{{v0}} received the money", { v0: v.recipientName || tx("The recipient") })} />
                                <Input className="mt-2" value={v.recipientNote} onChange={set("recipientNote")} placeholder={tx("Confirmation note (signature, receipt…)")} maxLength={300} />
                            </div>
                        )}
                    </fieldset>
                )}

                {type === "BUSINESS_USE" && (
                    <Field label={tx("Expected repayment date")} optional>
                        <Input type="date" value={v.expectedRepaymentDate} onChange={set("expectedRepaymentDate")} />
                    </Field>
                )}
                {type === "BUSINESS_REPAY" && openUses.length > 0 && (
                    <Field label={tx("Repay which use")}>
                        <Select value={v.useId} onChange={set("useId")} options={[{ value: "", label: tx("Oldest first (automatic)") }, ...openUses.map((u) => ({ value: u.id, label: `${u.reference} · ${money(u.outstanding)} ${tx("left")} · ${u.reason}` }))]} />
                    </Field>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={["BUSINESS_USE", "ADJUSTMENT"].includes(type) ? tx("Reason") : tx("Notes")} optional={!["BUSINESS_USE", "ADJUSTMENT"].includes(type)} error={error?.fields?.reason}>
                        <Textarea value={v.reason} onChange={set("reason")} maxLength={500} rows={2} />
                    </Field>
                    <Field label={tx("Receipt / bank reference")} optional>
                        <Input value={v.externalReference} onChange={set("externalReference")} maxLength={120} />
                    </Field>
                </div>
                {["WITHDRAWAL", "TRANSFER", "BUSINESS_USE", "ADJUSTMENT"].includes(type) && (
                    <p className="flex items-start gap-2 text-xs text-fg-muted">
                        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                        {tx("You'll be asked for your password. Large amounts and business use may need approval before any money moves.")}
                    </p>
                )}
            </div>
        </Dialog>
    );
}

const Row = ({ label, children }) => (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
        <dt className="text-fg-muted">{label}</dt>
        <dd className="text-right font-medium text-fg">{children}</dd>
    </div>
);

/* ─── Transaction details + actions ──────────────────────────────────────────────────────────── */

export function TransactionDetail({ id, onClose, onChanged }) {
    const { data, reload } = useApiQuery(`/safekeeping/transactions/${id}`, { staleMs: 0 });
    const t = data?.transaction;
    const { can, user } = useAuth();
    const toast = useToast();
    const fmt = useFormat();
    const money = useMoney();
    const methodLabel = useMethodLabel();
    const [mode, setMode] = useState(null); // reject | cancel | reverse | complete
    const [text, setText] = useState("");
    const [received, setReceived] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);

    const act = async (path, body, msg) => {
        setBusy(true);
        setError(null);
        try {
            await api.post(`/safekeeping/transactions/${id}/${path}`, body);
            toast.success(msg, t.reference);
            refreshSafekeeping();
            setMode(null);
            setText("");
            reload();
            onChanged?.();
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    const pending = t && ["pending_authorization", "pending_payment"].includes(t.status);
    const mayApprove = t?.status === "pending_authorization" && (t.requiredApproval === "super_admin" ? user.role === "super_admin" : can("safekeeping:approve")) && (t.requestedBy.id !== user.id || user.role === "super_admin");
    const mayComplete = t?.status === "pending_payment" && can(t.type === "TRANSFER" ? "safekeeping:transfer" : "safekeeping:withdraw");
    const mayReverse = t?.status === "completed" && t.type !== "REVERSAL" && can("safekeeping:reverse");
    const mayCancel = pending && (t.requestedBy.id === user.id || can("safekeeping:approve"));

    return (
        <Dialog open onClose={onClose} title={t ? `${TYPE[t.type]?.label()} · ${t.reference}` : tx("Transaction")} size="lg" icon={t ? TYPE[t.type]?.icon : undefined}>
            {!t ? (
                <Skeleton className="h-64" />
            ) : (
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface-2/70 p-4">
                        <TypeIcon type={t.type} className="size-11" />
                        <div className="min-w-0 flex-1">
                            <p className="text-2xl font-bold text-fg tabular">{money(t.amount)}</p>
                            <p className="text-sm text-fg-muted">{t.owner.name}</p>
                        </div>
                        <StatusPill t={t} />
                    </div>
                    {error && <Alert tone="danger">{error}</Alert>}
                    {t.status === "pending_authorization" && (
                        <Alert tone="warning" title={t.requiredApproval === "super_admin" ? tx("Needs the super admin's approval") : tx("Needs approval")}>
                            {tx("No money moves until it is approved{{v0}}.", { v0: ["WITHDRAWAL", "TRANSFER"].includes(t.type) ? tx(" and handed over") : "" })}
                        </Alert>
                    )}
                    {t.status === "pending_payment" && <Alert tone="info">{tx("Approved. Register the hand-over once the money actually leaves — the balance changes only then.")}</Alert>}
                    <dl className="divide-y divide-line rounded-2xl border border-line px-4">
                        <Row label={tx("Reference")}>
                            <span className="font-mono">{t.reference}</span>
                        </Row>
                        {t.method && <Row label={tx("Method")}>{methodLabel(t.method)}</Row>}
                        {t.depositorName && <Row label={tx("Handed over by")}>{t.depositorName}</Row>}
                        {t.recipient && (
                            <Row label={tx("Recipient")}>
                                {t.recipient.name}
                                {t.recipient.phone && <span className="block text-xs text-fg-muted">{t.recipient.phone}</span>}
                            </Row>
                        )}
                        {t.authorization && (
                            <Row label={tx("Owner's instruction")}>
                                {authLabel(t.authorization.method)}
                                {(t.authorization.reference || t.authorization.note) && <span className="block max-w-xs text-xs font-normal text-fg-muted">{[t.authorization.reference, t.authorization.note].filter(Boolean).join(" · ")}</span>}
                            </Row>
                        )}
                        {t.recipientConfirmed && (
                            <Row label={tx("Recipient confirmed")}>
                                <span className="inline-flex items-center gap-1 text-success">
                                    <CheckCircle2 className="size-4" aria-hidden /> {fmt.dateTime(t.recipientConfirmed.at)}
                                </span>
                                <span className="block text-xs font-normal text-fg-muted">{[t.recipientConfirmed.by, t.recipientConfirmed.note].filter(Boolean).join(" · ")}</span>
                            </Row>
                        )}
                        {t.reason && <Row label={tx("Reason")}>{t.reason}</Row>}
                        {t.type === "BUSINESS_USE" && t.status === "completed" && (
                            <Row label={tx("Still to repay")}>
                                <span className={t.outstanding > 0 ? "text-warning" : "text-success"}>{money(t.outstanding)}</span>
                                {t.expectedRepaymentDate && <span className="block text-xs font-normal text-fg-muted">{tx("Expected by {{v0}}", { v0: fmt.date(t.expectedRepaymentDate) })}</span>}
                            </Row>
                        )}
                        {t.allocations.length > 0 && <Row label={tx("Repaid uses")}>{t.allocations.map((a) => `${a.reference} (${money(a.amount)})`).join(", ")}</Row>}
                        {t.externalReference && <Row label={tx("Receipt / bank reference")}>{t.externalReference}</Row>}
                        <Row label={tx("Registered by")}>
                            {t.requestedBy.name} <span className="block text-xs font-normal text-fg-muted">{fmt.dateTime(t.createdAt)}</span>
                        </Row>
                        {t.approvals.map((a, i) => (
                            <Row key={i} label={tx("Approved by")}>
                                {a.by} <span className="block text-xs font-normal text-fg-muted">{[fmt.dateTime(a.at), a.note].filter(Boolean).join(" · ")}</span>
                            </Row>
                        ))}
                        {t.completedBy && (
                            <Row label={tx("Completed by")}>
                                {t.completedBy.name} <span className="block text-xs font-normal text-fg-muted">{fmt.dateTime(t.completedAt)}</span>
                            </Row>
                        )}
                        {t.balanceBefore && (
                            <Row label={tx("Owed before → after")}>
                                <span className="tabular">
                                    {money(t.balanceBefore.owed)} → {money(t.balanceAfter.owed)}
                                </span>
                                <span className="block text-xs font-normal text-fg-muted tabular">
                                    {tx("Held")} {money(t.balanceBefore.held)} → {money(t.balanceAfter.held)}
                                </span>
                            </Row>
                        )}
                        {t.closed && <Row label={t.status === "rejected" ? tx("Rejected") : tx("Cancelled")}>{`${t.closed.by} · ${t.closed.reason}`}</Row>}
                        {t.reversed && <Row label={tx("Reversed")}>{`${t.reversed.by} · ${fmt.dateTime(t.reversed.at)} · ${t.reversed.reason}`}</Row>}
                    </dl>

                    {mode ? (
                        <div className="space-y-3 rounded-2xl border border-line p-4">
                            {mode === "complete" ? (
                                <>
                                    {t.type === "TRANSFER" && <Checkbox checked={received} onChange={setReceived} label={tx("{{v0}} received {{v1}}", { v0: t.recipient?.name ?? "", v1: money(t.amount) })} />}
                                    <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={tx("Note (optional)")} maxLength={300} />
                                </>
                            ) : (
                                <Field label={mode === "reverse" ? tx("Why reverse it?") : mode === "reject" ? tx("Why reject it?") : tx("Why cancel it?")}>
                                    <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={300} rows={2} autoFocus />
                                </Field>
                            )}
                            {mode === "reverse" && (
                                <p className="flex items-start gap-2 text-xs text-fg-muted">
                                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                                    {tx("A reversing entry is added. The original stays in the history, marked as reversed.")}
                                </p>
                            )}
                            <div className="flex justify-end gap-2">
                                <Button variant="secondary" onClick={() => setMode(null)}>
                                    {tx("Back")}
                                </Button>
                                <Button
                                    variant={mode === "complete" ? "primary" : "danger"}
                                    loading={busy}
                                    disabled={mode === "complete" ? t.type === "TRANSFER" && !received : text.trim().length < 3}
                                    onClick={() =>
                                        mode === "complete"
                                            ? act("complete", { recipientReceived: received, note: text }, tx("Money handed over"))
                                            : mode === "reverse"
                                              ? act("reverse", { reason: text, idempotencyKey: newIdempotencyKey() }, tx("Transaction reversed"))
                                              : act(mode, { reason: text }, mode === "reject" ? tx("Rejected") : tx("Cancelled"))
                                    }
                                >
                                    {mode === "complete" ? tx("Confirm hand-over") : mode === "reverse" ? tx("Reverse") : mode === "reject" ? tx("Reject") : tx("Cancel transaction")}
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-wrap justify-end gap-2">
                            {mayCancel && (
                                <Button variant="ghost" leftIcon={X} onClick={() => setMode("cancel")}>
                                    {tx("Cancel")}
                                </Button>
                            )}
                            {mayReverse && (
                                <Button variant="danger-soft" onClick={() => setMode("reverse")}>
                                    {tx("Reverse")}
                                </Button>
                            )}
                            {t.status === "pending_authorization" && can("safekeeping:approve") && (
                                <Button variant="danger-soft" onClick={() => setMode("reject")}>
                                    {tx("Reject")}
                                </Button>
                            )}
                            {mayApprove && (
                                <Button leftIcon={ShieldCheck} loading={busy} onClick={() => act("approve", { note: "" }, tx("Approved"))}>
                                    {tx("Approve")}
                                </Button>
                            )}
                            {mayComplete && (
                                <Button leftIcon={Check} onClick={() => setMode("complete")}>
                                    {tx("Hand over the money")}
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            )}
        </Dialog>
    );
}
