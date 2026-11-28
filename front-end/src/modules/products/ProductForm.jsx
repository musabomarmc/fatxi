import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertTriangle, Copy, PackagePlus, Plus } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Button, Card, CardBody, CardHeader, Dialog, ErrorState, Field, Input, Select, SettingRow, Switch, Textarea } from "../../components/ui/index.js";
import { ImagePicker, PackagingEditor, PageSkeleton } from "./components.jsx";
import { cost4, derivedCosts, isoDay, levelRowsFrom, levelsPayload, newIdempotencyKey, newLevelRow, useMoney } from "./shared.js";
import { tx } from "../../i18n/tx.js";
import { SupplierPicker } from "../purchases/components.jsx";

const uploadImage = (path, file) => {
    const form = new FormData();
    form.append("file", file);
    return api.post(path, form);
};

/** Create (/products/new) and edit (/products/:id/edit). */
export default function ProductForm({ mode = "create" }) {
    const { id } = useParams();
    const { data, error, reload } = useApiQuery(mode === "edit" ? `/products/${id}` : null);
    if (mode === "edit") {
        if (error && !data) return <ErrorState error={error} onRetry={reload} />;
        if (!data) return <PageSkeleton />;
        return <Form key={data.product.id + data.product.version} mode="edit" product={data.product} />;
    }
    return <Form mode="create" />;
}

function Form({ mode, product }) {
    const editing = mode === "edit";
    useDocumentTitle(editing ? tx("Edit {{v0}}", { v0: product.productName }) : tx("New product"));
    const { can } = useAuth();
    const toast = useToast();
    const navigate = useNavigate();
    const { data: cats, reload: reloadCats } = useApiQuery("/product-categories");

    const [values, setValues] = useState(() => ({
        productName: product?.productName ?? "",
        keywords: (product?.keywords ?? []).join(", "),
        categoryId: product?.category?.id ?? "",
        description: product?.description ?? "",
        minimumStockQuantity: String(product?.minimumStockQuantity ?? 0),
        tracksExpiry: product?.tracksExpiry ?? true,
    }));
    const [rows, setRows] = useState(() => (product ? levelRowsFrom(product.levels) : [newLevelRow({ levelName: "Piece", ...(can("prices:cost") || can("inventory:view-cost") ? {} : { costPrice: undefined }) })]));
    const [errors, setErrors] = useState({});
    const [saving, setSaving] = useState(false);
    const [duplicate, setDuplicate] = useState(null); // { exact, similar }
    const [similarPrompt, setSimilarPrompt] = useState(null);
    const [impact, setImpact] = useState(null);
    const [newCategory, setNewCategory] = useState(null);
    const [productImage, setProductImage] = useState({ file: null, preview: null });
    // Current stock: typed per packaging level (rows[i].stockQty), received when the product is saved.
    const [opening, setOpening] = useState({ expiresAt: "", supplierName: "", supplier: undefined, referenceNumber: "" }); // undefined = Unknown Supplier (default)
    const [openingErrors, setOpeningErrors] = useState({});

    const set = (k) => (e) => setValues((v) => ({ ...v, [k]: e?.target ? e.target.value : e }));
    const general = editing ? can("products:edit") : can("products:create");
    const perms = {
        packaging: editing ? can("packaging:manage") : true,
        barcodes: can("barcodes:manage"),
        wholesale: can("prices:wholesale"),
        cost: can("prices:cost"),
        costVisible: can("prices:cost") || can("inventory:view-cost"),
        images: can("products:images"),
    };
    // Stock can be entered only by people who may receive stock and see/set its cost.
    const canOpeningStock = !editing && can("inventory:receive") && (can("whole:add") || can("partial:add")) && perms.costVisible;
    const stockRows = rows.map((r, i) => ({ r, i, qty: Number(r.stockQty) })).filter((x) => canOpeningStock && String(x.r.stockQty ?? "").trim() !== "" && x.qty !== 0);
    const hasStock = stockRows.length > 0;
    /** Loose base units are "partial" stock when bigger packaging exists; everything else is "whole". */
    const canStockAt = (i) => canOpeningStock && can(i === 0 && rows.length > 1 ? "partial:add" : "whole:add");

    /** Check the current stock before anything is saved, so nothing is half-created. */
    const validateOpening = () => {
        const e = {};
        const { costs } = derivedCosts(rows);
        for (const { i, qty } of stockRows) {
            if (!Number.isInteger(qty) || qty < 0) e[`levels.${i}.stockQty`] = tx("Enter a whole number");
            if (qty > 0 && !(costs[i] > 0)) e[`levels.${rows.length - 1}.costPrice`] = tx("Enter the cost price to add stock");
        }
        if (hasStock && values.tracksExpiry && !opening.expiresAt) e.expiresAt = tx("Enter the expiry date (or turn off expiry tracking)");
        if (hasStock && opening.expiresAt && opening.expiresAt < isoDay(1)) e.expiresAt = tx("The expiry date must be in the future");
        setOpeningErrors(e);
        return Object.keys(e).length === 0;
    };

    /** After the product is saved: upload picked images and record the current stock. Returns problems. */
    const afterSave = async (saved) => {
        const problems = [];
        const levels = [...saved.levels].sort((a, b) => a.levelOrder - b.levelOrder); // same order as `rows`
        if (perms.images) {
            if (productImage.file) await uploadImage(`/products/${saved.id}/image`, productImage.file).catch((err) => problems.push(`Product image: ${err.message}`));
            for (const [i, r] of rows.entries()) {
                if (r.imageFile && levels[i]) await uploadImage(`/products/${saved.id}/levels/${levels[i].id}/image`, r.imageFile).catch((err) => problems.push(`${r.levelName} image: ${err.message}`));
            }
        }
        if (!editing) {
            const { costs } = derivedCosts(rows);
            for (const { r, i, qty } of stockRows) {
                if (!(qty > 0)) continue;
                const body = {
                    productId: saved.id,
                    levelId: levels[i]?.id,
                    quantity: qty,
                    unitCost: cost4(costs[i]),
                    ...(opening.expiresAt ? { expiresAt: opening.expiresAt } : {}),
                    ...(opening.supplier ? { supplierId: opening.supplier.id } : { supplierName: opening.supplierName }),
                    referenceNumber: opening.referenceNumber,
                    notes: "Opening stock",
                    idempotencyKey: newIdempotencyKey(),
                };
                await api.post("/inventory/receive", body).catch((err) => problems.push(`${r.levelName}: ${err.message}`));
            }
        }
        return problems;
    };

    const checkName = async () => {
        const name = values.productName.trim();
        if (name.length < 2 || (editing && name === product.productName)) return setDuplicate(null);
        try {
            const res = await api.get(`/products/duplicate-check${qs({ name, excludeId: product?.id })}`);
            setDuplicate(res.exact || res.similar.length ? res : null);
        } catch {
            setDuplicate(null);
        }
    };

    const payload = (extra = {}) => ({
        productName: values.productName,
        keywords: values.keywords.split(",").map((k) => k.trim()).filter(Boolean),
        categoryId: values.categoryId || null,
        description: values.description,
        minimumStockQuantity: Number(values.minimumStockQuantity || 0),
        tracksExpiry: values.tracksExpiry,
        levels: levelsPayload(rows),
        ...(editing ? { version: product.version } : {}),
        ...extra,
    });

    const save = async (extra = {}) => {
        if (!values.categoryId) {
            setErrors((e) => ({ ...e, categoryId: tx("Choose a category") }));
            toast.error(tx("Choose a category"), tx("Every product belongs to a category."));
            return;
        }
        if (!validateOpening()) {
            toast.error(tx("Check the current stock"), tx("Fix the highlighted fields."));
            return;
        }
        setSaving(true);
        setErrors({});
        try {
            const res = editing ? await api.patch(`/products/${product.id}`, payload(extra)) : await api.post("/products", payload(extra));
            const problems = await afterSave(res.product);
            invalidate("/products");
            invalidate("/inventory");
            if (problems.length) toast.error(editing ? tx("Product updated, with problems") : tx("Product created, with problems"), problems.join(" · "));
            else toast.success(editing ? tx("Product updated") : hasStock ? tx("Product created with opening stock") : tx("Product created"));
            navigate(`/products/${res.product.id}`);
        } catch (err) {
            if (err.code === "SIMILAR_PRODUCTS") setSimilarPrompt(err.details.similar);
            else if (err.code === "CONFIRMATION_REQUIRED") setImpact(err.details.impact);
            else if (err.code === "DUPLICATE_PRODUCT") {
                setDuplicate({ exact: err.details.existing, similar: [] });
                setErrors(err.fields);
            } else {
                setErrors(err.fields ?? {});
                toast.fromError(err, "Couldn't save the product");
            }
        } finally {
            setSaving(false);
        }
    };

    const createCategory = async () => {
        try {
            const res = await api.post("/product-categories", { name: newCategory });
            await reloadCats();
            setValues((v) => ({ ...v, categoryId: res.category.id }));
            setNewCategory(null);
        } catch (err) {
            toast.fromError(err, "Couldn't create the category");
        }
    };

    return (
        <div>
            <PageHeader eyebrow={tx("Products & inventory")} title={editing ? tx("Edit {{v0}}", { v0: product.productName }) : tx("New product")} description={editing ? tx("Changes are recorded in the product's activity. Stock history is never rewritten.") : tx("Add the product, its packaging from the biggest down to the smallest unit you sell, and the stock you already have.")} />
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    save();
                }}
                className="space-y-6"
                noValidate
            >
                <Card>
                    <CardHeader title={tx("General information")} />
                    <CardBody className="grid gap-4 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                            <p className="mb-2 text-sm font-medium text-fg">{tx("Product image")}</p>
                            <ImagePicker
                                size="lg"
                                label={tx("Product image")}
                                src={productImage.preview || product?.imageUrl}
                                disabled={!perms.images}
                                onError={(m) => toast.error(tx("Image not accepted"), m)}
                                onPick={(file, preview) => setProductImage({ file, preview })}
                                onClear={productImage.file ? () => setProductImage({ file: null, preview: null }) : undefined}
                            />
                        </div>
                        <Field label={tx("Product name")} error={errors.productName} className="sm:col-span-2">
                            <Input value={values.productName} onChange={set("productName")} onBlur={checkName} disabled={!general} maxLength={120} required />
                        </Field>
                        {duplicate && (
                            <div className="sm:col-span-2">
                                <DuplicateNotice duplicate={duplicate} />
                            </div>
                        )}
                        <Field label={tx("Category")} error={errors.categoryId} labelAction={can("categories:manage") && newCategory === null && <Button variant="link" size="sm" onClick={() => setNewCategory("")}>{tx("New category")}</Button>}>
                            {newCategory === null ? (
                                <Select value={values.categoryId} onChange={set("categoryId")} disabled={!general} options={[{ value: "", label: tx("Choose a category…") }, ...(cats?.items ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
                            ) : (
                                <div className="flex gap-2">
                                    <Input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder={tx("Category name")} autoFocus maxLength={60} />
                                    <Button variant="secondary" onClick={createCategory} disabled={newCategory.trim().length < 2}>
                                        {tx("Add")}
                                    </Button>
                                    <Button variant="ghost" onClick={() => setNewCategory(null)}>
                                        {tx("Cancel")}
                                    </Button>
                                </div>
                            )}
                        </Field>
                        <Field label={tx("Keywords")} optional hint={tx("Comma-separated search tags")} error={errors.keywords}>
                            <Input value={values.keywords} onChange={set("keywords")} disabled={!general} placeholder={tx("juice, drink, mango")} />
                        </Field>
                        <Field label={tx("Description")} optional className="sm:col-span-2" error={errors.description}>
                            <Textarea value={values.description} onChange={set("description")} disabled={!general} maxLength={2000} />
                        </Field>
                        <Field label={tx("Minimum stock ({{v0}})", { v0: rows[0]?.levelName || "base unit" })} hint={tx("Low-stock alert below this quantity. 0 turns alerts off.")} error={errors.minimumStockQuantity}>
                            <Input type="number" inputMode="numeric" min={0} step={1} value={values.minimumStockQuantity} onChange={set("minimumStockQuantity")} disabled={!can("products:min-stock")} />
                        </Field>
                        <div className="flex items-end">
                            <SettingRow title={tx("Track expiry dates")} description={tx("Every delivery must record its expiry date")} className="w-full">
                                <Switch checked={values.tracksExpiry} onChange={(v) => setValues((s) => ({ ...s, tracksExpiry: v }))} disabled={!general} label={tx("Track expiry dates")} />
                            </SettingRow>
                        </div>
                    </CardBody>
                </Card>

                <Card>
                    <CardHeader
                        title={tx("Packaging & prices")}
                        description={tx("List the packaging from the biggest (e.g. Carton) down to the smallest unit you sell (e.g. Piece). Each one has its own price, cost price and image.")}
                    />
                    <CardBody>
                        {editing && product.stock?.quantity > 0 && perms.packaging && (
                            <Alert tone="warning" className="mb-4" title={tx("This product has stock")}>
                                {tx("Changing conversion factors or removing levels changes how existing stock is displayed. You'll be asked to confirm. Past movements keep their original factors.")}
                            </Alert>
                        )}
                        <PackagingEditor rows={rows} onChange={setRows} errors={{ ...errors, ...openingErrors }} can={{ ...perms, stockAt: canOpeningStock ? canStockAt : null }} baseLocked={editing && Boolean(product.stock?.quantity)} costLocked={editing && (Number(product.averageCost) > 0 || Boolean(product.stock?.quantity))} onImageError={(m) => toast.error(tx("Image not accepted"), m)} />
                    </CardBody>
                </Card>

                {hasStock && <StockDetails rows={rows} stockRows={stockRows} opening={opening} setOpening={setOpening} errors={openingErrors} tracksExpiry={values.tracksExpiry} />}

                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button variant="secondary" onClick={() => navigate(-1)}>
                        {tx("Cancel")}
                    </Button>
                    <Button type="submit" size="lg" loading={saving}>
                        {editing ? tx("Save changes") : hasStock ? tx("Create product & add stock") : tx("Create product")}
                    </Button>
                </div>
            </form>

            <Dialog
                open={Boolean(similarPrompt)}
                onClose={() => setSimilarPrompt(null)}
                icon={Copy}
                tone="warning"
                title={tx("Similar products already exist")}
                description={tx("To avoid duplicates, open the existing product and add stock there. Create a new product only if it's genuinely different.")}
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setSimilarPrompt(null)}>
                            {tx("Go back")}
                        </Button>
                        <Button
                            onClick={() => {
                                setSimilarPrompt(null);
                                save({ confirmSimilar: true });
                            }}
                        >
                            {tx("Create anyway")}
                        </Button>
                    </>
                }
            >
                <ProductLinks items={similarPrompt ?? []} />
            </Dialog>

            <Dialog
                open={Boolean(impact)}
                onClose={() => setImpact(null)}
                icon={AlertTriangle}
                tone="warning"
                size="lg"
                title={tx("Confirm packaging change")}
                description={impact?.note}
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setImpact(null)}>
                            {tx("Cancel")}
                        </Button>
                        <Button
                            onClick={() => {
                                setImpact(null);
                                save({ confirmPackagingChange: true });
                            }}
                        >
                            {tx("Confirm change")}
                        </Button>
                    </>
                }
            >
                {impact && (
                    <div className="space-y-3 pb-2 text-sm">
                        {impact.conversionChanges.map((c) => (
                            <p key={c.level}>
                                <strong>{c.level}</strong>: {c.from} → {c.to} {tx("base units each")}
                            </p>
                        ))}
                        {impact.removedLevels.length > 0 && <p>{tx("Removed levels:")} {impact.removedLevels.join(", ")} {tx("(kept in history)")}</p>}
                        <div className="grid gap-3 sm:grid-cols-2">
                            <BreakdownBox title={tx("Current stock shown as")} items={impact.before} />
                            <BreakdownBox title={tx("After the change")} items={impact.after} />
                        </div>
                        <p className="text-fg-muted">
                            {tx("Total stock stays")} {impact.stockBaseQuantity} {tx("base units.")} {impact.movementCount} {tx("existing movements keep their original conversion factors.")}
                        </p>
                    </div>
                )}
            </Dialog>
        </div>
    );
}

function DuplicateNotice({ duplicate }) {
    if (duplicate.exact) {
        return (
            <Alert tone="danger" title={tx("This product already exists")}>
                <Link className="font-medium text-accent-ink hover:underline" to={`/products/${duplicate.exact.id}`}>
                    {tx("Open “")}{duplicate.exact.productName}”{duplicate.exact.isArchived ? tx(" (in the Recycle Bin — restore it)") : tx(" and add stock there")}
                </Link>
            </Alert>
        );
    }
    return (
        <Alert tone="warning" title={tx("Similar products exist")}>
            <ProductLinks items={duplicate.similar} />
        </Alert>
    );
}

const ProductLinks = ({ items }) => (
    <ul className="space-y-1">
        {items.map((p) => (
            <li key={p.id}>
                <Link to={`/products/${p.id}`} className="inline-flex items-center gap-1 font-medium text-accent-ink hover:underline">
                    <Plus className="size-3.5" aria-hidden />
                    {p.productName}
                    {p.isArchived && tx(" (in the Recycle Bin)")}
                </Link>
            </li>
        ))}
    </ul>
);

const BreakdownBox = ({ title, items }) => (
    <div className="rounded-xl border border-line p-3">
        <p className="mb-1 text-xs font-medium text-fg-subtle uppercase">{title}</p>
        <p>{items.filter((i) => i.count > 0).map((i) => `${i.count} ${i.levelName}`).join(" · ") || tx("Empty")}</p>
    </div>
);

/** Expiry, supplier and a summary for the current stock typed on the packaging levels. */
function StockDetails({ rows, stockRows, opening, setOpening, errors, tracksExpiry }) {
    const fmt = useFormat();
    const { can } = useAuth();
    const { data: unknownData } = useApiQuery(can("suppliers:view") ? "/suppliers/unknown" : null, { staleMs: 5 * 60_000 });
    const supplierShown = opening.supplier === undefined ? unknownData?.supplier ?? null : opening.supplier;
    const money = useMoney();
    const set = (k) => (e) => setOpening((o) => ({ ...o, [k]: e.target.value }));
    const toBase = rows.reduce((acc, r, i) => [...acc, i === 0 ? 1 : acc[i - 1] * (Number(r.conversionQuantity) || 0)], []);
    const base = rows[0]?.levelName || "units";
    const lines = stockRows.filter((x) => x.qty > 0).reverse(); // biggest packaging first, like the editor
    const totalBase = lines.reduce((sum, x) => sum + x.qty * toBase[x.i], 0);
    const { costs } = derivedCosts(rows);
    const totalCost = lines.reduce((sum, x) => sum + x.qty * (costs[x.i] || 0), 0);
    return (
        <Card>
            <CardHeader icon={PackagePlus} title={tx("Current stock")} description={tx("Saved with the product as its first stock, at the cost price of each packaging.")} />
            <CardBody className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                    <Field label={tx("Expiry date")} optional={!tracksExpiry} error={errors.expiresAt}>
                        <Input type="date" min={isoDay(1)} value={opening.expiresAt} onChange={set("expiresAt")} />
                    </Field>
                    <Field label={tx("Supplier")} optional>
                        {/* Pick from the Suppliers list (links the stock to that supplier); plain text when the list isn't available. */}
                        {can("suppliers:view") ? (
                            <SupplierPicker value={supplierShown} onChange={(sup) => setOpening((o) => ({ ...o, supplier: sup, supplierName: sup?.name ?? "" }))} />
                        ) : (
                            <Input value={opening.supplierName} onChange={set("supplierName")} maxLength={120} />
                        )}
                    </Field>
                    <Field label={tx("Reference / invoice no.")} optional>
                        <Input value={opening.referenceNumber} onChange={set("referenceNumber")} maxLength={60} />
                    </Field>
                </div>
                <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                    {lines.map((x) => (
                        <li key={x.r.key} className="flex justify-between gap-3 px-4 py-2">
                            <span>
                                {fmt.number(x.qty)} × {x.r.levelName}
                            </span>
                            <span className="tabular text-fg-muted">{costs[x.i] > 0 ? money(x.qty * costs[x.i]) : "—"}</span>
                        </li>
                    ))}
                    <li className="flex justify-between gap-3 px-4 py-2 font-semibold">
                        <span>
                            {tx("Total")}: {fmt.number(totalBase)} {base}
                        </span>
                        <span className="tabular">{money(totalCost)}</span>
                    </li>
                </ul>
            </CardBody>
        </Card>
    );
}
