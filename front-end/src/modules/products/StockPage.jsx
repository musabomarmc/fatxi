import { useState } from "react";
import { useParams } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, PackageOpen, RotateCcw, SlidersHorizontal } from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Button, Card, CardBody, CardFooter, CardHeader, ConfirmDialog, EmptyState, ErrorState, Field, Input, Segmented, Select, TabPanel, Tabs, Textarea } from "../../components/ui/index.js";
import { PageSkeleton, QuantityPicker, StockBreakdown } from "./components.jsx";
import { REASONS, isoDay, newIdempotencyKey, operationKind, reasonLabel } from "./shared.js";
import { tx, translated } from "../../i18n/tx.js";

/**
 * Stock operations for one product. Only the operations — and, within each, only the packaging
 * levels (whole vs partial) — the employee is allowed to use are offered. The server enforces the
 * same rules and does all calculations.
 */
const OPS = translated([
    { value: "receive", label: "Receive", icon: ArrowDownLeft, perm: "inventory:receive", verb: "add" },
    { value: "remove", label: "Remove", icon: ArrowUpRight, perm: "inventory:remove", verb: "remove" },
    { value: "adjust", label: "Adjust", icon: SlidersHorizontal, perm: "inventory:adjust", verb: "modify" },
    { value: "return", label: "Return", icon: RotateCcw, perm: "inventory:receive", verb: "add" },
    { value: "open", label: "Open package", icon: PackageOpen, perm: "partial:open", verb: "open" },
]);

export default function StockPage() {
    const { id } = useParams();
    const { can } = useAuth();
    const { data, error, reload } = useApiQuery(`/products/${id}`, { staleMs: 5_000 });
    const p = data?.product;
    useDocumentTitle(p ? tx("Stock · {{v0}}", { v0: p.productName }) : tx("Stock"));

    const levelsFor = (op) => {
        if (!p) return [];
        if (op.value === "open") return p.levels.filter((l) => l.levelOrder > 0);
        return p.levels.filter((l) => can(`${operationKind(p, l.id)}:${op.verb}`));
    };
    const ops = OPS.filter((o) => can(o.perm) && levelsFor(o).length > 0);
    const [tab, setTab] = useState(null);
    const current = tab ?? ops[0]?.value;

    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!p) return <PageSkeleton />;

    return (
        <div>
            <PageHeader eyebrow={p.productName} title={tx("Stock operations")} description={tx("Quantities are whole packages; enter loose items in the base unit. Every operation is recorded under your name.")} />
            {p.isArchived ? (
                <Alert tone="warning" title={tx("This product is in the Recycle Bin")}>
                    {tx("Restore it before changing its stock.")}
                </Alert>
            ) : !ops.length ? (
                <Card>
                    <EmptyState title={tx("No stock permissions")} description={tx("Ask an administrator if you need to add or remove stock.")} />
                </Card>
            ) : (
                <div className="grid gap-6 lg:grid-cols-3">
                    <div className="lg:col-span-2">
                        <Tabs items={ops} value={current} onChange={setTab} idBase="stock" label={tx("Stock operation")} variant="pill" className="mb-4" />
                        <TabPanel idBase="stock" value={current}>
                            <OperationForm key={current} op={OPS.find((o) => o.value === current)} product={p} levels={levelsFor(OPS.find((o) => o.value === current))} onDone={reload} />
                        </TabPanel>
                    </div>
                    <Card className="h-fit">
                        <CardHeader title={tx("Current stock")} />
                        <CardBody>
                            <StockBreakdown product={p} />
                        </CardBody>
                    </Card>
                </div>
            )}
        </div>
    );
}

function OperationForm({ op, product, levels, onDone }) {
    const fmt = useFormat();
    const toast = useToast();
    const [key, setKey] = useState(newIdempotencyKey);
    const [v, setV] = useState({ levelId: levels.length === 1 ? levels[0].id : "", quantity: "1", costMode: "unit", unitCost: "", totalCost: "", expiresAt: "", supplierName: "", referenceNumber: "", notes: "", reasonCode: "", direction: "out" });
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const set = (k) => (e) => setV((s) => ({ ...s, [k]: e?.target ? e.target.value : e }));
    const level = product.levels.find((l) => l.id === v.levelId);
    const goingOut = op.value === "remove" || (op.value === "adjust" && v.direction === "out");
    const goingIn = op.value === "receive" || op.value === "return" || (op.value === "adjust" && v.direction === "in");

    const body = () => {
        const b = { productId: product.id, levelId: v.levelId, quantity: Number(v.quantity), notes: v.notes, idempotencyKey: key };
        if (op.value === "open") return { productId: b.productId, levelId: b.levelId, quantity: b.quantity, notes: b.notes };
        b.referenceNumber = v.referenceNumber;
        if (goingIn) {
            if (v.expiresAt) b.expiresAt = v.expiresAt;
            if (op.value === "receive") {
                b.supplierName = v.supplierName;
                if (v.costMode === "total" && v.totalCost !== "") b.totalCost = v.totalCost;
                if (v.costMode === "unit" && v.unitCost !== "") b.unitCost = v.unitCost;
            } else if (v.unitCost !== "") b.unitCost = v.unitCost;
        }
        if (op.value === "adjust") b.direction = v.direction;
        if (v.reasonCode) b.reasonCode = v.reasonCode;
        return b;
    };

    const submit = async () => {
        setBusy(true);
        setErrors({});
        try {
            const res = await api.post(`/inventory/${op.value}`, body());
            const m = res.movement;
            toast.success(op.value === "open" ? tx("Opened {{v0}} {{v1}}", { v0: m.quantity, v1: m.level.levelName }) : tx("Stock is now {{v0}} {{v1}}", { v0: fmt.number(m.newQuantity), v1: product.baseUnit }));
            invalidate("/products");
            invalidate("/inventory");
            onDone();
            setKey(newIdempotencyKey());
            setV((s) => ({ ...s, quantity: "1", unitCost: "", totalCost: "", notes: "", referenceNumber: "" }));
            setConfirm(false);
        } catch (err) {
            setErrors(err.fields ?? {});
            toast.fromError(err, "Couldn't save");
            setConfirm(false);
        } finally {
            setBusy(false);
        }
    };

    const baseQty = level && Number.isInteger(Number(v.quantity)) ? Number(v.quantity) * level.conversionToBaseUnit : 0;

    return (
        <Card>
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    goingOut ? setConfirm(true) : submit();
                }}
                noValidate
            >
                <CardBody className="space-y-4">
                    {op.value === "adjust" && (
                        <Segmented
                            label={tx("Direction")}
                            value={v.direction}
                            onChange={set("direction")}
                            options={[
                                { value: "out", label: tx("Decrease stock") },
                                { value: "in", label: tx("Increase stock") },
                            ]}
                        />
                    )}
                    {op.value === "open" && <Alert tone="info">{tx("Opening a package doesn't change total stock — it records that packages were broken into smaller units.")}</Alert>}
                    <QuantityPicker product={product} levels={levels} levelId={v.levelId} quantity={v.quantity} onLevel={set("levelId")} onQuantity={set("quantity")} errors={errors} />

                    {goingIn && (
                        <div className="grid gap-3 sm:grid-cols-2">
                            {op.value === "receive" ? (
                                <>
                                    <Field label={tx("Purchase cost")} error={errors.unitCost ?? errors.totalCost} hint={tx("Used for weighted average cost")}>
                                        <div className="flex gap-2">
                                            <div className="w-[9.5rem] shrink-0">
                                                <Select
                                                    aria-label={tx("Cost entry")}
                                                    value={v.costMode}
                                                    onChange={set("costMode")}
                                                    options={[
                                                        { value: "unit", label: tx("Per {{v0}}", { v0: level?.levelName ?? "package" }) },
                                                        { value: "total", label: tx("Total") },
                                                    ]}
                                                />
                                            </div>
                                            <Input type="number" inputMode="decimal" min={0} step="0.0001" value={v.costMode === "unit" ? v.unitCost : v.totalCost} onChange={set(v.costMode === "unit" ? "unitCost" : "totalCost")} aria-label={tx("Cost")} />
                                        </div>
                                    </Field>
                                    <Field label={tx("Supplier")} optional>
                                        <Input value={v.supplierName} onChange={set("supplierName")} maxLength={120} />
                                    </Field>
                                </>
                            ) : (
                                <Field label={tx("Unit cost per {{v0}}", { v0: level?.levelName ?? "package" })} optional hint={tx("Leave empty to use the current average cost")} error={errors.unitCost}>
                                    <Input type="number" inputMode="decimal" min={0} step="0.0001" value={v.unitCost} onChange={set("unitCost")} />
                                </Field>
                            )}
                            <Field label={tx("Expiry date")} optional={!product.tracksExpiry} error={errors.expiresAt}>
                                <Input type="date" min={op.value === "receive" ? isoDay(1) : undefined} value={v.expiresAt} onChange={set("expiresAt")} />
                            </Field>
                        </div>
                    )}

                    {(op.value === "remove" || op.value === "adjust") && (
                        <Field label={tx("Reason")} optional={op.value === "remove"} error={errors.reasonCode} hint={v.reasonCode === "EXPIRED" ? tx("Only expired batches will be used") : tx("Unexpired stock is used first-expired-first-out")}>
                            <Select value={v.reasonCode} onChange={set("reasonCode")} options={[{ value: "", label: op.value === "remove" ? tx("No specific reason") : tx("Choose a reason…") }, ...REASONS]} />
                        </Field>
                    )}

                    <div className="grid gap-3 sm:grid-cols-2">
                        {op.value !== "open" && (
                            <Field label={tx("Reference number")} optional>
                                <Input value={v.referenceNumber} onChange={set("referenceNumber")} maxLength={60} />
                            </Field>
                        )}
                        <Field label={tx("Notes")} optional className={op.value === "open" ? "sm:col-span-2" : undefined}>
                            <Textarea value={v.notes} onChange={set("notes")} maxLength={500} className="min-h-10" />
                        </Field>
                    </div>
                </CardBody>
                <CardFooter>
                    <Button type="submit" loading={busy} disabled={!v.levelId}>
                        {op.value === "open" ? tx("Record opening") : op.value === "adjust" ? tx("Save adjustment") : op.value === "remove" ? tx("Remove stock") : op.value === "return" ? tx("Record return") : tx("Receive stock")}
                    </Button>
                </CardFooter>
            </form>
            <ConfirmDialog
                open={confirm}
                onClose={() => setConfirm(false)}
                onConfirm={submit}
                loading={busy}
                tone="warning"
                title={tx("Confirm stock decrease")}
                description={level && tx("{{v0}} × {{v1}} = {{v2}} {{v3}} will be taken out of stock{{v4}}.", { v0: v.quantity, v1: level.levelName, v2: fmt.number(baseQty), v3: product.baseUnit, v4: v.reasonCode ? ` (${reasonLabel(v.reasonCode)})` : "" })}
                confirmLabel={tx("Confirm")}
            />
        </Card>
    );
}
