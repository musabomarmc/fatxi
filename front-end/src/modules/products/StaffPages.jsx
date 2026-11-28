import { useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import {
    Alert,
    Button,
    Card,
    CardBody,
    CardFooter,
    CardHeader,
    Dialog,
    Field,
    Input,
    Select,
} from "../../components/ui/index.js";
import { tx } from "../../i18n/tx.js";

/* Employees & permissions (Admin) ────────────────────────────────────────────────────── */

// Redesigned page (team overview, switches per permission, default "every employee permission").
export { StaffPermissionsPage } from "./StaffPermissions.jsx";

/* Employee activity (Admin) ─ overview + timeline */
export { StaffActivityPage } from "./StaffActivity.jsx";

/* Product settings & categories (Admin / category managers) ──────────────────────────── */

export function ProductSettingsPage() {
    useDocumentTitle(tx("Product settings"));
    const { can } = useAuth();
    const toast = useToast();
    const { data: meta, reload: reloadMeta } = useApiQuery("/products/meta");
    const { data: cats, reload } = useApiQuery("/product-categories");
    const [deleting, setDeleting] = useState(null);
    const [days, setDays] = useState(null); // null = not edited yet → show the saved value
    const [name, setName] = useState("");
    const [busy, setBusy] = useState(false);
    const daysValue = days ?? (meta ? String(meta.expiryWarningDays) : "");

    const run = async (fn, msg) => {
        setBusy(true);
        try {
            await fn();
            toast.success(msg);
            return true;
        } catch (err) {
            toast.fromError(err, "That didn't work");
            return false;
        } finally {
            setBusy(false);
        }
    };

    return (
        <div>
            <PageHeader eyebrow={tx("Products & inventory")} title={tx("Settings")} description={meta ? tx("Currency: {{v0}} ({{v1}} decimals) — set on the server.", { v0: meta.currency, v1: meta.priceDecimals }) : undefined} />
            <div className="grid gap-6 lg:grid-cols-2">
                {can("products:settings") && (
                    <Card className="h-fit">
                        <CardHeader title={tx("Expiry warnings")} description={tx("How early batches are flagged as approaching expiry.")} />
                        <CardBody>
                            <Field label={tx("Warning period (days)")}>
                                <Input type="number" min={1} max={365} value={daysValue} onChange={(e) => setDays(e.target.value)} />
                            </Field>
                        </CardBody>
                        <CardFooter>
                            <Button
                                loading={busy}
                                onClick={() =>
                                    run(async () => {
                                        await api.put("/products/settings", { expiryWarningDays: Number(daysValue) });
                                        await reloadMeta();
                                        setDays(null);
                                        invalidate("/products");
                                        invalidate("/inventory");
                                    }, "Saved")
                                }
                            >
                                {tx("Save")}
                            </Button>
                        </CardFooter>
                    </Card>
                )}
                {deleting && (
                    <DeleteCategoryDialog
                        category={deleting}
                        others={(cats?.items ?? []).filter((x) => x.id !== deleting.id)}
                        onClose={() => setDeleting(null)}
                        onDone={() => {
                            setDeleting(null);
                            reload();
                            invalidate("/products");
                        }}
                    />
                )}
                {can("categories:manage") && (
                    <Card>
                        <CardHeader
                            title={tx("Categories")}
                            action={
                                <Button size="sm" variant="ghost" leftIcon={Trash2} to="/products/recycle-bin?tab=categories">
                                    {tx("Recycle Bin")}
                                </Button>
                            }
                        />
                        <CardBody className="space-y-4">
                            <form
                                className="flex gap-2"
                                onSubmit={async (e) => {
                                    e.preventDefault();
                                    if (await run(() => api.post("/product-categories", { name }), "Category created")) {
                                        setName("");
                                        reload();
                                    }
                                }}
                            >
                                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tx("New category")} aria-label={tx("New category name")} maxLength={60} />
                                <Button type="submit" variant="secondary" disabled={name.trim().length < 2}>
                                    {tx("Add")}
                                </Button>
                            </form>
                            <ul className="divide-y divide-line rounded-xl border border-line">
                                {(cats?.items ?? []).map((c) => (
                                    <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                                        <span className="min-w-0 truncate">
                                            {c.name} <span className="text-fg-subtle">· {tx("{{count}} products", { count: c.productCount })}</span>
                                        </span>
                                        <Button size="sm" variant="ghost" leftIcon={Trash2} className="text-danger hover:bg-danger-soft" onClick={() => setDeleting(c)}>
                                            {tx("Delete")}
                                        </Button>
                                    </li>
                                ))}
                                {!cats?.items?.length && <li className="px-4 py-6 text-center text-sm text-fg-muted">{tx("No categories yet")}</li>}
                            </ul>
                        </CardBody>
                    </Card>
                )}
            </div>
        </div>
    );
}

/**
 * Delete a category = move it to the Recycle Bin. Every product needs a category, so when products are
 * still in it, choose where they go — they are moved in the same step.
 */
function DeleteCategoryDialog({ category: c, others, onClose, onDone }) {
    const toast = useToast();
    const [moveTo, setMoveTo] = useState("");
    const [typed, setTyped] = useState("");
    const [loading, setLoading] = useState(false);
    const [problem, setProblem] = useState(null);
    const needsMove = c.productCount > 0;
    return (
        <Dialog
            open
            onClose={onClose}
            icon={Trash2}
            tone="danger"
            title={tx("Delete “{{v0}}”?", { v0: c.name })}
            description={tx("The category moves to the Recycle Bin. You can restore it from there at any time.")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button
                        variant="danger"
                        leftIcon={Trash2}
                        loading={loading}
                        disabled={(needsMove && !moveTo) || typed.trim() !== "DELETE"}
                        onClick={async () => {
                            setLoading(true);
                            setProblem(null);
                            try {
                                const res = await api.post(`/product-categories/${c.id}/delete`, { moveTo, confirmText: "DELETE" });
                                toast.success(tx("Moved to the Recycle Bin"), res.movedProducts ? tx("{{count}} products moved to “{{v0}}”", { count: res.movedProducts, v0: res.movedTo.name }) : c.name);
                                onDone();
                            } catch (err) {
                                setProblem(err.message);
                            } finally {
                                setLoading(false);
                            }
                        }}
                    >
                        {tx("Move to Recycle Bin")}
                    </Button>
                </>
            }
        >
            {problem && (
                <Alert tone="danger" className="mb-3">
                    {problem}
                </Alert>
            )}
            {needsMove ? (
                others.length ? (
                    <Field label={tx("Move its {{count}} products to", { count: c.productCount })} hint={tx("Every product needs a category, so they move before the category is deleted.")}>
                        <Select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} options={[{ value: "", label: tx("Choose a category…") }, ...others.map((o) => ({ value: o.id, label: o.name }))]} />
                    </Field>
                ) : (
                    <Alert tone="warning">{tx("Its products need another category first. Add a new category, then delete this one.")}</Alert>
                )
            ) : (
                <p className="text-sm text-fg-muted">{tx("No products are in this category.")}</p>
            )}
            <Field
                className="mt-4"
                label={
                    <span>
                        {tx("To confirm, type")} <code className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[13px] font-bold text-danger">DELETE</code>
                    </span>
                }
            >
                <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} placeholder="DELETE" className="font-mono" />
            </Field>
        </Dialog>
    );
}
