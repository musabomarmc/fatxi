import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArchiveRestore, Eye, FolderX, Hourglass, Package, Tags, Trash2 } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useApiQuery, useDebounce, useDocumentTitle, useNow } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Pagination, SearchInput, Segmented, SkeletonList } from "../../components/ui/index.js";
import { ProductThumb } from "./components.jsx";
import { packedText } from "./shared.js";
import { tx } from "../../i18n/tx.js";
import { cn } from "../../lib/utils.js";

/** Items are deleted automatically this many days after they were deleted (the server's rule). */
const BIN_DAYS = 30;
const DAY = 86_400_000;

/**
 * How long until an item leaves the Recycle Bin for good: a countdown badge and a bar that fills up.
 * `blocked` = the server will keep it anyway (say why).
 */
function AutoDelete({ at, blocked }) {
    const now = useNow();
    if (!at) return null;
    const left = Math.max(0, Math.ceil((new Date(at).getTime() - now) / DAY));
    const used = Math.min(100, ((BIN_DAYS - left) / BIN_DAYS) * 100);
    const tone = blocked ? "neutral" : left <= 3 ? "danger" : left <= 7 ? "warning" : "info";
    return (
        <div className={cn("rounded-xl border border-line p-3", `tone-${tone}`)}>
            <div className="flex items-center justify-between gap-2 text-sm">
                <span className="inline-flex items-center gap-1.5 text-fg-muted">
                    <Hourglass className="size-4" aria-hidden />
                    {tx("Deleted automatically")}
                </span>
                <Badge tone={tone}>{blocked ? tx("On hold") : left === 0 ? tx("Today") : left === 1 ? tx("In 1 day") : tx("In {{n}} days", { n: left })}</Badge>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                <span className="block h-full rounded-full bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" style={{ width: `${used}%` }} />
            </div>
            {blocked && <p className="mt-2 text-xs text-fg-muted">{blocked}</p>}
        </div>
    );
}

/**
 * Recycle Bin: deleted products and deleted categories, restorable. The super admin alone can delete
 * one permanently. The server enforces every rule; this page only decides what to show.
 */
export default function RecycleBin() {
    useDocumentTitle(tx("Recycle Bin"));
    const { can } = useAuth();
    const [params, setParams] = useSearchParams();
    const seesProducts = ["products:delete", "products:restore", "products:purge"].some(can);
    const seesCategories = ["categories:manage", "products:purge"].some(can);
    const tab = seesCategories && (params.get("tab") === "categories" || !seesProducts) ? "categories" : "products";
    return (
        <div>
            <PageHeader title={tx("Recycle Bin")} description={tx("Deleted products and categories. They keep their history and can be restored. Anything here is deleted permanently 30 days after it was deleted; the super admin can also delete it sooner.")} />
            {seesProducts && seesCategories && (
                <Segmented
                    className="mb-5"
                    label={tx("Recycle Bin")}
                    value={tab}
                    onChange={(v) => setParams(v === "categories" ? { tab: v } : {}, { replace: true })}
                    options={[
                        { value: "products", label: tx("Products"), icon: Package },
                        { value: "categories", label: tx("Categories"), icon: Tags },
                    ]}
                />
            )}
            {tab === "categories" ? <CategoryBin /> : <ProductBin />}
        </div>
    );
}

function ProductBin() {
    const { can } = useAuth();
    const toast = useToast();
    const [params, setParams] = useSearchParams();
    const [search, setSearch] = useState(params.get("search") ?? "");
    const debounced = useDebounce(search, 300);
    const page = params.get("page") ?? "1";
    const { data, error, loading, fetching, reload } = useApiQuery(`/products/recycle-bin${qs({ search: debounced, page, limit: 24 })}`, { staleMs: 5_000 });
    const [busyId, setBusyId] = useState(null);
    const [purging, setPurging] = useState(null);

    const restore = async (p) => {
        setBusyId(p.id);
        try {
            await api.post(`/products/${p.id}/restore`, {});
            ["/products", "/inventory"].forEach(invalidate);
            toast.success(tx("Product restored"), p.productName);
            reload();
        } catch (err) {
            toast.fromError(err, tx("That didn't work"));
        } finally {
            setBusyId(null);
        }
    };

    return (
        <div>
            <div className="mb-5 max-w-md">
                <SearchInput value={search} onChange={setSearch} placeholder={tx("Search deleted products…")} />
            </div>

            {error && !data ? (
                <ErrorState error={error} onRetry={reload} />
            ) : loading && !data ? (
                <SkeletonList rows={4} />
            ) : !data.items.length ? (
                <Card>
                    <EmptyState icon={Trash2} title={debounced ? tx("No matching products") : tx("The Recycle Bin is empty")} description={debounced ? undefined : tx("Products you delete appear here.")} />
                </Card>
            ) : (
                <>
                    <ul className={`fit-cards gap-4 ${fetching ? "opacity-70" : ""}`}>
                        {data.items.map((p) => (
                            <li key={p.id}>
                                <BinCard p={p} busy={busyId === p.id} canRestore={can("products:restore")} canPurge={can("products:purge")} onRestore={() => restore(p)} onPurge={() => setPurging(p)} />
                            </li>
                        ))}
                    </ul>
                    <div className="mt-5">
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={(n) => setParams({ ...(search ? { search } : {}), page: String(n) }, { replace: true })} label={tx("products")} />
                    </div>
                </>
            )}

            {purging && (
                <PurgeDialog
                    product={purging}
                    onClose={() => setPurging(null)}
                    onDone={() => {
                        setPurging(null);
                        reload();
                    }}
                />
            )}
        </div>
    );
}

function BinCard({ p, busy, canRestore, canPurge, onRestore, onPurge }) {
    const fmt = useFormat();
    const stockNow = p.stock?.quantity ?? null;
    const atDeletion = p.deletedStock?.quantity ?? null;
    return (
        <Card className="flex h-full flex-col p-4">
            <div className="flex items-start gap-3">
                <ProductThumb src={p.imageUrl} name={p.productName} />
                <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-fg" title={p.productName}>
                        {p.productName}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
                        <span className="font-mono">#{p.code}</span>
                        {p.category?.name && <Badge>{p.category.name}</Badge>}
                    </p>
                </div>
            </div>

            <dl className="mt-4 space-y-2 rounded-xl bg-surface-2/70 p-3 text-sm">
                {atDeletion !== null && (
                    <Row label={tx("Stock when deleted")}>{atDeletion > 0 ? packedText(p.deletedStock) : tx("None")}</Row>
                )}
                {stockNow !== null && stockNow !== atDeletion && <Row label={tx("Stock now")}>{stockNow > 0 ? packedText(p.stock) : tx("None")}</Row>}
                <Row label={tx("Deleted")}>{p.deletedAt ? fmt.dateTime(p.deletedAt) : "—"}</Row>
                <Row label={tx("Deleted by")}>{p.deletedBy?.name ?? "—"}</Row>
            </dl>
            <div className="mt-3">
                <AutoDelete at={p.autoDeleteAt} blocked={stockNow > 0 ? tx("It still has stock, so it stays until the stock is adjusted to zero.") : null} />
            </div>

            <div className="mt-auto flex flex-wrap gap-2 pt-4">
                {canRestore && (
                    <Button size="sm" leftIcon={ArchiveRestore} loading={busy} onClick={onRestore}>
                        {tx("Restore")}
                    </Button>
                )}
                <Button size="sm" variant="secondary" leftIcon={Eye} to={`/products/${p.id}`}>
                    {tx("Open")}
                </Button>
                {canPurge && (
                    <Button size="sm" variant="danger" leftIcon={Trash2} onClick={onPurge} className="ms-auto">
                        {tx("Delete permanently")}
                    </Button>
                )}
            </div>
        </Card>
    );
}

const Row = ({ label, children }) => (
    <div className="flex flex-wrap justify-between gap-x-3">
        <dt className="text-fg-muted">{label}</dt>
        <dd className="text-end font-medium text-fg">{children}</dd>
    </div>
);

/** Super admin: the product's name must be typed back before it is gone for good. */
export function PurgeDialog({ product: p, onClose, onDone }) {
    const toast = useToast();
    const [loading, setLoading] = useState(false);
    const [problem, setProblem] = useState(null);
    return (
        <ConfirmDialog
            open
            onClose={onClose}
            loading={loading}
            tone="danger"
            title={tx("Delete {{v0}} permanently?", { v0: p.productName })}
            description={tx("The product can never be restored. Its past invoices, purchases and stock movements stay, with its name. Only the super admin can do this, and you'll be asked for your password.")}
            confirmLabel={tx("Delete permanently")}
            confirmText="PERMANENTLY DELETE"
            irreversible
            onConfirm={async () => {
                setLoading(true);
                setProblem(null);
                try {
                    await api.post(`/products/${p.id}/purge`, { confirmText: "PERMANENTLY DELETE" });
                    ["/products", "/inventory"].forEach(invalidate);
                    toast.success(tx("Deleted permanently"), p.productName);
                    onDone();
                    return true;
                } catch (err) {
                    setProblem(err.message);
                    return false;
                } finally {
                    setLoading(false);
                }
            }}
        >
            {problem && (
                <Alert tone="danger" className="mb-3">
                    {problem}
                </Alert>
            )}
        </ConfirmDialog>
    );
}

/* ─── Deleted categories ─────────────────────────────────────────────────────────────────────── */

function CategoryBin() {
    const { can } = useAuth();
    const toast = useToast();
    const fmt = useFormat();
    const { data, error, loading, reload } = useApiQuery("/product-categories/recycle-bin", { staleMs: 5_000 });
    const [busyId, setBusyId] = useState(null);
    const [purging, setPurging] = useState(null);
    const restore = async (c) => {
        setBusyId(c.id);
        try {
            await api.post(`/product-categories/${c.id}/restore`, {});
            ["/product-categories", "/products"].forEach(invalidate);
            toast.success(tx("Category restored"), c.name);
            reload();
        } catch (err) {
            toast.fromError(err, tx("That didn't work"));
        } finally {
            setBusyId(null);
        }
    };
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (loading && !data) return <SkeletonList rows={3} />;
    if (!data.items.length)
        return (
            <Card>
                <EmptyState icon={FolderX} title={tx("No deleted categories")} description={tx("Categories you delete in Products → Settings appear here.")} />
            </Card>
        );
    return (
        <>
            <ul className="fit-cards gap-4">
                {data.items.map((c) => (
                    <li key={c.id}>
                        <Card className="flex h-full flex-col p-4">
                            <div className="flex items-start gap-3">
                                <span className="tone-neutral tone-tile grid size-10 shrink-0 place-items-center rounded-xl">
                                    <Tags className="size-5" aria-hidden />
                                </span>
                                <div className="min-w-0 flex-1">
                                    <p className="truncate font-semibold text-fg" title={c.name}>
                                        {c.name}
                                    </p>
                                    <div className="mt-1 text-xs text-fg-muted">{c.productCount ? <Badge tone="warning">{tx("{{count}} deleted products still in it", { count: c.productCount })}</Badge> : tx("No products")}</div>
                                </div>
                            </div>
                            <dl className="mt-4 space-y-2 rounded-xl bg-surface-2/70 p-3 text-sm">
                                <Row label={tx("Deleted")}>{c.deletedAt ? fmt.dateTime(c.deletedAt) : "—"}</Row>
                                <Row label={tx("Deleted by")}>{c.deletedBy?.name ?? "—"}</Row>
                            </dl>
                            <div className="mt-3">
                                <AutoDelete at={c.autoDeleteAt} blocked={c.productCount ? tx("Deleted products still belong to it, so it stays until they are gone.") : null} />
                            </div>
                            <div className="mt-auto flex flex-wrap gap-2 pt-4">
                                {can("categories:manage") && (
                                    <Button size="sm" leftIcon={ArchiveRestore} loading={busyId === c.id} onClick={() => restore(c)}>
                                        {tx("Restore")}
                                    </Button>
                                )}
                                {can("products:purge") && (
                                    <Button size="sm" variant="danger" leftIcon={Trash2} onClick={() => setPurging(c)} className="ms-auto">
                                        {tx("Delete permanently")}
                                    </Button>
                                )}
                            </div>
                        </Card>
                    </li>
                ))}
            </ul>
            {purging && (
                <PurgeCategoryDialog
                    category={purging}
                    onClose={() => setPurging(null)}
                    onDone={() => {
                        setPurging(null);
                        reload();
                    }}
                />
            )}
        </>
    );
}

/** Super admin: the category's name must be typed back before it is gone for good. */
function PurgeCategoryDialog({ category: c, onClose, onDone }) {
    const toast = useToast();
    const [loading, setLoading] = useState(false);
    const [problem, setProblem] = useState(null);
    return (
        <ConfirmDialog
            open
            onClose={onClose}
            loading={loading}
            tone="danger"
            title={tx("Delete {{v0}} permanently?", { v0: c.name })}
            description={tx("The category can never be restored. Products that belonged to it keep their history. Only the super admin can do this, and you'll be asked for your password.")}
            confirmLabel={tx("Delete permanently")}
            confirmText="PERMANENTLY DELETE"
            irreversible
            onConfirm={async () => {
                setLoading(true);
                setProblem(null);
                try {
                    await api.post(`/product-categories/${c.id}/purge`, { confirmText: "PERMANENTLY DELETE" });
                    invalidate("/product-categories");
                    toast.success(tx("Deleted permanently"), c.name);
                    onDone();
                    return true;
                } catch (err) {
                    setProblem(err.message);
                    return false;
                } finally {
                    setLoading(false);
                }
            }}
        >
            {problem && (
                <Alert tone="danger" className="mb-3">
                    {problem}
                </Alert>
            )}
        </ConfirmDialog>
    );
}
