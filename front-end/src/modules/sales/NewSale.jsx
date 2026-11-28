/**
 * New sale (point of sale): pick the customer, add products from the grid, take payment, save as
 * pending or complete the sale. Stock and debt rules are enforced by the API.
 */
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
    CheckCircle2,
    Clock,
    Minus,
    Plus,
    ShoppingCart,
    Trash2,
    User,
    X,
} from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import {
    Alert,
    Button,
    ContactFields,
    EmptyState,
    Field,
    IconButton,
    Input,
    Select,
} from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { CustomerQuickFields, useCustomerLookup } from "./components.jsx";
import { ProductGrid } from "./ProductGrid.jsx";
import { useOverride } from "./CustomerManage.jsx";
import { isoDay, newIdempotencyKey, r2, useMoney, useSalesSettings, useT } from "./shared.js";
import { tx } from "../../i18n/tx.js";

let lineSeq = 0;

export default function NewSale() {
    const t = useT();
    useDocumentTitle(t("newSale.title"));
    const { can } = useAuth();
    const fmt = useFormat();
    const money = useMoney();
    const toast = useToast();
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const settings = useSalesSettings();

    const [chosen, setChosen] = useState(undefined);
    const [lines, setLines] = useState([]);
    const [invoiceDiscount, setInvoiceDiscount] = useState("");
    const [received, setReceived] = useState("");
    const [receivedTouched, setReceivedTouched] = useState(false);
    const [method, setMethod] = useState("cash");
    const [reference, setReference] = useState("");
    const [dueDate, setDueDate] = useState("");
    const [notes, setNotes] = useState("");
    const [saving, setSaving] = useState(false);
    const [key, setKey] = useState(newIdempotencyKey);
    const [showCart, setShowCart] = useState(false); // mobile cart toggle
    const [keepChange, setKeepChange] = useState(true); // registered customer: change → debts, then wallet
    const ov = useOverride();

    const preset = params.get("customer");
    const { data: presetData } = useApiQuery(preset ? `/customers/${preset}` : null);
    // Walking Customer is the default: selected until the user picks or types someone else.
    const { data: walkingData } = useApiQuery(!preset && can("customers:view") ? "/customers/walking" : null, { staleMs: 5 * 60_000 });
    const [draft, setDraft] = useState({ name: "", phone: "" });
    const [contact, setContact] = useState({ name: "", phone: "" }); // Walking Customer: name/phone for this invoice only
    const picked = chosen === undefined ? (preset ? presetData?.customer ?? null : walkingData?.customer ?? null) : chosen;
    const lookup = useCustomerLookup(draft, can("customers:view") && !picked);
    const customer = picked ?? lookup.exact;
    const newCustomerName = !customer && draft.name.trim().length >= 2 ? draft.name.trim() : "";
    const clearCustomer = () => { setChosen(null); setDraft({ name: "", phone: "" }); };
    const [openedAt] = useState(() => Date.now());

    const priceOf = (level) => level.wholesalePrice;
    const rows = lines.map((l) => {
        const level = l.product.levels.find((x) => String(x.id) === String(l.levelId)) ?? l.product.levels[0];
        const qty = Math.max(0, Math.trunc(Number(l.quantity) || 0));
        const gross = r2(priceOf(level) * qty);
        const lineDiscount = Math.min(r2(l.discount), gross);
        return { ...l, level, qty, gross, lineDiscount, lineTotal: r2(gross - lineDiscount) };
    });
    const subtotal = r2(rows.reduce((s, r) => s + r.lineTotal, 0));
    const discount = Math.min(r2(invoiceDiscount), subtotal);
    const total = r2(subtotal - discount);
    const credit = customer?.storeCredit ?? 0;
    const creditApplied = Math.min(credit, total);
    const dueNow = r2(total - creditApplied);
    const receivedNum = receivedTouched ? r2(received) : dueNow;
    const paid = Math.min(receivedNum, dueNow);
    const changeBack = r2(Math.max(receivedNum - dueNow, 0));
    const remaining = r2(dueNow - paid);
    // A registered customer can leave the change: it pays their other debts first, the rest goes into their Customer Wallet.
    const canKeepChange = Boolean(customer && !customer.isSystem && changeBack > 0);
    const keepTheChange = canKeepChange && keepChange;
    const creditProblem =
        remaining > 0 &&
        (customer?.isSystem
            ? t("quick.walkingPaysFull")
            : !customer && !(newCustomerName && can("customers:create"))
            ? t("newSale.needCustomer")
            : !can("sales:credit")
              ? t("newSale.noCreditPermission")
              : customer?.creditAllowed === false && !can("customers:override")
                ? t("account.creditDeniedSale")
                : null);
    // The customer's own rules (the server enforces them; this is only an early warning).
    const accountWarning =
        customer && (customer.accountStatus ?? "active") !== "active" && !(customer.accountStatus === "pending" && customer.allowPendingPurchases)
            ? t(`account.banner.${customer.accountStatus}`)
            : customer?.creditAllowed === false && remaining > 0
              ? t("account.creditDeniedSale")
              : null;

    const addLine = (product, levelId) =>
        setLines((ls) => {
            const targetLevelId = String(levelId || product.levels[0]?.id);
            const i = ls.findIndex(
                (l) => String(l.product.id) === String(product.id) && String(l.levelId) === targetLevelId,
            );
            if (i >= 0)
                return ls.map((l, j) =>
                    j === i
                        ? {
                              ...l,
                              quantity: String((Number(l.quantity) || 0) + 1),
                          }
                        : l,
                );
            return [...ls, { key: ++lineSeq, product, levelId: targetLevelId, quantity: "1", discount: "" }];
        });

    const changePackaging = (key, newLevelId) => {
        setLines((ls) => {
            const current = ls.find((l) => l.key === key);
            if (!current) return ls;
            const targetLevelId = String(newLevelId);
            const existing = ls.find(
                (l) =>
                    l.key !== key &&
                    String(l.product.id) === String(current.product.id) &&
                    String(l.levelId) === targetLevelId,
            );
            if (existing) {
                const mergedQty = (Number(existing.quantity) || 0) + (Number(current.quantity) || 0);
                return ls
                    .filter((l) => l.key !== key)
                    .map((l) => (l.key === existing.key ? { ...l, quantity: String(mergedQty) } : l));
            }
            return ls.map((l) => (l.key === key ? { ...l, levelId: targetLevelId } : l));
        });
    };

    const update = (k, patch) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
    const totalItems = rows.reduce((s, r) => s + r.qty, 0);

    /** finish = false saves a PENDING invoice: stock is held, nothing is paid or owed yet. */
    const complete = async (finish = true) => {
        setSaving(true);
        try {
            const res = await ov.run((override) => api.post("/sales", {
                customerId: customer?.id ?? null,
                ...(newCustomerName ? { newCustomer: { name: newCustomerName, phone: draft.phone.trim() } } : {}),
                ...(customer?.isSystem && (contact.name.trim() || contact.phone.trim()) ? { contact: { name: contact.name.trim(), phone: contact.phone.trim() } } : {}),
                items: rows
                    .filter((r) => r.qty > 0)
                    .map((r) => ({
                        productId: r.product.id,
                        levelId: r.level.id,
                        quantity: r.qty,
                        discount: r.lineDiscount || 0,
                    })),
                discount: discount || 0,
                complete: finish,
                amountPaid: finish ? (keepTheChange ? receivedNum : paid) : undefined,
                extraToWallet: finish && keepTheChange,
                paymentMethod: method,
                paymentReference: reference,
                dueDate: finish && remaining > 0 ? dueDate || undefined : undefined,
                notes,
                idempotencyKey: key,
                override,
            }));
            ["/customers", "/sales", "/payments", "/finance", "/products", "/inventory"].forEach(invalidate);
            toast.success(
                finish ? t("newSale.done") : t("stage.savedPending"),
                `${res.sale.invoiceNumber} · ${money(res.sale.total)}${finish && changeBack > 0 ? ` · ${t("newSale.change")}: ${money(changeBack)}` : ""}`,
            );
            setKey(newIdempotencyKey());
            navigate(`/sales/${res.sale.id}`, { state: { justSold: true } });
        } catch (err) {
            toast.fromError(err, err.message);
        } finally {
            setSaving(false);
        }
    };

    if (!can("sales:sell")) {
        return (
            <div className="overflow-hidden rounded-2xl border border-line bg-elevated p-8">
                <EmptyState icon={ShoppingCart} title={t("newSale.title")} description={t("newSale.noCreditPermission")} />
            </div>
        );
    }

    return (
        <div className="min-h-screen">
            <PageHeader eyebrow={t("customers.title")} title={t("newSale.title")} description={t("newSale.subtitle")} />

            {/* ── POS Layout: left = product grid, right = cart ── */}
            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">

                {/* ══ LEFT: Product Browser ══ */}
                <div className="space-y-4">

                    {/* Customer bar (no overflow clipping: the matching-customers list opens below it) */}
                    <div className="relative z-20 rounded-2xl border border-line bg-elevated shadow-sm">
                        <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
                            <div className="flex size-7 items-center justify-center rounded-lg bg-accent/10 text-accent">
                                <User className="size-4" />
                            </div>
                            <h3 className="text-sm font-semibold text-fg">{t("picker.label")}</h3>
                        </div>
                        <div className="p-4">
                            {can("customers:view") ? (
                                <>
                                    <CustomerQuickFields
                                        value={customer}
                                        onClear={clearCustomer}
                                        draft={draft}
                                        onDraft={setDraft}
                                        onPick={setChosen}
                                        lookup={lookup}
                                    />
                                    {customer?.isSystem && <ContactFields value={contact} onChange={setContact} nameLabel={t("quick.contactName")} phoneLabel={t("quick.contactPhone")} hint={t("quick.contactHint")} />}
                                </>
                            ) : (
                                <p className="text-sm text-fg-muted">{t("common.walkIn")}</p>
                            )}
                        </div>
                    </div>

                    {/* Product grid browser */}
                    <ProductGrid onAdd={addLine} lines={lines} money={money} t={t} />
                </div>

                {/* ══ RIGHT: Cart / Order summary ══ */}
                {/* Mobile floating cart button */}
                <div className="fixed bottom-5 right-5 z-50 xl:hidden">
                    <button
                        type="button"
                        onClick={() => setShowCart((x) => !x)}
                        className="relative flex items-center gap-2 rounded-2xl bg-accent px-5 py-3.5 text-sm font-bold text-white shadow-lg shadow-accent/40 active:scale-95 transition-transform"
                    >
                        <ShoppingCart className="size-5" />
                        {t("newSale.total")}
                        {totalItems > 0 && (
                            <span className="absolute -top-2 -right-2 flex size-5 items-center justify-center rounded-full bg-white text-xs font-black text-accent shadow">
                                {totalItems}
                            </span>
                        )}
                    </button>
                </div>

                {/* Cart panel */}
                <div
                    className={cn(
                        "fixed inset-0 z-40 xl:relative xl:inset-auto xl:z-auto xl:block",
                        showCart ? "flex flex-col" : "hidden xl:flex xl:flex-col",
                    )}
                >
                    {/* Mobile backdrop */}
                    <div
                        className="absolute inset-0 bg-black/40 xl:hidden"
                        onClick={() => setShowCart(false)}
                    />
                    <div className="relative ml-auto flex h-full w-full max-w-sm flex-col overflow-hidden bg-elevated xl:max-w-none xl:rounded-2xl xl:border xl:border-line xl:shadow-sm xl:sticky xl:top-20 xl:h-auto">
                        {/* Cart header */}
                        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
                            <div className="flex items-center gap-3">
                                <div className="flex size-8 items-center justify-center rounded-lg bg-accent/10 text-accent">
                                    <ShoppingCart className="size-4" />
                                </div>
                                <h3 className="font-semibold text-fg">{t("newSale.total")}</h3>
                                {totalItems > 0 && (
                                    <span className="rounded-full bg-accent/10 px-2 py-0.5 text-xs font-bold text-accent">
                                        {totalItems}
                                    </span>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowCart(false)}
                                className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-2 xl:hidden"
                            >
                                <X className="size-5" />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto">
                            <div className="space-y-5 p-5">
                                {/* Cart line items */}
                                {!rows.length ? (
                                    <div className="rounded-xl border-2 border-dashed border-line bg-surface/40 py-8">
                                        <EmptyState
                                            compact
                                            icon={ShoppingCart}
                                            title={t("newSale.emptyCart")}
                                            description={t("newSale.emptyCartHint")}
                                        />
                                    </div>
                                ) : (
                                    <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
                                        {rows.map((r) => (
                                            <li key={r.key} className="bg-elevated p-3">
                                                {/* Product name + total + remove */}
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="min-w-0">
                                                        <p className="truncate text-sm font-semibold text-fg">
                                                            {r.product.productName}
                                                        </p>
                                                        <p className="text-xs text-fg-muted">
                                                            {money(priceOf(r.level))} / {r.level.levelName}
                                                        </p>
                                                    </div>
                                                    <div className="flex shrink-0 items-center gap-1">
                                                        <span className="min-w-[4rem] text-right text-sm font-bold text-fg tabular">
                                                            {money(r.lineTotal)}
                                                        </span>
                                                        <IconButton
                                                            icon={Trash2}
                                                            label={t("newSale.remove")}
                                                            size="sm"
                                                            variant="ghost"
                                                            onClick={() =>
                                                                setLines((ls) => ls.filter((l) => l.key !== r.key))
                                                            }
                                                        />
                                                    </div>
                                                </div>

                                                {/* Qty + packaging + discount */}
                                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                                    {/* Packaging selector */}
                                                    {r.product.levels.length > 1 && (
                                                        <Select
                                                            aria-label={tx("Packaging")}
                                                            value={r.levelId}
                                                            onChange={(e) => changePackaging(r.key, e.target.value)}
                                                            className="h-8 w-24! text-xs"
                                                            options={[...r.product.levels]
                                                                .reverse()
                                                                .map((l) => ({ value: l.id, label: l.levelName }))}
                                                        />
                                                    )}

                                                    {/* Qty stepper */}
                                                    <div className="flex items-center gap-1 rounded-lg border border-line bg-surface">
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                update(r.key, {
                                                                    quantity: String(Math.max(1, r.qty - 1)),
                                                                })
                                                            }
                                                            className="flex size-8 items-center justify-center rounded-l-lg text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
                                                        >
                                                            <Minus className="size-3.5" />
                                                        </button>
                                                        <input
                                                            type="number"
                                                            inputMode="numeric"
                                                            min={1}
                                                            step={1}
                                                            value={r.quantity}
                                                            onChange={(e) => update(r.key, { quantity: e.target.value })}
                                                            className="w-10 bg-transparent text-center text-sm font-semibold text-fg outline-none"
                                                            aria-label={t("newSale.quantity")}
                                                        />
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                update(r.key, { quantity: String(r.qty + 1) })
                                                            }
                                                            className="flex size-8 items-center justify-center rounded-r-lg text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
                                                        >
                                                            <Plus className="size-3.5" />
                                                        </button>
                                                    </div>

                                                    {/* Line discount */}
                                                    {can("sales:discount") && (
                                                        <Input
                                                            type="number"
                                                            inputMode="decimal"
                                                            min={0}
                                                            step="0.01"
                                                            placeholder={tx("Discount")}
                                                            value={r.discount}
                                                            onChange={(e) =>
                                                                update(r.key, { discount: e.target.value })
                                                            }
                                                            className="h-8 w-24! text-xs"
                                                            aria-label={tx("Discount")}
                                                        />
                                                    )}
                                                </div>
                                            </li>
                                        ))}
                                    </ul>
                                )}

                                {/* Totals breakdown */}
                                <div className="rounded-xl bg-surface/50 p-4 space-y-2.5">
                                    <SummaryRow label={t("newSale.subtotal")} value={money(subtotal)} />
                                    {can("sales:discount") && (
                                        <div className="flex items-center justify-between gap-3">
                                            <span className="text-sm text-fg-muted">{t("newSale.invoiceDiscount")}</span>
                                            <Input
                                                type="number"
                                                inputMode="decimal"
                                                min={0}
                                                step="0.01"
                                                placeholder={tx("Discount")}
                                                value={invoiceDiscount}
                                                onChange={(e) => setInvoiceDiscount(e.target.value)}
                                                className="h-8 w-24! text-right text-sm"
                                                aria-label={t("newSale.invoiceDiscount")}
                                            />
                                        </div>
                                    )}
                                    <div className="h-px bg-line" />
                                    <SummaryRow label={t("newSale.total")} value={money(total)} strong />
                                    {creditApplied > 0 && (
                                        <SummaryRow
                                            label={t("newSale.creditApplied")}
                                            value={`− ${money(creditApplied)}`}
                                            tone="text-accent-ink"
                                        />
                                    )}
                                </div>

                                {/* Due now */}
                                <div className="rounded-xl border border-accent/20 bg-accent/[0.08] p-4 text-center">
                                    <p className="mb-0.5 text-xs font-semibold uppercase tracking-widest text-accent/70">
                                        {t("newSale.dueNow")}
                                    </p>
                                    <p className="text-3xl font-extrabold tracking-tight text-accent">
                                        {money(dueNow)}
                                    </p>
                                </div>

                                {/* Amount received */}
                                <Field label={t("newSale.amountPaid")}>
                                    <Input
                                        type="number"
                                        inputMode="decimal"
                                        min={0}
                                        step="0.01"
                                        value={receivedTouched ? received : String(dueNow)}
                                        onChange={(e) => {
                                            setReceivedTouched(true);
                                            setReceived(e.target.value);
                                        }}
                                        className="h-12 text-lg font-semibold"
                                    />
                                </Field>

                                {/* Pay shortcuts */}
                                <div className="flex gap-2">
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        className="flex-1"
                                        onClick={() => setReceivedTouched(false)}
                                    >
                                        {t("newSale.payFull")}
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        className="flex-1"
                                        onClick={() => { setReceivedTouched(true); setReceived("0"); }}
                                    >
                                        {t("newSale.payNothing")}
                                    </Button>
                                </div>

                                {/* Payment method */}
                                {paid > 0 && (
                                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
                                        <Field label={t("newSale.paymentMethod")}>
                                            <Select
                                                value={method}
                                                onChange={(e) => setMethod(e.target.value)}
                                                options={settings.paymentMethods.map((m) => ({
                                                    value: m,
                                                    label: t(`methods.${m}`),
                                                }))}
                                            />
                                        </Field>
                                        {method !== "cash" && (
                                            <Field label={t("payment.reference")} optional>
                                                <Input
                                                    value={reference}
                                                    onChange={(e) => setReference(e.target.value)}
                                                    maxLength={80}
                                                />
                                            </Field>
                                        )}
                                    </div>
                                )}

                                {/* Change */}
                                {changeBack > 0 && (
                                    <div className="space-y-2 rounded-xl border border-success/20 bg-success-soft px-4 py-3">
                                        <div className="flex items-center justify-between">
                                            <span className="text-sm font-medium text-success">{keepTheChange ? t("wallet.keepLabel") : t("newSale.change")}</span>
                                            <span className="text-lg font-bold text-success tabular">{money(changeBack)}</span>
                                        </div>
                                        {canKeepChange && (
                                            <label className="flex cursor-pointer items-start gap-2 text-xs text-fg">
                                                <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={keepChange} onChange={(e) => setKeepChange(e.target.checked)} />
                                                <span>{t("wallet.keepChange")}</span>
                                            </label>
                                        )}
                                    </div>
                                )}

                                {/* Remaining / credit */}
                                {remaining > 0 && (
                                    <div
                                        className={cn(
                                            "space-y-3 rounded-xl border p-4",
                                            creditProblem
                                                ? "border-danger/20 bg-danger-soft"
                                                : "border-warning/20 bg-warning-soft/70",
                                        )}
                                    >
                                        <SummaryRow
                                            label={t("newSale.remaining")}
                                            value={money(remaining)}
                                            strong
                                            tone="text-danger"
                                        />
                                        {creditProblem ? (
                                            <p className="text-sm font-medium text-danger">{creditProblem}</p>
                                        ) : (
                                            <Field
                                                label={t("newSale.dueDate")}
                                                hint={
                                                    !dueDate && settings.defaultDueDays
                                                        ? fmt.date(
                                                              new Date(
                                                                  openedAt + settings.defaultDueDays * 86_400_000,
                                                              ),
                                                          )
                                                        : undefined
                                                }
                                            >
                                                <Input
                                                    type="date"
                                                    min={isoDay(0)}
                                                    value={dueDate}
                                                    onChange={(e) => setDueDate(e.target.value)}
                                                />
                                            </Field>
                                        )}
                                    </div>
                                )}

                                {/* Notes */}
                                <Field label={t("common.notes")} optional>
                                    <Input
                                        value={notes}
                                        onChange={(e) => setNotes(e.target.value)}
                                        maxLength={500}
                                    />
                                </Field>

                                {accountWarning && <Alert tone="warning">{accountWarning}</Alert>}
                                {ov.dialog}

                                {/* Complete button */}
                                <Button
                                    size="lg"
                                    fullWidth
                                    loading={saving}
                                    disabled={!rows.some((r) => r.qty > 0) || Boolean(creditProblem)}
                                    onClick={() => complete(true)}
                                >
                                    <CheckCircle2 className="size-5" />
                                    {t("newSale.complete")} · {money(total)}
                                </Button>
                                <Button
                                    variant="secondary"
                                    fullWidth
                                    loading={saving}
                                    disabled={!rows.some((r) => r.qty > 0)}
                                    onClick={() => complete(false)}
                                >
                                    <Clock className="size-4" />
                                    {t("stage.savePending")}
                                </Button>
                                <p className="text-center text-xs text-fg-subtle">{t("stage.savePendingHint")}</p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

/* ─── Summary Row ─────────────────────────────────────────────────────────── */
const SummaryRow = ({ label, value, strong, tone }) => (
    <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-fg-muted">{label}</span>
        <span className={cn("text-sm tabular", strong && "font-semibold text-fg", tone)}>{value}</span>
    </div>
);
