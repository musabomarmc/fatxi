import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Ban, ClipboardList, FileText, Minus, Package, Plus, Send, ShoppingCart, Store, Trash2 } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, IconButton, Input, Pagination, SearchInput, Select, Skeleton } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { OrderCard } from "./Orders.jsx";
import { HeroStat, PortalHero } from "./PortalParts.jsx";
import { newIdempotencyKey, r2, useMoney, useT } from "./shared.js";

/*
 * The customer's shop: products with prices and availability, a cart, and "Send request".
 * A request is not a purchase — the store confirms it and makes the invoice.
 */

const CART_KEY = "fatxi.cart";
const loadCart = (userId) => {
    try {
        const v = JSON.parse(localStorage.getItem(`${CART_KEY}.${userId}`) ?? "[]");
        return Array.isArray(v) ? v : [];
    } catch {
        return [];
    }
};
const saveCart = (userId, lines) => {
    try {
        localStorage.setItem(`${CART_KEY}.${userId}`, JSON.stringify(lines));
    } catch {
        /* private mode: the cart lives only in memory */
    }
};

export function ShopPage() {
    const t = useT();
    useDocumentTitle(t("shop.title"));
    const { user, can } = useAuth();
    const money = useMoney();
    const toast = useToast();
    const navigate = useNavigate();
    const canOrder = can("portal:orders");
    const [search, setSearch] = useState("");
    const [categoryId, setCategoryId] = useState("");
    const [page, setPage] = useState(1);
    const q = useDebounce(search.trim(), 300);
    const { data, error, loading, reload } = useApiQuery(`/my/products${qs({ search: q, categoryId, page, limit: 24 })}`, { staleMs: 10_000 });
    const [cart, setCart] = useState(() => loadCart(user?.id));
    const [note, setNote] = useState("");
    const [key, setKey] = useState(newIdempotencyKey);
    useEffect(() => saveCart(user?.id, cart), [cart, user?.id]);

    const add = (p, l) =>
        setCart((c) => {
            const i = c.findIndex((x) => x.productId === p.id && x.levelId === l.id);
            if (i >= 0) return c.map((x, j) => (j === i ? { ...x, quantity: x.quantity + 1 } : x));
            return [...c, { productId: p.id, levelId: l.id, productName: p.productName, levelName: l.levelName, price: l.price, quantity: 1 }];
        });
    const setQty = (i, n) => setCart((c) => (n <= 0 ? c.filter((_, j) => j !== i) : c.map((x, j) => (j === i ? { ...x, quantity: n } : x))));
    const total = r2(cart.reduce((s, x) => s + x.price * x.quantity, 0));
    const count = cart.reduce((s, x) => s + x.quantity, 0);

    const send = useAction(async () => {
        const res = await api.post("/my/orders", { items: cart.map(({ productId, levelId, quantity }) => ({ productId, levelId, quantity })), note, idempotencyKey: key });
        setCart([]);
        setNote("");
        setKey(newIdempotencyKey());
        invalidate("/my/orders");
        toast.success(t("shop.sent"), res.order.orderNumber);
        navigate("/my/orders");
    });

    return (
        <div>
            <PageHeader eyebrow={t("shop.eyebrow")} title={t("shop.title")} />
            <PortalHero tone="accent" icon={Store} eyebrow={t("shop.heroEyebrow")} title={t("shop.heroTitle")} subtitle={canOrder ? t("shop.subtitle") : t("shop.subtitleView")}>
                <div className="fit-stats stagger gap-3">
                    <HeroStat label={t("shop.statProducts")} value={data ? data.total : "…"} />
                    {canOrder && <HeroStat label={t("shop.statCart")} value={count} hint={count ? money(total) : t("shop.emptyCart")} tone={count ? "text-accent-ink" : undefined} />}
                    {canOrder && (
                        <HeroStat
                            label={t("orders.myTitle")}
                            value={
                                <Button size="sm" variant="secondary" leftIcon={ClipboardList} to="/my/orders">
                                    {t("shop.seeOrders")}
                                </Button>
                            }
                        />
                    )}
                </div>
            </PortalHero>
            <div className={cn("grid gap-5", canOrder && "xl:grid-cols-[minmax(0,1fr)_360px]")}>
                <Card>
                    <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
                        <SearchInput
                            value={search}
                            onChange={(v) => {
                                setSearch(v);
                                setPage(1);
                            }}
                            placeholder={t("shop.search")}
                        />
                        <Select
                            aria-label={t("shop.category")}
                            value={categoryId}
                            onChange={(e) => {
                                setCategoryId(e.target.value);
                                setPage(1);
                            }}
                            options={[{ value: "", label: t("shop.allCategories") }, ...(data?.categories ?? []).map((c) => ({ value: c.id, label: c.name }))]}
                        />
                    </div>
                    {error && !data ? (
                        <ErrorState error={error} onRetry={reload} />
                    ) : loading || !data ? (
                        <Skeleton className="m-4 h-64" />
                    ) : !data.items.length ? (
                        <EmptyState compact icon={Package} title={t("common.noResults")} />
                    ) : (
                        <>
                            <div className="fit-cards stagger gap-3.5 p-4 [--fit-min:17rem]">
                                {data.items.map((p) => (
                                    <div key={p.id} className="tone-accent tech-lift group h-full">
                                    <Card className="relative flex h-full flex-col overflow-hidden transition-[border-color,box-shadow] duration-300 group-hover:border-[color:oklch(from_var(--tone)_l_c_h/0.5)] group-hover:shadow-[0_14px_30px_-14px_oklch(from_var(--tone-2)_l_c_h/0.45)]">
                                        <span className="tech-sheen z-10" aria-hidden />
                                        {/* Every image gets the same 16:9 frame; the photo is cropped to fill it, so all cards line up. */}
                                        <div className="relative grid aspect-[16/9] place-items-center overflow-hidden bg-surface-2">
                                            {p.imageUrl ? (
                                                <img src={p.imageUrl} alt="" className="absolute inset-0 size-full object-cover transition-transform duration-500 group-hover:scale-105" loading="lazy" />
                                            ) : (
                                                <span className="tone-tile grid size-16 place-items-center rounded-2xl transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110">
                                                    <Package className="size-8" aria-hidden />
                                                </span>
                                            )}
                                            {!p.available && (
                                                <span className="absolute top-2 left-2">
                                                    <Badge tone="danger">{t("shop.outOfStock")}</Badge>
                                                </span>
                                            )}
                                            {p.levels.length > 0 && <span className="absolute right-2 bottom-2 rounded-full bg-elevated/90 px-2.5 py-1 text-sm font-bold text-fg shadow-sm backdrop-blur tabular">{money(Math.min(...p.levels.map((l) => l.price)))}</span>}
                                        </div>
                                        <div className="flex flex-1 flex-col gap-3 p-4">
                                            <div>
                                                <p className="font-semibold text-fg">{p.productName}</p>
                                                <p className="text-xs text-fg-muted">{p.category ?? t("shop.noCategory")}</p>
                                            </div>
                                            <ul className="mt-auto space-y-1.5">
                                                {p.levels.map((l) => (
                                                    <li key={l.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface/60 px-3 py-2 text-sm transition-colors hover:border-accent/40">
                                                        <span className="min-w-0">
                                                            <span className="font-medium text-fg">{l.levelName}</span>
                                                            {l.contains && <span className="block text-xs text-fg-subtle">{l.contains}</span>}
                                                        </span>
                                                        <span className="flex shrink-0 items-center gap-2">
                                                            <span className="font-semibold text-fg tabular">{money(l.price)}</span>
                                                            {canOrder && <IconButton icon={Plus} label={t("shop.add")} size="sm" variant={l.available ? "secondary" : "ghost"} disabled={!l.available} onClick={() => add(p, l)} />}
                                                        </span>
                                                    </li>
                                                ))}
                                            </ul>
                                        </div>
                                    </Card>
                                    </div>
                                ))}
                            </div>
                            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
                        </>
                    )}
                </Card>

                {canOrder && (
                    <Card className="h-fit xl:sticky xl:top-20">
                        <div className="tone-accent flex items-center gap-2.5 border-b border-line bg-[linear-gradient(90deg,oklch(from_var(--tone)_l_c_h/0.12),transparent)] px-5 py-4">
                            <span className="tone-tile grid size-8 place-items-center rounded-lg">
                                <ShoppingCart className="size-4" aria-hidden />
                            </span>
                            <h2 className="font-semibold text-fg">{t("shop.cart")}</h2>
                            {count > 0 && <Badge tone="accent">{count}</Badge>}
                        </div>
                        <div className="space-y-4 p-5">
                            {!cart.length ? (
                                <EmptyState compact icon={ShoppingCart} title={t("shop.emptyCart")} description={t("shop.emptyCartText")} />
                            ) : (
                                <ul className="divide-y divide-line rounded-xl border border-line">
                                    {cart.map((x, i) => (
                                        <li key={`${x.productId}:${x.levelId}`} className="space-y-2 p-3">
                                            <div className="flex items-start justify-between gap-2 text-sm">
                                                <span className="min-w-0">
                                                    <span className="block truncate font-medium text-fg">{x.productName}</span>
                                                    <span className="text-xs text-fg-muted">
                                                        {money(x.price)} / {x.levelName}
                                                    </span>
                                                </span>
                                                <span className="shrink-0 font-semibold tabular">{money(r2(x.price * x.quantity))}</span>
                                            </div>
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center rounded-lg border border-line">
                                                    <button type="button" className="grid size-8 place-items-center text-fg-muted hover:text-fg" onClick={() => setQty(i, x.quantity - 1)} aria-label="−">
                                                        <Minus className="size-3.5" />
                                                    </button>
                                                    <input
                                                        type="number"
                                                        min={1}
                                                        value={x.quantity}
                                                        onChange={(e) => setQty(i, Math.max(0, Math.trunc(Number(e.target.value) || 0)))}
                                                        className="w-12 bg-transparent text-center text-sm font-semibold outline-none"
                                                        aria-label={t("newSale.quantity")}
                                                    />
                                                    <button type="button" className="grid size-8 place-items-center text-fg-muted hover:text-fg" onClick={() => setQty(i, x.quantity + 1)} aria-label="+">
                                                        <Plus className="size-3.5" />
                                                    </button>
                                                </div>
                                                <IconButton icon={Trash2} label={t("newSale.remove")} size="sm" variant="ghost" onClick={() => setQty(i, 0)} />
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            <div className="flex items-center justify-between rounded-xl bg-surface-2/70 px-4 py-3">
                                <span className="text-sm text-fg-muted">{t("orders.estimate")}</span>
                                <span className="text-lg font-bold tabular">{money(total)}</span>
                            </div>
                            <Field label={t("shop.note")} optional>
                                <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder={t("shop.notePlaceholder")} />
                            </Field>
                            {send.error && <Alert tone="danger">{send.error.message}</Alert>}
                            <Button size="lg" fullWidth leftIcon={Send} loading={send.loading} disabled={!cart.length} onClick={() => send.run()}>
                                {t("shop.send")}
                            </Button>
                            <p className="text-center text-xs text-fg-subtle">{t("shop.sendHint")}</p>
                        </div>
                    </Card>
                )}
            </div>
        </div>
    );
}

/** The customer's order requests and what happened to them. */
export function MyOrdersPage() {
    const t = useT();
    useDocumentTitle(t("orders.myTitle"));
    const { can } = useAuth();
    const toast = useToast();
    const [page, setPage] = useState(1);
    const { data, error, loading, reload } = useApiQuery(`/my/orders${qs({ page, limit: 24 })}`, { staleMs: 3_000 });
    const cancel = useAction(async (o) => {
        await api.post(`/my/orders/${o.id}/cancel`, {});
        toast.success(t("orders.cancelled"), o.orderNumber);
        reload();
    });
    return (
        <div>
            <PageHeader
                eyebrow={t("shop.eyebrow")}
                title={t("orders.myTitle")}
                actions={
                    can("portal:products") && (
                        <Button leftIcon={ShoppingCart} to="/my/shop">
                            {t("shop.title")}
                        </Button>
                    )
                }
            />
            {data && (
                <PortalHero tone={data.items.some((o) => o.status === "pending") ? "warning" : "success"} icon={ClipboardList} eyebrow={t("orders.heroEyebrow")} title={t("orders.heroTitle")} subtitle={t("orders.mySubtitle")}>
                    <div className="fit-stats stagger gap-3">
                        <HeroStat label={t("orders.statAll")} value={data.total} />
                        <HeroStat label={t("orders.status.pending")} value={data.items.filter((o) => o.status === "pending").length} tone="text-warning" />
                        <HeroStat label={t("orders.status.approved")} value={data.items.filter((o) => o.status === "approved").length} tone="text-success" />
                        <HeroStat label={t("orders.status.rejected")} value={data.items.filter((o) => o.status === "rejected").length} tone="text-danger" />
                    </div>
                </PortalHero>
            )}
            <Card>
                {cancel.error && (
                    <div className="p-4 pb-0">
                        <Alert tone="danger">{cancel.error.message}</Alert>
                    </div>
                )}
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading || !data ? (
                    <Skeleton className="m-4 h-48" />
                ) : !data.items.length ? (
                    <EmptyState compact icon={ClipboardList} title={t("orders.noneMine")} />
                ) : (
                    <>
                        <div className="fit-cards stagger gap-3.5 p-4">
                            {data.items.map((o) => (
                                <OrderCard
                                    key={o.id}
                                    order={o}
                                    showCustomer={false}
                                    actions={
                                        o.status === "pending" ? (
                                            <Button size="sm" variant="danger-soft" fullWidth leftIcon={Ban} loading={cancel.loading} onClick={() => cancel.run(o)}>
                                                {t("orders.cancel")}
                                            </Button>
                                        ) : o.sale && can("portal:invoices") ? (
                                            <Button size="sm" variant="secondary" fullWidth leftIcon={FileText} to={`/my/invoices/${o.sale}`}>
                                                {o.invoiceNumber}
                                            </Button>
                                        ) : null
                                    }
                                />
                            ))}
                        </div>
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} />
                    </>
                )}
            </Card>
        </div>
    );
}
