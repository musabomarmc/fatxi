import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Calendar, CheckCircle2, Minus, PackagePlus, Plus, ShoppingBag, Trash2, Truck, X } from "lucide-react";
import { api } from "../../lib/api.js";
import { useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Button, ContactFields, EmptyState, Field, IconButton, Input, Select } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { ProductGrid } from "../sales/ProductGrid.jsx";
import { SupplierPicker, refreshAll } from "./components.jsx";
import { PAYMENT_METHODS, isoDay, newIdempotencyKey, r2, useMoney, useT } from "./shared.js";

let lineSeq = 0;
const suggestCost = (product, level) =>
    level.costPrice
        ? String(r2(level.costPrice))
        : product.averageCost
          ? String(r2(product.averageCost * level.conversionToBaseUnit))
          : "";

/** Receive goods from a supplier — beautifully redesigned purchase invoice. */
export default function NewPurchase() {
    const t = useT();
    useDocumentTitle(t("newPurchase.title"));
    const { can } = useAuth();
    const money = useMoney();
    const toast = useToast();
    const navigate = useNavigate();
    const [params] = useSearchParams();

    const [chosen, setChosen] = useState(undefined);
    const preset = params.get("supplier");
    const { data: presetData } = useApiQuery(preset ? `/suppliers/${preset}` : null);
    // Unknown Supplier is the default: selected until the user picks another supplier.
    const { data: unknownData } = useApiQuery(!preset && can("suppliers:view") ? "/suppliers/unknown" : null, { staleMs: 5 * 60_000 });
    const supplier = chosen === undefined ? (preset ? presetData?.supplier ?? null : unknownData?.supplier ?? null) : chosen;

    const [lines, setLines] = useState([]);
    // Opened from a product page ("New arrival"): start with that product in its biggest unit.
    const presetProductId = params.get("product");
    const { data: presetProductData } = useApiQuery(presetProductId ? `/products/${presetProductId}` : null);
    const [seeded, setSeeded] = useState(false);
    const presetProduct = presetProductData?.product;
    if (!seeded && presetProduct?.levels?.length) {
        setSeeded(true);
        const top = presetProduct.levels[presetProduct.levels.length - 1];
        setLines((ls) => (ls.some((l) => l.product.id === presetProduct.id) ? ls : [{ key: ++lineSeq, product: presetProduct, levelId: top.id, quantity: "1", unitCost: suggestCost(presetProduct, top), expiresAt: "" }, ...ls]));
    }
    const [discount, setDiscount] = useState("");
    const [paidInput, setPaidInput] = useState("");
    const [paidTouched, setPaidTouched] = useState(false);
    const [method, setMethod] = useState("cash");
    const [reference, setReference] = useState("");
    const [supplierInvoice, setSupplierInvoice] = useState("");
    const [contact, setContact] = useState({ name: "", phone: "" }); // Unknown Supplier: name/phone for this purchase only
    const [dueDate, setDueDate] = useState("");
    const [notes, setNotes] = useState("");
    const [saving, setSaving] = useState(false);
    const [errors, setErrors] = useState({});
    const [formError, setFormError] = useState(null);
    const [key, setKey] = useState(newIdempotencyKey);

    const rows = lines.map((l) => {
        const level = l.product.levels.find((x) => x.id === l.levelId) ?? l.product.levels[0];
        const qty = Math.max(0, Math.trunc(Number(l.quantity) || 0));
        return { ...l, level, qty, lineTotal: r2((Number(l.unitCost) || 0) * qty) };
    });
    const subtotal = r2(rows.reduce((s, r) => s + r.lineTotal, 0));
    const disc = Math.min(r2(discount), subtotal);
    const total = r2(subtotal - disc);
    const advance = Math.min(supplier?.advance ?? 0, total);
    const dueNow = r2(total - advance);
    const paid = Math.min(paidTouched ? r2(paidInput) : dueNow, dueNow);
    const remaining = r2(dueNow - paid);
    const creditProblem = remaining > 0 && !can("purchases:credit") ? t("newPurchase.noCredit") : null;
    const missingExpiry = rows.some((r) => r.product.tracksExpiry && !r.expiresAt);

    // Same product in the same packaging adds to the existing line (as on New sale).
    const addLine = (product, levelId) =>
        setLines((ls) => {
            const target = String(levelId || product.levels[product.levels.length - 1]?.id);
            const i = ls.findIndex((l) => String(l.product.id) === String(product.id) && String(l.levelId) === target);
            if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, quantity: String((Number(l.quantity) || 0) + 1) } : l));
            const level = product.levels.find((l) => String(l.id) === target);
            return [...ls, { key: ++lineSeq, product, levelId: target, quantity: "1", unitCost: suggestCost(product, level), expiresAt: "" }];
        });
    const update = (k, patch) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
    const changePackaging = (k, levelId) =>
        setLines((ls) => {
            const current = ls.find((l) => l.key === k);
            if (!current) return ls;
            const existing = ls.find((l) => l.key !== k && String(l.product.id) === String(current.product.id) && String(l.levelId) === String(levelId));
            if (existing) {
                const qty = (Number(existing.quantity) || 0) + (Number(current.quantity) || 0);
                return ls.filter((l) => l.key !== k).map((l) => (l.key === existing.key ? { ...l, quantity: String(qty) } : l));
            }
            const level = current.product.levels.find((l) => String(l.id) === String(levelId));
            return ls.map((l) => (l.key === k ? { ...l, levelId: String(levelId), unitCost: suggestCost(current.product, level) } : l));
        });
    const totalItems = rows.reduce((s, r) => s + r.qty, 0);
    const [showCart, setShowCart] = useState(false); // mobile cart toggle

    const save = async () => {
        setSaving(true);
        setErrors({});
        setFormError(null);
        const sent = rows.filter((r) => r.qty > 0);
        try {
            const res = await api.post("/purchases", {
                supplierId: supplier.id,
                items: sent.map((r) => ({
                    productId: r.product.id,
                    levelId: r.level.id,
                    quantity: r.qty,
                    unitCost: r.unitCost || 0,
                    expiresAt: r.expiresAt || undefined,
                })),
                discount: disc || 0,
                amountPaid: paid,
                paymentMethod: method,
                paymentReference: reference,
                supplierInvoice,
                ...(supplier?.isSystem && (contact.name.trim() || contact.phone.trim()) ? { contact: { name: contact.name.trim(), phone: contact.phone.trim() } } : {}),
                dueDate: remaining > 0 ? dueDate || undefined : undefined,
                notes,
                idempotencyKey: key,
            });
            refreshAll();
            toast.success(t("newPurchase.done"), `${res.purchase.purchaseNumber} · ${money(res.purchase.total)}`);
            setKey(newIdempotencyKey());
            navigate(`/purchases/${res.purchase.id}`, { state: { justSaved: true } });
        } catch (err) {
            const fields = err.fields ?? {};
            const mapped = {};
            for (const [k, v] of Object.entries(fields)) {
                const m = k.match(/^items\.(\d+)\.(\w+)$/);
                if (m && sent[Number(m[1])]) mapped[`${sent[Number(m[1])].key}.${m[2]}`] = v;
            }
            setErrors(mapped);
            setFormError(err.message);
            setShowCart(true);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="min-h-screen">
            <PageHeader eyebrow={t("suppliers.title")} title={t("newPurchase.title")} description={t("newPurchase.subtitle")} />

            {/* ── Same layout as New sale: left = supplier + product grid, right = cart ── */}
            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
                {/* ══ LEFT ══ */}
                <div className="space-y-4">
                    {/* Supplier bar */}
                    <div className="relative z-20 rounded-2xl border border-line bg-elevated shadow-sm">
                        <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
                            <div className="flex size-7 items-center justify-center rounded-lg bg-accent/10 text-accent">
                                <Truck className="size-4" />
                            </div>
                            <h3 className="text-sm font-semibold text-fg">{t("picker.label")}</h3>
                        </div>
                        <div className="grid gap-3 p-4">
                            <div>
                                <SupplierPicker value={supplier} onChange={setChosen} />
                                {supplier?.isSystem && <ContactFields value={contact} onChange={setContact} nameLabel={t("picker.contactName")} phoneLabel={t("picker.contactPhone")} hint={t("picker.contactHint")} />}
                            </div>
                            <Input value={supplierInvoice} onChange={(e) => setSupplierInvoice(e.target.value)} maxLength={60} placeholder={t("newPurchase.supplierInvoice")} aria-label={t("newPurchase.supplierInvoice")} className="font-mono text-sm" />
                        </div>
                    </div>

                    {/* Product grid browser (shared with New sale) — shows the cost, and lets out-of-stock products in */}
                    <ProductGrid onAdd={addLine} lines={lines} money={money} t={t} title={t("newPurchase.addProducts")} searchPlaceholder={t("newPurchase.productSearch")} priceOf={(p, l) => Number(suggestCost(p, l)) || 0} allowOut />
                </div>

                {/* ══ RIGHT: Cart ══ */}
                {/* Mobile floating cart button */}
                <div className="fixed right-5 bottom-5 z-50 xl:hidden">
                    <button type="button" onClick={() => setShowCart((x) => !x)} className="relative flex items-center gap-2 rounded-2xl bg-accent px-5 py-3.5 text-sm font-bold text-white shadow-lg shadow-accent/40 transition-transform active:scale-95">
                        <ShoppingBag className="size-5" />
                        {t("newPurchase.total")}
                        {totalItems > 0 && <span className="absolute -top-2 -right-2 flex size-5 items-center justify-center rounded-full bg-white text-xs font-black text-accent shadow">{totalItems}</span>}
                    </button>
                </div>

                <div className={cn("fixed inset-0 z-40 xl:relative xl:inset-auto xl:z-auto xl:block", showCart ? "flex flex-col" : "hidden xl:flex xl:flex-col")}>
                    <div className="absolute inset-0 bg-black/40 xl:hidden" onClick={() => setShowCart(false)} />
                    <div className="relative ml-auto flex h-full w-full max-w-sm flex-col overflow-hidden bg-elevated xl:sticky xl:top-20 xl:h-auto xl:max-w-none xl:rounded-2xl xl:border xl:border-line xl:shadow-sm">
                        {/* Cart header */}
                        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
                            <div className="flex items-center gap-3">
                                <div className="flex size-8 items-center justify-center rounded-lg bg-accent/10 text-accent">
                                    <ShoppingBag className="size-4" />
                                </div>
                                <h3 className="font-semibold text-fg">{t("newPurchase.total")}</h3>
                                {totalItems > 0 && <span className="rounded-full bg-accent/10 px-2 py-0.5 text-xs font-bold text-accent">{totalItems}</span>}
                            </div>
                            <button type="button" onClick={() => setShowCart(false)} className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-2 xl:hidden">
                                <X className="size-5" />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto">
                            <div className="space-y-5 p-5">
                                {formError && <Alert tone="danger">{formError}</Alert>}

                                {/* Cart lines */}
                                {!rows.length ? (
                                    <div className="rounded-xl border-2 border-dashed border-line bg-surface/40 py-8">
                                        <EmptyState compact icon={PackagePlus} title={t("newPurchase.empty")} description={t("newPurchase.emptyHint")} />
                                    </div>
                                ) : (
                                    <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
                                        {rows.map((r) => (
                                            <li key={r.key} className="bg-elevated p-3">
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="min-w-0">
                                                        <p className="truncate text-sm font-semibold text-fg">{r.product.productName}</p>
                                                        <p className="text-xs text-fg-muted">
                                                            {money(Number(r.unitCost) || 0)} / {r.level.levelName}
                                                            {r.product.averageCost ? <span className="text-fg-subtle"> · {t("newPurchase.avgShort")} {money(r.product.averageCost * r.level.conversionToBaseUnit)}</span> : null}
                                                        </p>
                                                    </div>
                                                    <div className="flex shrink-0 items-center gap-1">
                                                        <span className="min-w-[4rem] text-right text-sm font-bold text-fg tabular">{money(r.lineTotal)}</span>
                                                        <IconButton icon={Trash2} label={t("newPurchase.remove")} size="sm" variant="ghost" onClick={() => setLines((ls) => ls.filter((l) => l.key !== r.key))} />
                                                    </div>
                                                </div>

                                                {/* Packaging + qty stepper + cost */}
                                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                                    {r.product.levels.length > 1 && (
                                                        <Select aria-label={t("newPurchase.packaging")} value={r.levelId} onChange={(e) => changePackaging(r.key, e.target.value)} className="h-8 w-24! text-xs" options={[...r.product.levels].reverse().map((l) => ({ value: l.id, label: l.levelName }))} />
                                                    )}
                                                    <div className="flex items-center gap-1 rounded-lg border border-line bg-surface">
                                                        <button type="button" onClick={() => update(r.key, { quantity: String(Math.max(1, r.qty - 1)) })} className="flex size-8 items-center justify-center rounded-l-lg text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg">
                                                            <Minus className="size-3.5" />
                                                        </button>
                                                        <input type="number" inputMode="numeric" min={1} step={1} value={r.quantity} onChange={(e) => update(r.key, { quantity: e.target.value })} className="w-10 bg-transparent text-center text-sm font-semibold text-fg outline-none" aria-label={t("newPurchase.quantity")} />
                                                        <button type="button" onClick={() => update(r.key, { quantity: String(r.qty + 1) })} className="flex size-8 items-center justify-center rounded-r-lg text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg">
                                                            <Plus className="size-3.5" />
                                                        </button>
                                                    </div>
                                                    <Input type="number" inputMode="decimal" min={0} step="0.01" placeholder={t("newPurchase.unitCost", { unit: r.level.levelName })} title={t("newPurchase.unitCost", { unit: r.level.levelName })} value={r.unitCost} onChange={(e) => update(r.key, { unitCost: e.target.value })} className="h-8 w-24! text-xs" aria-label={t("newPurchase.unitCost", { unit: r.level.levelName })} />
                                                </div>
                                                {errors[`${r.key}.unitCost`] && <p className="mt-1 text-xs text-danger">{errors[`${r.key}.unitCost`]}</p>}
                                                {errors[`${r.key}.quantity`] && <p className="mt-1 text-xs text-danger">{errors[`${r.key}.quantity`]}</p>}

                                                {/* Expiry date (products that track expiry) */}
                                                {r.product.tracksExpiry && (
                                                    <div className="mt-2 flex flex-wrap items-center gap-2">
                                                        <span className={cn("flex items-center gap-1 text-xs", r.expiresAt ? "text-fg-muted" : "font-medium text-warning")}>
                                                            <Calendar className="size-3.5" aria-hidden />
                                                            {t("newPurchase.expiry")}
                                                        </span>
                                                        <Input type="date" min={isoDay(1)} value={r.expiresAt} onChange={(e) => update(r.key, { expiresAt: e.target.value })} className={cn("h-8 w-40! text-xs", !r.expiresAt && "border-warning/60")} aria-label={t("newPurchase.expiry")} />
                                                        {errors[`${r.key}.expiresAt`] && <span className="text-xs text-danger">{errors[`${r.key}.expiresAt`]}</span>}
                                                    </div>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                )}

                                {/* Totals */}
                                <div className="space-y-2.5 rounded-xl bg-surface/50 p-4">
                                    <SummaryRow label={t("newPurchase.subtotal")} value={money(subtotal)} />
                                    <div className="flex items-center justify-between gap-3">
                                        <span className="text-sm text-fg-muted">{t("newPurchase.discount")}</span>
                                        <Input type="number" inputMode="decimal" min={0} step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} className="h-8 w-24! text-right text-sm" aria-label={t("newPurchase.discount")} />
                                    </div>
                                    <div className="h-px bg-line" />
                                    <SummaryRow label={t("newPurchase.total")} value={money(total)} strong />
                                    {advance > 0 && <SummaryRow label={t("newPurchase.advanceUsed")} value={`− ${money(advance)}`} tone="text-accent-ink" />}
                                </div>

                                {/* To pay now */}
                                <div className="rounded-xl border border-accent/20 bg-accent/[0.08] p-4 text-center">
                                    <p className="mb-0.5 text-xs font-semibold tracking-widest text-accent/70 uppercase">{t("newPurchase.dueNow")}</p>
                                    <p className="text-3xl font-extrabold tracking-tight text-accent">{money(dueNow)}</p>
                                </div>

                                <Field label={t("newPurchase.paidNow")}>
                                    <Input
                                        type="number"
                                        inputMode="decimal"
                                        min={0}
                                        step="0.01"
                                        value={paidTouched ? paidInput : String(dueNow)}
                                        onChange={(e) => {
                                            setPaidTouched(true);
                                            setPaidInput(e.target.value);
                                        }}
                                        className="h-12 text-lg font-semibold"
                                    />
                                </Field>
                                <div className="flex gap-2">
                                    <Button size="sm" variant="secondary" className="flex-1" onClick={() => setPaidTouched(false)}>
                                        {t("newPurchase.payFull")}
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        className="flex-1"
                                        onClick={() => {
                                            setPaidTouched(true);
                                            setPaidInput("0");
                                        }}
                                    >
                                        {t("newPurchase.payNothing")}
                                    </Button>
                                </div>

                                {paid > 0 && (
                                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
                                        <Field label={t("pay.method")}>
                                            <Select value={method} onChange={(e) => setMethod(e.target.value)} options={PAYMENT_METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
                                        </Field>
                                        {method !== "cash" && (
                                            <Field label={t("pay.reference")} optional>
                                                <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />
                                            </Field>
                                        )}
                                    </div>
                                )}

                                {remaining > 0 && (
                                    <div className={cn("space-y-3 rounded-xl border p-4", creditProblem ? "border-danger/20 bg-danger-soft" : "border-warning/20 bg-warning-soft/70")}>
                                        <SummaryRow label={t("newPurchase.owedToSupplier")} value={money(remaining)} strong tone="text-danger" />
                                        {creditProblem ? (
                                            <p className="text-sm font-medium text-danger">{creditProblem}</p>
                                        ) : (
                                            <Field label={t("common.dueDate")} optional>
                                                <Input type="date" min={isoDay(0)} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                                            </Field>
                                        )}
                                    </div>
                                )}

                                <Field label={t("common.notes")} optional>
                                    <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
                                </Field>

                                {missingExpiry && <Alert tone="warning">{t("newPurchase.expiryNeeded")}</Alert>}

                                <Button size="lg" fullWidth loading={saving} disabled={!supplier || !rows.some((r) => r.qty > 0) || Boolean(creditProblem) || missingExpiry} onClick={save}>
                                    <CheckCircle2 className="size-5" />
                                    {t("newPurchase.save")} · {money(total)}
                                </Button>
                                {!supplier && <p className="text-center text-xs text-fg-subtle">{t("newPurchase.chooseSupplier")}</p>}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

/* ─── Summary row helper ───────────────────────────────────────────────────── */
const SummaryRow = ({ label, value, strong, tone }) => (
    <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-fg-muted">{label}</span>
        <span className={cn("text-sm tabular", strong && "font-semibold text-fg", tone)}>{value}</span>
    </div>
);
