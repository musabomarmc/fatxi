import { DEFAULT_METHOD } from "@shared/paymentMethods.js";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, FileText, HandCoins, PiggyBank, ReceiptText, SlidersHorizontal, Undo2, Wallet } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Input, Pagination, Select, Skeleton, Textarea, TechBackdrop } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { newIdempotencyKey, useMoney, useSalesSettings, useT } from "./shared.js";

/**
 * Customer Wallet — inside the customer's profile. Money the customer has with the store, kept apart
 * from what they owe. Add money (debts are paid first), use it on invoices, refund it, adjust it —
 * every move is a transaction with the invoice / receipt it came from. The server enforces all rules.
 */

const TYPE_TONE = { DEPOSIT: "success", OVERPAYMENT: "info", RETURN_CREDIT: "purple", PURCHASE: "warning", REFUND: "danger", ADJUSTMENT: "neutral", REVERSAL: "danger", CARRIED_OVER: "neutral" };
const refresh = () => ["/customers", "/sales", "/payments", "/finance", "/expenses"].forEach(invalidate);

export function CustomerWalletPanel({ customer: c, onChanged }) {
    const t = useT();
    const { can } = useAuth();
    const money = useMoney();
    const [page, setPage] = useState(1);
    const [dialog, setDialog] = useState(null); // "deposit" | "use" | "refund" | "adjust"
    const { data, loading, reload } = useApiQuery(`/customers/${c.id}/wallet${qs({ page, limit: 25 })}`, { staleMs: 3_000 });
    const done = () => {
        setDialog(null);
        refresh();
        reload();
        onChanged?.();
    };
    const balance = data?.balance ?? c.wallet ?? 0;
    return (
        <div className="space-y-5">
            {/* Balance card */}
            <Card className="tone-purple relative animate-rise overflow-hidden">
                <span className="absolute inset-x-0 top-0 z-10 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
                <TechBackdrop variant="finance" />
                <div className="relative flex flex-wrap items-center justify-between gap-5 p-5 sm:p-6">
                    <div className="flex items-center gap-4">
                        <span className="tone-tile grid size-14 place-items-center rounded-2xl">
                            <Wallet className="size-7" aria-hidden />
                        </span>
                        <div>
                            <p className="text-xs font-semibold tracking-wide text-fg-muted uppercase">{t("wallet.title")}</p>
                            <p className="text-4xl font-bold tracking-tight text-special tabular">{money(balance)}</p>
                            <p className="text-xs text-fg-subtle">{t("wallet.available")}</p>
                        </div>
                    </div>
                    {data && (
                        <dl className="flex gap-3 text-sm">
                            <div className="rounded-xl border border-line/70 bg-elevated/80 px-3.5 py-2 backdrop-blur-sm">
                                <dt className="flex items-center gap-1 text-xs text-fg-muted">
                                    <ArrowDownLeft className="size-3.5 text-success" aria-hidden />
                                    {t("wallet.totalIn")}
                                </dt>
                                <dd className="font-bold text-success tabular">{money(data.totalIn)}</dd>
                            </div>
                            <div className="rounded-xl border border-line/70 bg-elevated/80 px-3.5 py-2 backdrop-blur-sm">
                                <dt className="flex items-center gap-1 text-xs text-fg-muted">
                                    <ArrowUpRight className="size-3.5 text-danger" aria-hidden />
                                    {t("wallet.totalOut")}
                                </dt>
                                <dd className="font-bold text-danger tabular">{money(data.totalOut)}</dd>
                            </div>
                        </dl>
                    )}
                </div>
                <div className="relative flex flex-wrap gap-2 border-t border-line/60 bg-elevated/60 px-5 py-3 backdrop-blur-sm">
                    {can("payments:receive") && (
                        <Button leftIcon={PiggyBank} onClick={() => setDialog("deposit")}>
                            {t("wallet.add")}
                        </Button>
                    )}
                    {can("payments:receive") && (
                        <Button variant="secondary" leftIcon={HandCoins} disabled={!(balance > 0) || !(c.debt > 0)} onClick={() => setDialog("use")}>
                            {t("wallet.use")}
                        </Button>
                    )}
                    {can("wallet:refund") && (
                        <Button variant="secondary" leftIcon={Undo2} disabled={!(balance > 0)} onClick={() => setDialog("refund")}>
                            {t("wallet.refund")}
                        </Button>
                    )}
                    {can("wallet:adjust") && (
                        <Button variant="ghost" leftIcon={SlidersHorizontal} onClick={() => setDialog("adjust")}>
                            {t("wallet.adjust")}
                        </Button>
                    )}
                </div>
            </Card>

            {/* History */}
            <Card>
                <div className="border-b border-line px-5 py-3.5">
                    <p className="font-semibold text-fg">{t("wallet.history")}</p>
                    <p className="text-xs text-fg-muted">{t("wallet.historyHint")}</p>
                </div>
                {loading || !data ? (
                    <Skeleton className="m-5 h-40" />
                ) : !data.items.length ? (
                    <EmptyState compact icon={Wallet} title={t("wallet.empty")} description={t("wallet.emptyHint")} />
                ) : (
                    <>
                        <ul className="stagger divide-y divide-line">
                            {data.items.map((x) => (
                                <WalletRow key={x.id} tx={x} />
                            ))}
                        </ul>
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={t("wallet.history").toLowerCase()} />
                    </>
                )}
            </Card>

            {dialog === "deposit" && <DepositDialog customer={c} onClose={() => setDialog(null)} onDone={done} />}
            {dialog === "use" && <UseDialog customer={c} balance={balance} onClose={() => setDialog(null)} onDone={done} />}
            {dialog === "refund" && <RefundDialog customer={c} balance={balance} onClose={() => setDialog(null)} onDone={done} />}
            {dialog === "adjust" && <AdjustDialog customer={c} onClose={() => setDialog(null)} onDone={done} />}
        </div>
    );
}

function WalletRow({ tx: x }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const plus = x.amount > 0;
    return (
        <li className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
            <div className="flex min-w-0 items-start gap-3">
                <span className={cn("mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl", plus ? "bg-success-soft text-success" : "bg-danger-soft text-danger")}>
                    {plus ? <ArrowDownLeft className="size-4" aria-hidden /> : <ArrowUpRight className="size-4" aria-hidden />}
                </span>
                <div className="min-w-0 space-y-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                        <Badge tone={TYPE_TONE[x.type] ?? "neutral"}>{t(`wallet.type.${x.type}`)}</Badge>
                        <span className="text-xs text-fg-muted">{fmt.dateTime(x.createdAt)}</span>
                    </p>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs">
                        {x.sale && (
                            <Link to={`/sales/${x.sale}`} className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-fg hover:border-accent/50">
                                <FileText className="size-3" aria-hidden />
                                {x.invoiceNumber}
                            </Link>
                        )}
                        {!x.sale && x.invoiceNumber && <span className="font-mono text-fg-muted">{x.invoiceNumber}</span>}
                        {x.payment && (
                            <Link to={`/payments/${x.payment}`} className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-fg hover:border-accent/50">
                                <ReceiptText className="size-3" aria-hidden />
                                {x.receiptNumber}
                            </Link>
                        )}
                        {x.returnNumber && <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-fg">{x.returnNumber}</span>}
                        {x.method && <span className="text-fg-muted">{t(`methods.${x.method}`)}</span>}
                    </p>
                    {x.reason && <p className="text-xs text-fg-muted">“{x.reason}”</p>}
                    <p className="text-xs text-fg-subtle">{x.actor.name}</p>
                </div>
            </div>
            <div className="text-end">
                <p className={cn("text-base font-bold tabular", plus ? "text-success" : "text-danger")}>
                    {plus ? "+" : "−"}
                    {money(Math.abs(x.amount))}
                </p>
                <p className="text-xs text-fg-muted tabular">
                    {t("wallet.after")} {money(x.balanceAfter)}
                </p>
            </div>
        </li>
    );
}

/* ─── Dialogs ───────────────────────────────────────────────────────────────── */

function DepositDialog({ customer: c, onClose, onDone }) {
    const t = useT();
    const toast = useToast();
    const money = useMoney();
    const settings = useSalesSettings();
    const [v, setV] = useState({ amount: "", method: DEFAULT_METHOD, reference: "", notes: "" });
    const [key] = useState(newIdempotencyKey);
    const save = useAction(async () => {
        const r = await api.post(`/customers/${c.id}/wallet/deposit`, { ...v, idempotencyKey: key });
        toast.success(t("wallet.added"), r.paidDebts?.length ? t("wallet.paidDebtsFirst", { invoices: r.paidDebts.join(", ") }) : r.payment?.receiptNumber);
        onDone();
    });
    return (
        <Dialog
            open
            onClose={onClose}
            icon={PiggyBank}
            title={t("wallet.add")}
            description={c.name}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button loading={save.loading} disabled={!(Number(v.amount) > 0)} onClick={() => save.run()}>
                        {t("wallet.add")}
                    </Button>
                </>
            }
        >
            <div className="space-y-4 pb-3">
                {save.error && <Alert tone="danger">{save.error.message}</Alert>}
                {c.debt > 0 && <Alert tone="info">{t("wallet.debtsFirstHint", { debt: money(c.debt) })}</Alert>}
                <Field label={t("common.amount")}>
                    <Input type="number" inputMode="decimal" min={0} step="0.01" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} className="h-12 text-lg font-semibold" autoFocus />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t("common.method")}>
                        <Select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })} options={settings.paymentMethods.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
                    </Field>
                    <Field label={t("payment.reference")} optional>
                        <Input value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} maxLength={80} />
                    </Field>
                </div>
                <Field label={t("common.notes")} optional>
                    <Input value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} maxLength={500} />
                </Field>
                <p className="text-xs text-fg-subtle">{t("wallet.notRevenue")}</p>
            </div>
        </Dialog>
    );
}

function UseDialog({ customer: c, balance, onClose, onDone }) {
    const t = useT();
    const toast = useToast();
    const money = useMoney();
    const fmt = useFormat();
    const { data } = useApiQuery(`/customers/${c.id}/invoices${qs({ status: "open", page: 1, limit: 50 })}`, { staleMs: 3_000 });
    const [amounts, setAmounts] = useState(null);
    const open = data?.items ?? [];
    // Pre-fill oldest first, up to what the wallet holds.
    const filled =
        amounts ??
        (() => {
            let left = balance;
            const o = {};
            for (const s of [...open].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))) {
                const a = Math.max(0, Math.min(s.balanceDue, left));
                o[s.id] = a ? String(Math.round(a * 100) / 100) : "";
                left -= a;
            }
            return o;
        })();
    const total = Object.values(filled).reduce((s, v) => s + (Number(v) || 0), 0);
    const save = useAction(async () => {
        const allocations = Object.entries(filled)
            .map(([saleId, a]) => ({ saleId, amount: Number(a) || 0 }))
            .filter((a) => a.amount > 0);
        const r = await api.post(`/customers/${c.id}/wallet/pay`, { allocations });
        toast.success(t("wallet.used"), r.used.map((u) => u.invoiceNumber).join(", "));
        onDone();
    });
    return (
        <Dialog
            open
            onClose={onClose}
            icon={HandCoins}
            size="lg"
            title={t("wallet.use")}
            description={`${c.name} · ${t("wallet.title")}: ${money(balance)}`}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button loading={save.loading} disabled={!(total > 0) || total > balance + 0.0001} onClick={() => save.run()}>
                        {t("wallet.use")} · {money(total)}
                    </Button>
                </>
            }
        >
            <div className="space-y-3 pb-3">
                {save.error && <Alert tone="danger">{save.error.message}</Alert>}
                {total > balance + 0.0001 && <Alert tone="warning">{t("wallet.tooMuch", { amount: money(balance) })}</Alert>}
                {!data ? (
                    <Skeleton className="h-32" />
                ) : !open.length ? (
                    <EmptyState compact icon={FileText} title={t("profile.noOpen")} />
                ) : (
                    <ul className="divide-y divide-line rounded-xl border border-line">
                        {open.map((s) => (
                            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                                <div className="min-w-0">
                                    <p className="font-mono text-sm font-semibold text-fg">{s.invoiceNumber}</p>
                                    <p className="text-xs text-fg-muted">
                                        {fmt.date(s.createdAt)} · {t("common.due")} <span className="font-semibold text-danger tabular">{money(s.balanceDue)}</span>
                                    </p>
                                </div>
                                <Input type="number" inputMode="decimal" min={0} step="0.01" max={s.balanceDue} value={filled[s.id] ?? ""} onChange={(e) => setAmounts({ ...filled, [s.id]: e.target.value })} className="h-9 w-28!" aria-label={s.invoiceNumber} placeholder="0" />
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </Dialog>
    );
}

function RefundDialog({ customer: c, balance, onClose, onDone }) {
    const t = useT();
    const toast = useToast();
    const money = useMoney();
    const settings = useSalesSettings();
    const [v, setV] = useState({ amount: String(balance), method: DEFAULT_METHOD, reference: "", reason: "" });
    const [key] = useState(newIdempotencyKey);
    const save = useAction(async () => {
        await api.post(`/customers/${c.id}/wallet/refund`, { ...v, idempotencyKey: key });
        toast.success(t("wallet.refunded"), money(Number(v.amount)));
        onDone();
    });
    return (
        <Dialog
            open
            onClose={onClose}
            icon={Undo2}
            tone="warning"
            title={t("wallet.refund")}
            description={`${c.name} · ${t("wallet.title")}: ${money(balance)}`}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button loading={save.loading} disabled={!(Number(v.amount) > 0) || Number(v.amount) > balance || v.reason.trim().length < 3} onClick={() => save.run()}>
                        {t("wallet.refund")} · {money(Number(v.amount) || 0)}
                    </Button>
                </>
            }
        >
            <div className="space-y-4 pb-3">
                {save.error && <Alert tone="danger">{save.error.message}</Alert>}
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t("common.amount")}>
                        <Input type="number" inputMode="decimal" min={0} max={balance} step="0.01" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
                    </Field>
                    <Field label={t("common.method")}>
                        <Select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })} options={settings.paymentMethods.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
                    </Field>
                </div>
                <Field label={t("common.reason")}>
                    <Textarea value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} maxLength={300} className="min-h-16" />
                </Field>
            </div>
        </Dialog>
    );
}

function AdjustDialog({ customer: c, onClose, onDone }) {
    const t = useT();
    const toast = useToast();
    const [v, setV] = useState({ direction: "add", amount: "", reason: "" });
    const save = useAction(async () => {
        await api.post(`/customers/${c.id}/wallet/adjust`, { amount: (v.direction === "add" ? 1 : -1) * Number(v.amount), reason: v.reason });
        toast.success(t("wallet.adjusted"));
        onDone();
    });
    return (
        <Dialog
            open
            onClose={onClose}
            icon={SlidersHorizontal}
            title={t("wallet.adjust")}
            description={t("wallet.adjustHint")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("common.cancel")}
                    </Button>
                    <Button loading={save.loading} disabled={!(Number(v.amount) > 0) || v.reason.trim().length < 3} onClick={() => save.run()}>
                        {t("wallet.adjust")}
                    </Button>
                </>
            }
        >
            <div className="space-y-4 pb-3">
                {save.error && <Alert tone="danger">{save.error.message}</Alert>}
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t("wallet.direction")}>
                        <Select
                            value={v.direction}
                            onChange={(e) => setV({ ...v, direction: e.target.value })}
                            options={[
                                { value: "add", label: t("wallet.addMoney") },
                                { value: "take", label: t("wallet.takeMoney") },
                            ]}
                        />
                    </Field>
                    <Field label={t("common.amount")}>
                        <Input type="number" inputMode="decimal" min={0} step="0.01" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
                    </Field>
                </div>
                <Field label={t("common.reason")}>
                    <Textarea value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} maxLength={300} className="min-h-16" />
                </Field>
            </div>
        </Dialog>
    );
}
