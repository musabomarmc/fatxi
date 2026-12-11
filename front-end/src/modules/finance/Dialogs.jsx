import { useMemo, useState } from "react";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Ban, Paperclip, Plus } from "lucide-react";
import { api } from "../../lib/api.js";
import { useApiQuery } from "../../hooks/index.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Button, Checkbox, Dialog, Field, Input, Segmented, Select, Textarea } from "../../components/ui/index.js";
import { tx } from "../../i18n/tx.js";
import { ACCOUNTS, FINANCE_CATEGORIES, FINANCE_CATEGORY, classLabel, newIdempotencyKey, refreshFinance, useAccountLabel, useMoney } from "./shared.jsx";

const pad = (n) => String(n).padStart(2, "0");
const nowLocal = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** What each accounting class means, said plainly under the form. */
const CLASS_HINT = {
    equity: () => tx("Capital: it changes what the owners have in the business. It is not sales and not an expense."),
    liability: () => tx("The business owes this back. It is not income (or, when paid back, not an expense)."),
    asset: () => tx("Paid ahead: the supplier owes this to the business. It is not an expense."),
    settlement: () => tx("A refund that settles an earlier sale or purchase. It is not income or an expense."),
    income: () => tx("Counted as other income in Profit & Loss."),
    expense: () => tx("Counted as an other expense in Profit & Loss."),
    opening: () => tx("What this account held when you started recording it in Fatxi. One per account; to change it, void it with a reason and enter it again."),
    transfer: () => tx("Money moves between your own accounts: one goes down, the other up. Not income and not an expense."),
};

/** Record an other transaction: money in, money out or a transfer between accounts. */
export function TransactionDialog({ preset = {}, onClose, onDone }) {
    const toast = useToast();
    const money = useMoney();
    const account = useAccountLabel();
    const [key] = useState(() => newIdempotencyKey());
    const [direction, setDirection] = useState(FINANCE_CATEGORY[preset.category]?.direction ?? "in");
    const [v, setV] = useState({ category: preset.category ?? "", amount: "", account: preset.account ?? "", toAccount: "", occurredAt: nowLocal(), partyId: "", partyName: "", partyPhone: "", relatedDocument: "", reference: "", description: preset.category === "opening_balance" ? tx("Opening balance") : "", reason: "", updateCapital: true });
    const [file, setFile] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const set = (k) => (e) => setV((s) => ({ ...s, [k]: e?.target ? e.target.value : e }));
    const categories = FINANCE_CATEGORIES.filter((c) => c.direction === direction && (preset.category === "opening_balance" || c.id !== "opening_balance"));
    const category = direction === "transfer" ? FINANCE_CATEGORY.transfer : FINANCE_CATEGORY[v.category];
    const partyKind = category?.party === "owner" ? null : ["partner", "customer", "supplier"].includes(category?.party) ? category.party : null;
    const { data: people } = useApiQuery(partyKind ? `/finance/parties/${partyKind}` : null, { staleMs: 30_000 });
    const options = useMemo(() => (people?.items ?? []).map((p) => ({ value: p.id, label: [p.name, p.phone, p.hint && tx(p.hint)].filter(Boolean).join(" · ") })), [people]);
    const fieldError = (k) => error?.fields?.[k];
    const amount = Number(v.amount) || 0;

    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const body = {
                category: category?.id,
                amount: v.amount,
                account: v.account,
                toAccount: direction === "transfer" ? v.toAccount : undefined,
                occurredAt: v.occurredAt ? new Date(v.occurredAt).toISOString() : undefined,
                party: { id: v.partyId || undefined, name: v.partyName, phone: v.partyPhone },
                relatedDocument: v.relatedDocument,
                reference: v.reference,
                description: v.description,
                reason: v.reason,
                updateCapital: v.updateCapital,
                idempotencyKey: key,
            };
            let { transaction } = await api.post("/finance/transactions", body);
            if (file) {
                const form = new FormData();
                form.append("file", file);
                try {
                    transaction = (await api.post(`/finance/transactions/${transaction.id}/attachments`, form)).transaction;
                } catch (err) {
                    toast.error(tx("Recorded, but the document wasn't added"), err.message);
                }
            }
            toast.success(tx("Recorded"), `${transaction.number} · ${money(transaction.amount)}`);
            refreshFinance();
            onDone?.(transaction);
        } catch (err) {
            setError(err);
        } finally {
            setBusy(false);
        }
    };

    const accountOptions = (placeholder) => [{ value: "", label: placeholder }, ...ACCOUNTS.map((a) => ({ value: a, label: account(a) }))];
    const opening = preset.category === "opening_balance";
    return (
        <Dialog
            open
            onClose={onClose}
            size="lg"
            icon={direction === "transfer" ? ArrowLeftRight : direction === "in" ? ArrowDownLeft : ArrowUpRight}
            tone={direction === "out" ? "warning" : "success"}
            title={opening ? tx("Opening balance") : tx("Record a transaction")}
            description={opening ? tx("What the account held on the day you start recording it.") : tx("Money that is not a sale, a purchase or an ordinary expense.")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button loading={busy} disabled={!category || amount <= 0 || !v.account} onClick={submit}>
                        {tx("Record")}
                    </Button>
                </>
            }
        >
            <div className="space-y-4">
                {!opening && (
                    <Segmented
                        label={tx("Direction")}
                        value={direction}
                        onChange={(d) => {
                            setDirection(d);
                            setV((s) => ({ ...s, category: "", partyId: "" }));
                        }}
                        options={[
                            { value: "in", label: tx("Money in"), icon: ArrowDownLeft },
                            { value: "out", label: tx("Money out"), icon: ArrowUpRight },
                            { value: "transfer", label: tx("Transfer"), icon: ArrowLeftRight },
                        ]}
                    />
                )}
                {error && !error.fields && <Alert tone="danger">{error.message}</Alert>}
                <div className="grid gap-4 sm:grid-cols-2">
                    {direction !== "transfer" && !opening && (
                        <Field label={tx("Category")} error={fieldError("category")} className="sm:col-span-2">
                            <Select value={v.category} onChange={(e) => setV((s) => ({ ...s, category: e.target.value, partyId: "" }))} options={[{ value: "", label: tx("Choose…") }, ...categories.map((c) => ({ value: c.id, label: tx(c.label) }))]} />
                        </Field>
                    )}
                    <Field label={tx("Amount")} error={fieldError("amount")}>
                        <Input value={v.amount} onChange={set("amount")} inputMode="decimal" placeholder="0.00" autoFocus />
                    </Field>
                    <Field label={tx("Date and time")} error={fieldError("occurredAt")}>
                        <Input type="datetime-local" value={v.occurredAt} max={nowLocal()} onChange={set("occurredAt")} />
                    </Field>
                    <Field label={direction === "transfer" ? tx("From account") : direction === "in" ? tx("Account receiving the money") : tx("Account paying")} error={fieldError("account")}>
                        <Select value={v.account} disabled={Boolean(preset.account)} onChange={set("account")} options={accountOptions(tx("Choose…"))} />
                    </Field>
                    {direction === "transfer" && (
                        <Field label={tx("To account")} error={fieldError("toAccount")}>
                            <Select value={v.toAccount} onChange={set("toAccount")} options={accountOptions(tx("Choose…")).filter((o) => o.value !== v.account)} />
                        </Field>
                    )}
                    {category?.party === "owner" && <p className="self-end text-sm text-fg-muted sm:col-span-1">{tx("Who: the owner")}</p>}
                    {partyKind && (
                        <Field label={partyKind === "partner" ? tx("Partner") : partyKind === "customer" ? tx("Customer") : tx("Supplier")} error={fieldError("party.id")} optional={partyKind !== "partner"}>
                            <Select value={v.partyId} onChange={set("partyId")} options={[{ value: "", label: partyKind === "partner" ? tx("Choose…") : tx("Not in the list") }, ...options]} />
                        </Field>
                    )}
                    {((partyKind && partyKind !== "partner" && !v.partyId) || ["lender", "any"].includes(category?.party)) && (
                        <Field label={category?.party === "lender" ? tx("Lender") : tx("Person or organization")} error={fieldError("party.name")} optional={category?.party === "any"}>
                            <Input value={v.partyName} onChange={set("partyName")} maxLength={120} />
                        </Field>
                    )}
                    {["supplier_refund", "customer_refund", "supplier_advance", "customer_advance"].includes(category?.id) && (
                        <Field label={category.id.startsWith("supplier") ? tx("Purchase or payment number") : tx("Invoice or receipt number")} optional hint={tx("Links this to the original document")}>
                            <Input value={v.relatedDocument} onChange={set("relatedDocument")} maxLength={60} />
                        </Field>
                    )}
                    <Field label={tx("Reference number")} optional hint={tx("Bank or EVC Plus reference. The same reference can't be recorded twice for the same amount.")} error={fieldError("reference")}>
                        <Input value={v.reference} onChange={set("reference")} maxLength={80} />
                    </Field>
                    <Field label={tx("Description")} error={fieldError("description")} className="sm:col-span-2">
                        <Input value={v.description} onChange={set("description")} maxLength={300} placeholder={tx("What was this money for?")} />
                    </Field>
                    <Field label={tx("Reason / notes")} optional className="sm:col-span-2">
                        <Textarea value={v.reason} onChange={set("reason")} rows={2} maxLength={500} />
                    </Field>
                    <Field label={tx("Supporting document")} optional hint={tx("A photo of the receipt or bank slip")} className="sm:col-span-2">
                        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-line-strong px-3 py-2.5 text-sm text-fg-muted hover:bg-surface-2">
                            <Paperclip className="size-4" aria-hidden />
                            <span className="truncate">{file ? file.name : tx("Choose a photo…")}</span>
                            <input type="file" accept="image/*" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                        </label>
                    </Field>
                    {category?.class === "equity" && (
                        <Checkbox className="sm:col-span-2" checked={v.updateCapital} onChange={(checked) => setV((s) => ({ ...s, updateCapital: checked }))} label={tx("Also change their money in Partners")} description={tx("Everyone's share is worked out again from the money each partner has in the business.")} />
                    )}
                </div>
                {category && <Alert tone="info" title={classLabel(category.class)}>{CLASS_HINT[category.class]?.()}</Alert>}
            </div>
        </Dialog>
    );
}

/** Void with a reason: the transaction stays in the history, an opposite line is added now. */
export function VoidDialog({ transaction, onClose, onDone }) {
    const toast = useToast();
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = await api.post(`/finance/transactions/${transaction.id}/void`, { reason });
            toast.success(tx("Voided"), res.transaction.number);
            refreshFinance();
            onDone?.(res.transaction);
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
            icon={Ban}
            tone="danger"
            title={tx("Void {{number}}", { number: transaction.number })}
            description={tx("It stays in the history. An opposite line is added now, so every balance on an earlier date stays as it was.")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={submit}>
                        {tx("Void")}
                    </Button>
                </>
            }
        >
            {error && !error.fields && <Alert tone="danger" className="mb-3">{error.message}</Alert>}
            {transaction.capitalLinked && <Alert tone="warning" className="mb-3">{tx("The partner's money in Partners is changed back too.")}</Alert>}
            <Field label={tx("Reason")} error={error?.fields?.reason}>
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={300} autoFocus />
            </Field>
        </Dialog>
    );
}

export const NewButton = ({ onClick }) => (
    <Button leftIcon={Plus} onClick={onClick}>
        {tx("Record a transaction")}
    </Button>
);
