import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Boxes, LayoutGrid, List, Package, Plus } from "lucide-react";
import { qs } from "../../lib/api.js";
import { useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Badge, Button, Card, EmptyState, ErrorState, Pagination, SearchInput, Segmented, Select, SkeletonList, Table } from "../../components/ui/index.js";
import { ProductExpiryBadge, ProductThumb, StockBadge } from "./components.jsx";
import { cn } from "../../lib/utils.js";
import { packedText, useMoney } from "./shared.js";
import { tx } from "../../i18n/tx.js";

/** Products list (active products only; deleted ones live in the Recycle Bin). Filters live in the URL. */
export default function ProductsList() {
    useDocumentTitle(tx("Products"));
    const { can } = useAuth();
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const [search, setSearch] = useState(params.get("search") ?? "");
    const debounced = useDebounce(search, 300);
    const get = (k, d) => params.get(k) ?? d;
    const set = (patch) => {
        const next = new URLSearchParams(params);
        for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
        if (!("page" in patch)) next.delete("page");
        setParams(next, { replace: true });
    };
    const canStock = can("inventory:view-stock");
    const view = params.get("view") ?? readView();
    const setView = (v) => {
        try {
            localStorage.setItem(VIEW_KEY, v);
        } catch {
            /* private mode: the URL still keeps it */
        }
        const next = new URLSearchParams(params);
        next.set("view", v);
        setParams(next, { replace: true });
    };
    const query = {
        search: debounced,
        barcode: get("barcode", ""),
        categoryId: get("category", ""),
        stock: canStock ? get("stock", "all") : "all",
        expiry: get("expiry", "all"),
        archived: "active",
        sort: get("sort", "name"),
        page: get("page", "1"),
        limit: 20,
    };
    const { data, error, loading, fetching, reload } = useApiQuery(`/products${qs(query)}`, { staleMs: 10_000 });
    const { data: cats } = useApiQuery("/product-categories");


    const columns = productColumns({ canStock, canCost: can("inventory:view-cost") });

    return (
        <div>
            <PageHeader
                eyebrow={tx("Products & inventory")}
                title={tx("Products")}
                description={tx("Search by name or keyword.")}
                actions={
                    <>
                        <Segmented
                            label={tx("View")}
                            value={view}
                            onChange={setView}
                            options={[
                                { value: "list", label: tx("List"), icon: List },
                                { value: "grid", label: tx("Boxes"), icon: LayoutGrid },
                            ]}
                        />
                        {can("products:create") && (
                            <Button leftIcon={Plus} to="/products/new">
                                {tx("New product")}
                            </Button>
                        )}
                    </>
                }
            />
            <Card>
                <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-2 lg:grid-cols-6">
                    <SearchInput value={search} onChange={(v) => { setSearch(v); set({ search: v }); }} placeholder={tx("Name or keyword…")} className="lg:col-span-2" />
                    <Select aria-label={tx("Category")} value={get("category", "")} onChange={(e) => set({ category: e.target.value })} options={[{ value: "", label: tx("All categories") }, ...(cats?.items ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
                    {canStock && (
                        <Select
                            aria-label={tx("Stock status")}
                            value={get("stock", "all")}
                            onChange={(e) => set({ stock: e.target.value === "all" ? "" : e.target.value })}
                            options={[
                                { value: "all", label: tx("Any stock") },
                                { value: "ok", label: tx("In stock") },
                                { value: "low", label: tx("Low stock") },
                                { value: "out", label: tx("Out of stock") },
                            ]}
                        />
                    )}
                    <Select
                        aria-label={tx("Expiry")}
                        value={get("expiry", "all")}
                        onChange={(e) => set({ expiry: e.target.value === "all" ? "" : e.target.value })}
                        options={[
                            { value: "all", label: tx("Any expiry") },
                            { value: "expiring", label: tx("Expiring soon") },
                            { value: "expired", label: tx("Has expired stock") },
                        ]}
                    />
                    <Select
                        aria-label={tx("Sort")}
                        value={get("sort", "name")}
                        onChange={(e) => set({ sort: e.target.value })}
                        options={[
                            { value: "name", label: tx("Name A–Z") },
                            { value: "-name", label: tx("Name Z–A") },
                            { value: "-updated", label: tx("Recently updated") },
                            { value: "-created", label: tx("Newest") },
                            ...(canStock ? [{ value: "stock", label: tx("Lowest stock") }, { value: "-stock", label: tx("Highest stock") }] : []),
                            { value: "expiry", label: tx("Soonest expiry") },
                        ]}
                    />
                </div>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading ? (
                    <SkeletonList rows={6} className="p-5" />
                ) : (
                    <>
                        {!data.items.length ? (
                            <EmptyState
                                compact
                                icon={Boxes}
                                title={debounced || params.toString() ? tx("No matching products") : tx("No products yet")}
                                description={debounced ? tx("Try another name or keyword.") : can("products:create") ? tx("Create your first product to start tracking stock.") : undefined}
                            />
                        ) : view === "list" ? (
                            <Table caption={tx("Products")} columns={columns} rows={data.items} loading={fetching} onRowClick={(p) => navigate(`/products/${p.id}`)} />
                        ) : (
                            <div className={cn("fit-cards gap-3 p-4 [--fit-min:16rem]", fetching && "opacity-60")}>
                                {data.items.map((p) => (
                                    <ProductCard key={p.id} p={p} canStock={canStock} canCost={can("inventory:view-cost")} onOpen={() => navigate(`/products/${p.id}`)} />
                                ))}
                            </div>
                        )}
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={(p) => set({ page: String(p) })} label={tx("products")} />
                    </>
                )}
            </Card>
        </div>
    );
}

/** One product as a card ("box"): picture, name, stock, price per packaging and status. */
function ProductCard({ p, canStock, canCost, onOpen }) {
    const fmt = useFormat();
    const money = useMoney();
    const levels = [...p.levels].reverse();
    return (
        <button type="button" onClick={onOpen} className="rounded-2xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <Card interactive className={cn("flex h-full flex-col overflow-hidden", p.stock?.status === "out" && "border-danger/30", p.stock?.status === "low" && "border-warning/40")}>
                <div className="relative grid aspect-[16/9] place-items-center bg-surface-2">
                    {p.imageUrl ? <img src={p.imageUrl} alt="" className="absolute inset-0 size-full object-cover" loading="lazy" /> : <Package className="size-10 text-fg-subtle" aria-hidden />}
                    <div className="absolute top-2 right-2 flex flex-wrap justify-end gap-1">
                        {p.isArchived ? <Badge>{tx("In Recycle Bin")}</Badge> : <StockBadge status={p.stock?.status} />}
                        <ProductExpiryBadge expiry={p.expiry} />
                    </div>
                </div>
                <div className="flex flex-1 flex-col gap-3 p-4">
                    <div className="min-w-0">
                        <p className="truncate font-semibold text-fg">{p.productName}</p>
                        <p className="truncate text-xs text-fg-muted">{p.category?.name ?? tx("Uncategorized")}</p>
                    </div>
                    {canStock && p.stock && (
                        <div className="rounded-xl bg-surface-2/70 px-3 py-2">
                            <p className="text-xs text-fg-subtle">{tx("Stock")}</p>
                            <p className="font-semibold text-fg tabular">{packedText(p.stock)}</p>
                            {p.levels?.length > 1 && <p className="truncate text-xs text-fg-muted tabular">= {fmt.number(p.stock.quantity)} {p.baseUnit}</p>}
                        </div>
                    )}
                    <ul className="mt-auto space-y-1 text-sm">
                        {levels.map((l) => (
                            <li key={l.id} className="flex items-center justify-between gap-2">
                                <span className="truncate text-fg-muted">{l.levelName}</span>
                                <span className="shrink-0 tabular">
                                    <span className="font-medium text-fg">{money(l.wholesalePrice)}</span>
                                    {canCost && l.costPrice > 0 && <span className="ml-1.5 text-xs text-fg-subtle">({tx("cost")} {money(l.costPrice)})</span>}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            </Card>
        </button>
    );
}

const VIEW_KEY = "products.view";
function readView() {
    try {
        return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "list";
    } catch {
        return "list";
    }
}

function StockCell({ p }) {
    const fmt = useFormat();
    return (
        <div className="min-w-0">
            <p className="font-medium text-fg tabular">{packedText(p.stock)}</p>
            {p.levels?.length > 1 && <p className="truncate text-xs text-fg-muted tabular">= {fmt.number(p.stock.quantity)} {p.baseUnit}</p>}
        </div>
    );
}

function PriceCell({ p, canCost }) {
    const money = useMoney();
    return (
        <ul className="space-y-0.5 text-xs">
            {[...p.levels].reverse().slice(0, 3).map((l) => (
                <li key={l.id} className="whitespace-nowrap tabular">
                    <span className="text-fg-muted">{l.levelName}:</span> <span className="font-medium text-fg">{money(l.wholesalePrice)}</span>
                    {canCost && l.costPrice > 0 && <span className="ml-1 text-fg-subtle">({tx("cost")} {money(l.costPrice)})</span>}
                </li>
            ))}
        </ul>
    );
}

/** Columns of the list view. */
function productColumns({ canStock, canCost }) {
    return [
        {
            key: "product",
            header: tx("Product"),
            render: (p) => (
                <div className="flex min-w-0 items-center gap-3">
                    <ProductThumb src={p.imageUrl} name={p.productName} />
                    <div className="min-w-0">
                        <p className="truncate font-medium text-fg">{p.productName}</p>
                        <p className="truncate text-xs text-fg-muted">
                            {p.category?.name ?? tx("Uncategorized")} · {[...p.levels].reverse().map((l) => l.levelName).join(" › ")}
                        </p>
                    </div>
                </div>
            ),
        },
        ...(canStock ? [{ key: "stock", header: tx("Stock"), render: (p) => <StockCell p={p} /> }] : []),
        { key: "prices", header: tx("Price"), hideBelow: "md", render: (p) => <PriceCell p={p} canCost={canCost} /> },
        {
            key: "status",
            header: tx("Status"),
            render: (p) => (
                <div className="flex flex-wrap gap-1">
                    {p.isArchived ? <Badge>{tx("In Recycle Bin")}</Badge> : <StockBadge status={p.stock?.status} />}
                    <ProductExpiryBadge expiry={p.expiry} />
                </div>
            ),
        },
    ];
}
