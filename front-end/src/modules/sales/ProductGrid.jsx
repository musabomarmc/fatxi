import { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Grid3X3, Package, Plus, Search, X, Zap } from "lucide-react";
import { qs } from "../../lib/api.js";
import { useApiQuery, useDebounce } from "../../hooks/index.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { cn } from "../../lib/utils.js";
import { packedText } from "../products/shared.js";
import { tx } from "../../i18n/tx.js";

/* ─── POS Product Grid ────────────────────────────────────────────────────── */
/**
 * The point-of-sale product browser shared by New sale and New purchase: search (Enter adds the only
 * match), category filter, product cards with stock, and a packaging picker for multi-level products.
 * `priceOf(product, level)` decides the price shown (selling price by default, cost for purchases);
 * `allowOut` lets out-of-stock products be picked (buying them in is the point of a purchase).
 */
export function ProductGrid({ onAdd, lines, money, t, title, searchPlaceholder, priceOf = (_p, l) => l?.wholesalePrice, allowOut = false }) {
    const [search, setSearch] = useState("");
    const [categoryId, setCategoryId] = useState("");
    const [page, setPage] = useState(1);
    const debounced = useDebounce(search.trim(), 300);
    const searchRef = useRef(null);

    // Reset page when filters change
    const handleSearch = (v) => { setSearch(v); setPage(1); };
    const handleCategory = (v) => { setCategoryId(v); setPage(1); };

    const { data: cats } = useApiQuery("/product-categories", { staleMs: 60_000 });
    const categories = cats?.categories ?? cats?.items ?? [];

    const { data, fetching, loading } = useApiQuery(
        `/products${qs({
            search: debounced || undefined,
            categoryId: categoryId || undefined,
            archived: "active",
            sort: "name",
            page,
            limit: 24,
        })}`,
        { staleMs: 15_000 },
    );

    const products = data?.items ?? [];
    const totalPages = data?.totalPages ?? 1;

    // Map current cart lines for quick quantity lookup
    const qtyMap = useMemo(() => {
        const m = {};
        for (const l of lines) {
            const pid = String(l.product.id);
            m[pid] = (m[pid] || 0) + (Number(l.quantity) || 0);
        }
        return m;
    }, [lines]);

    // Enter: add the product when exactly one matches the search.
    const toast = useToast();
    const scan = () => {
        const code = search.trim();
        if (!code) return;
        if (products.length === 1) {
            const p = products[0];
            onAdd(p, p.levels[p.levels.length - 1].id);
            setSearch("");
        } else if (!products.length) {
            toast.error(t("common.noResults"), code);
        }
        searchRef.current?.focus();
    };

    return (
        <div className="overflow-hidden rounded-2xl border border-line bg-elevated shadow-sm">
            {/* Grid header */}
            <div className="border-b border-line px-5 py-4">
                <div className="flex items-center gap-3">
                    <div className="flex size-8 items-center justify-center rounded-lg bg-accent/10 text-accent">
                        <Grid3X3 className="size-4" />
                    </div>
                    <h3 className="font-semibold text-fg">{title ?? t("newSale.addProducts")}</h3>
                    <span className="rounded-full bg-surface px-2 py-0.5 text-xs text-fg-muted border border-line">
                        {tx("{{n}} products", { n: data?.total ?? "…" })}
                    </span>
                </div>

                {/* Search + category row */}
                <div className="mt-3 flex flex-wrap gap-2">
                    {/* Search input */}
                    <div className="relative min-w-0 flex-1">
                        <div className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
                            <Search className="size-4 text-fg-muted" />
                        </div>
                        <input
                            ref={searchRef}
                            type="text"
                            value={search}
                            onChange={(e) => handleSearch(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); scan(); } }}
                            placeholder={searchPlaceholder ?? t("newSale.productSearch")}
                            autoComplete="off"
                            className="h-10 w-full rounded-xl border border-line bg-surface pl-10 pr-9 text-sm text-fg placeholder:text-fg-subtle outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20"
                        />
                        {search && (
                            <button
                                type="button"
                                onClick={() => { setSearch(""); searchRef.current?.focus(); }}
                                aria-label={tx("Clear search")}
                                className="absolute inset-y-0 right-3 flex items-center text-fg-muted hover:text-fg"
                            >
                                <X className="size-4" />
                            </button>
                        )}
                    </div>

                    {/* Category filter */}
                    {categories.length > 0 && (
                        <select
                            value={categoryId}
                            onChange={(e) => handleCategory(e.target.value)}
                            className="h-10 rounded-xl border border-line bg-surface px-3 text-sm text-fg outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20"
                        >
                            <option value="">{tx("All categories")}</option>
                            {categories.map((c) => (
                                <option key={c.id} value={c.id}>
                                    {c.name}
                                </option>
                            ))}
                        </select>
                    )}
                </div>
            </div>

            {/* Product cards grid */}
            <div className="p-4">
                {(loading || (fetching && !data)) ? (
                    <div className="fit-tiles gap-3">
                        {Array.from({ length: 12 }).map((_, i) => (
                            <div key={i} className="h-28 animate-pulse rounded-xl bg-surface" />
                        ))}
                    </div>
                ) : !products.length ? (
                    <div className="flex flex-col items-center gap-3 py-16 text-center">
                        <Package className="size-10 text-fg-subtle" />
                        <p className="text-sm text-fg-muted">{t("common.noResults")}</p>
                        {search && (
                            <button
                                type="button"
                                onClick={() => setSearch("")}
                                className="text-xs text-accent-ink hover:underline"
                            >
                                {tx("Clear search")}
                            </button>
                        )}
                    </div>
                ) : (
                    <div className="fit-tiles gap-3">
                        {products.map((p) => (
                            <POSProductCard
                                key={p.id}
                                product={p}
                                money={money}
                                cartQty={qtyMap[String(p.id)] || 0}
                                onAdd={onAdd}
                                lines={lines}
                                priceOf={priceOf}
                                allowOut={allowOut}
                            />
                        ))}
                    </div>
                )}

                {/* Pagination */}
                {totalPages > 1 && (
                    <div className="mt-4 flex items-center justify-center gap-2">
                        <button
                            type="button"
                            disabled={page <= 1}
                            onClick={() => setPage((p) => p - 1)}
                            className="flex size-9 items-center justify-center rounded-lg border border-line bg-surface text-fg-muted transition-colors hover:bg-surface-2 disabled:opacity-40"
                        >
                            <ChevronUp className="size-4 -rotate-90" />
                        </button>
                        <span className="text-sm text-fg-muted">
                            {tx("Page {{page}} of {{pages}}", { page, pages: totalPages })}
                        </span>
                        <button
                            type="button"
                            disabled={page >= totalPages}
                            onClick={() => setPage((p) => p + 1)}
                            className="flex size-9 items-center justify-center rounded-lg border border-line bg-surface text-fg-muted transition-colors hover:bg-surface-2 disabled:opacity-40"
                        >
                            <ChevronDown className="size-4 -rotate-90" />
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}

/* ─── Single POS Product Card ─────────────────────────────────────────────── */
function POSProductCard({ product: p, money, cartQty, onAdd, lines, priceOf, allowOut }) {
    const [expanded, setExpanded] = useState(false);
    const levels = [...p.levels].reverse();
    const hasMulti = levels.length > 1;
    const inCart = cartQty > 0;

    // Expired stock can't be sold, so a product whose only stock is expired counts as "out" here.
    // Stock that is merely close to expiry is still sellable.
    const sellable = p.stock?.sellable;
    const onlyExpired = p.stock?.status !== "out" && sellable && sellable.quantity <= 0;
    const stockStatus = onlyExpired ? "out" : p.stock?.status;
    const isOut = stockStatus === "out" && !allowOut;

    const handleClick = () => {
        if (isOut) return;
        if (!hasMulti) {
            onAdd(p, levels[0].id);
        } else {
            setExpanded((x) => !x);
        }
    };

    return (
        <div
            className={cn(
                "group relative overflow-hidden rounded-xl border transition-all duration-150",
                isOut
                    ? "border-line opacity-50 cursor-not-allowed"
                    : inCart
                      ? "border-accent/50 shadow-sm shadow-accent/10"
                      : "border-line hover:border-accent/40 hover:shadow-sm cursor-pointer",
            )}
        >
            {/* In-cart badge */}
            {inCart && !isOut && (
                <div className="absolute right-2 top-2 z-10 flex size-5 items-center justify-center rounded-full bg-accent text-[10px] font-black text-white shadow">
                    {cartQty}
                </div>
            )}

            {/* Card face */}
            <button
                type="button"
                disabled={isOut}
                onClick={handleClick}
                className="flex w-full flex-col gap-2 p-3 text-left"
            >
                {/* Product image or icon */}
                <div
                    className={cn(
                        "flex h-14 w-full items-center justify-center rounded-lg transition-colors",
                        inCart ? "bg-accent/15" : "bg-surface group-hover:bg-accent/8",
                    )}
                >
                    {p.imageUrl ? (
                        <img
                            src={p.imageUrl}
                            alt={p.productName}
                            className="h-12 w-full object-contain"
                        />
                    ) : (
                        <Package
                            className={cn(
                                "size-6 transition-colors",
                                inCart ? "text-accent" : "text-fg-subtle group-hover:text-accent/60",
                            )}
                        />
                    )}
                </div>

                {/* Name */}
                <p className="line-clamp-2 text-xs font-semibold leading-snug text-fg">
                    {p.productName}
                </p>

                {/* Price + stock */}
                <div className="flex w-full items-end justify-between gap-1">
                    <span className="text-xs font-bold text-accent tabular">
                        {money(priceOf(p, levels[0]))}
                    </span>
                    {p.stock && (
                        <span
                            className={cn(
                                "max-w-[9rem] truncate rounded-full px-1.5 py-0.5 text-[9px] font-bold leading-none",
                                stockStatus === "out"
                                    ? "bg-danger-soft text-danger"
                                    : stockStatus === "low"
                                      ? "bg-warning-soft text-warning"
                                      : "bg-success-soft text-success",
                            )}
                        >
                            {onlyExpired ? tx("Expired") : stockStatus === "out" ? tx("Out") : packedText(allowOut ? p.stock : sellable ?? p.stock)}
                        </span>
                    )}
                </div>

                {/* Multi-level hint */}
                {hasMulti && !expanded && !isOut && (
                    <div className="flex items-center gap-0.5 text-[10px] text-fg-muted">
                        <Zap className="size-3 text-accent/60" />
                        {tx("{{n}} sizes", { n: levels.length })}
                    </div>
                )}
            </button>

            {/* Expanded level picker */}
            {hasMulti && expanded && (
                <div className="border-t border-line bg-surface p-2 space-y-0.5">
                    {levels.map((l) => {
                        const levelQty =
                            lines
                                ?.filter(
                                    (line) =>
                                        String(line.product.id) === String(p.id) &&
                                        String(line.levelId) === String(l.id),
                                )
                                .reduce((sum, line) => sum + (Number(line.quantity) || 0), 0) ?? 0;
                        return (
                            <button
                                key={l.id}
                                type="button"
                                onClick={() => onAdd(p, l.id)}
                                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent/10 active:bg-accent/20"
                            >
                                <span className="flex items-center gap-1.5 text-xs font-semibold text-fg">
                                    <Plus className="size-3 text-accent" />
                                    {l.levelName}
                                    {levelQty > 0 && (
                                        <span className="rounded-full bg-accent px-1.5 py-0.2 text-[9px] font-extrabold text-white">
                                            {levelQty}
                                        </span>
                                    )}
                                </span>
                                <span className="text-[10px] font-bold text-accent tabular">
                                    {money(priceOf(p, l))}
                                </span>
                            </button>
                        );
                    })}
                    <button
                        type="button"
                        onClick={() => setExpanded(false)}
                        className="flex w-full items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10px] text-fg-muted hover:bg-surface-2"
                    >
                        <X className="size-3" /> {tx("Close")}
                    </button>
                </div>
            )}
        </div>
    );
}
