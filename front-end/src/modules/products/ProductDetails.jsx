/**
 * Product details: packaging levels, prices, stock breakdown and description of one product.
 */
import { useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Archive, ArchiveRestore, Barcode, Layers3, BellRing, Boxes, CalendarClock, Clock, Coins, PackagePlus, Package, History, ImagePlus, Info, Layers, Pencil, Trash2, Wallet } from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, ErrorState, Segmented, Table, TabPanel, Tabs } from "../../components/ui/index.js";
import { PageSkeleton, ProductThumb } from "./components.jsx";
import { MarginBadge, PackagingLadder, PricesCard, ProfileStats, StockPanel, levelProfit } from "./ProductProfile.jsx";
import { ActivityTable, BatchesTable, MovementsTable } from "./tables.jsx";
import { packedText, useMoney } from "./shared.js";
import { PurgeDialog } from "./RecycleBin.jsx";
import { tx } from "../../i18n/tx.js";

const STOCK_PERMS = ["inventory:receive", "inventory:remove", "inventory:adjust", "partial:open"];
const EDIT_PERMS = ["products:edit", "packaging:manage", "barcodes:manage", "prices:wholesale", "prices:cost", "products:min-stock"];

export default function ProductDetails() {
    const { id } = useParams();
    const [params] = useSearchParams();
    const { can } = useAuth();
    const fmt = useFormat();
    const money = useMoney();
    const toast = useToast();
    const { data, error, reload, setData } = useApiQuery(`/products/${id}`, { staleMs: 5_000 });
    const [tab, setTab] = useState("overview");
    const [batchStatus, setBatchStatus] = useState("active");
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [purgeOpen, setPurgeOpen] = useState(false);
    const navigate = useNavigate();
    const [busy, setBusy] = useState(false);
    const fileRef = useRef(null);
    const p = data?.product;
    useDocumentTitle(p?.productName ?? tx("Product"));
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!p) return <PageSkeleton />;

    const highlighted = params.get("level");
    const refresh = (product) => {
        setData({ product });
        invalidate("/products");
    };
    const act = async (fn, success) => {
        setBusy(true);
        try {
            const res = await fn();
            refresh(res.product);
            toast.success(success);
            return res;
        } catch (err) {
            toast.fromError(err, "That didn't work");
            return false;
        } finally {
            setBusy(false);
        }
    };
    const upload = async (file, levelId) => {
        const form = new FormData();
        form.append("file", file);
        await act(() => api.post(levelId ? `/products/${p.id}/levels/${levelId}/image` : `/products/${p.id}/image`, form), "Image updated");
    };

    const tabs = [
        { value: "overview", label: tx("Overview"), icon: Info },
        { value: "packaging", label: tx("Packaging & prices"), icon: Barcode },
        ...(can("inventory:view-batches") ? [{ value: "batches", label: tx("Batches"), icon: Layers }] : []),
        ...(can("inventory:view-movements") ? [{ value: "movements", label: tx("Movements"), icon: Boxes }, { value: "activity", label: tx("Activity"), icon: History }] : []),
    ];

    return (
        <div>
            <PageHeader
                eyebrow={p.category?.name ?? tx("Product")}
                title={p.productName}
                description={p.isArchived ? tx("Deleted {{v0}}", { v0: fmt.date(p.archivedAt) }) : p.keywords.length ? p.keywords.join(" · ") : undefined}
                actions={
                    <>
                        {!p.isArchived && can("purchases:create") && (
                            <Button leftIcon={PackagePlus} to={`/purchases/new?product=${p.id}`}>
                                {tx("New arrival")}
                            </Button>
                        )}
                        {!p.isArchived && STOCK_PERMS.some(can) && (
                            <Button variant={can("purchases:create") ? "secondary" : undefined} leftIcon={Boxes} to={`/products/${p.id}/stock`}>
                                {tx("Stock")}
                            </Button>
                        )}
                        {!p.isArchived && EDIT_PERMS.some(can) && (
                            <Button variant="secondary" leftIcon={Pencil} to={`/products/${p.id}/edit`}>
                                {tx("Edit")}
                            </Button>
                        )}
                        {!p.isArchived && can("products:delete") && (
                            <Button variant="secondary" leftIcon={Trash2} onClick={() => setDeleteOpen(true)}>
                                {tx("Delete")}
                            </Button>
                        )}
                        {p.isArchived && can("products:restore") && (
                            <Button leftIcon={ArchiveRestore} loading={busy} onClick={() => act(() => api.post(`/products/${p.id}/restore`, {}), "Product restored")}>
                                {tx("Restore")}
                            </Button>
                        )}
                        {p.isArchived && can("products:purge") && (
                            <Button variant="danger" leftIcon={Trash2} onClick={() => setPurgeOpen(true)}>
                                {tx("Delete permanently")}
                            </Button>
                        )}
                    </>
                }
            />
            {p.isArchived && (
                <Alert tone="warning" className="mb-6" title={tx("This product is in the Recycle Bin")}>
                    {p.deletedBy?.name ? tx("Deleted by {{v0}} on {{v1}}.", { v0: p.deletedBy.name, v1: fmt.dateTime(p.deletedAt) }) + " " : ""}
                    {tx("Its history and stock are kept, but it can't be sold, bought or adjusted until it's restored.")}
                </Alert>
            )}

            <ProfileStats product={p} />

            <Tabs items={tabs} value={tab} onChange={setTab} idBase="product" label={tx("Product sections")} className="mb-6" />

            <TabPanel idBase="product" value={tab}>
                {tab === "overview" && (
                    <div className="grid gap-6 lg:grid-cols-3">
                        <div className="space-y-6 lg:col-span-2">
                            <StockPanel product={p} />
                            <PricesCard product={p} />
                        </div>
                        <Card className="overflow-hidden">
                            {/* Photo: fixed frame, actions float on top */}
                            <div className="relative aspect-[16/10] bg-gradient-to-br from-accent/15 via-surface-2 to-info/15">
                                {p.imageUrl ? (
                                    <img src={p.imageUrl} alt={p.productName} className="absolute inset-0 size-full object-cover" />
                                ) : (
                                    <div className="absolute inset-0 grid place-items-center">
                                        <span className="tone-accent tone-tile grid size-16 place-items-center rounded-2xl">
                                            <Package className="size-8" aria-hidden />
                                        </span>
                                    </div>
                                )}
                                {can("products:images") && !p.isArchived && (
                                    <div className="absolute end-3 bottom-3 flex flex-wrap justify-end gap-2">
                                        {p.imageUrl && (
                                            <Button size="sm" variant="secondary" leftIcon={Trash2} className="shadow-pop" onClick={() => act(() => api.del(`/products/${p.id}/image`), "Image removed")}>
                                                {tx("Remove")}
                                            </Button>
                                        )}
                                        <Button size="sm" variant="secondary" leftIcon={ImagePlus} className="shadow-pop" loading={busy} onClick={() => fileRef.current?.click()}>
                                            {p.imageUrl ? tx("Change image") : tx("Add image")}
                                        </Button>
                                        <input
                                            ref={fileRef}
                                            type="file"
                                            accept="image/png,image/jpeg,image/webp,image/gif"
                                            className="sr-only"
                                            tabIndex={-1}
                                            onChange={(e) => {
                                                const f = e.target.files?.[0];
                                                e.target.value = "";
                                                if (f) upload(f);
                                            }}
                                        />
                                    </div>
                                )}
                            </div>

                            <div className="space-y-5 p-5">
                                <div className="min-w-0">
                                    <p className="flex flex-wrap items-center gap-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                                        {tx("Product")}
                                        <span className="font-mono normal-case text-fg-subtle">#{p.code}</span>
                                    </p>
                                    <h3 className="mt-1 text-lg leading-snug font-bold break-words text-fg">{p.productName}</h3>
                                </div>

                                {("averageCost" in p || "inventoryValue" in p) && (
                                    <div className="grid grid-cols-2 gap-3">
                                        {"averageCost" in p && <ValueTile icon={Coins} className="bg-info-soft text-info" label={tx("Average cost")} value={money(p.averageCost, { cost: true })} hint={`/ ${p.baseUnit}`} />}
                                        {"inventoryValue" in p && <ValueTile icon={Wallet} className="bg-success-soft text-success" label={tx("Stock value")} value={money(p.inventoryValue)} />}
                                    </div>
                                )}

                                <dl className="divide-y divide-line rounded-xl border border-line">
                                    <DetailRow icon={Package} label={tx("Base unit")} value={p.baseUnit} />
                                    <DetailRow icon={BellRing} label={tx("Minimum stock")} value={p.minimumStockQuantity ? `${fmt.number(p.minimumStockQuantity)} ${p.baseUnit}` : <span className="text-fg-muted">{tx("Alerts off")}</span>} />
                                    <DetailRow icon={CalendarClock} label={tx("Expiry tracking")} value={<Badge tone={p.tracksExpiry ? "success" : "neutral"}>{p.tracksExpiry ? tx("On") : tx("Off")}</Badge>} />
                                    <DetailRow icon={Clock} label={tx("Updated")} value={fmt.date(p.updatedAt)} />
                                </dl>

                                {p.description && <Description text={p.description} />}
                            </div>
                        </Card>
                    </div>
                )}

                {tab === "packaging" && (
                    <div className="space-y-6">
                        <Card>
                            <CardHeader icon={Layers3} title={tx("Packaging hierarchy")} description={tx("Stock is counted in {{v0}}; bigger packaging is made of it.", { v0: p.baseUnit })} />
                            <CardBody>
                                <PackagingLadder product={p} />
                            </CardBody>
                        </Card>
                        <Card>
                            <CardHeader icon={Coins} title={tx("Levels and prices")} description={tx("Prices are set independently for each level.")} />
                            <Table
                                caption={tx("Packaging levels")}
                                columns={[
                                    {
                                        key: "level",
                                        header: tx("Level"),
                                        render: (l) => (
                                            <div className="flex items-center gap-2">
                                                <ProductThumb src={l.imageUrl} name={l.levelName} size="sm" />
                                                <span className="font-medium">{l.levelName}</span>
                                                {l.id === highlighted && <Badge tone="accent">{tx("Scanned")}</Badge>}
                                            </div>
                                        ),
                                    },
                                    { key: "conv", header: tx("Contains"), render: (l) => (l.levelOrder === 0 ? "Base unit" : `${l.conversionToBaseUnit} ${p.baseUnit}`) },
                                    { key: "w", header: tx("Price"), render: (l) => <span className="tabular">{money(l.wholesalePrice)}</span> },
                                    ...(p.levels.some((l) => "costPrice" in l) ? [{ key: "cp", header: tx("Cost price"), render: (l) => <span className="tabular">{l.costPrice ? money(l.costPrice) : "—"}</span> }] : []),
                                    ...("averageCost" in p
                                        ? [{ key: "cost", header: tx("Avg cost"), render: (l) => <span className="tabular text-fg-muted">{p.averageCost ? money(p.averageCost * l.conversionToBaseUnit, { cost: l.levelOrder === 0 }) : "—"}</span> }]
                                        : []),
                                    ...("averageCost" in p || p.levels.some((l) => "costPrice" in l)
                                        ? [
                                              {
                                                  key: "margin",
                                                  header: tx("Profit"),
                                                  render: (l) => {
                                                      const pr = levelProfit(p, l);
                                                      return pr ? (
                                                          <span className="flex items-center gap-2 whitespace-nowrap">
                                                              <span className={pr.profit >= 0 ? "font-semibold text-success tabular" : "font-semibold text-danger tabular"}>{money(pr.profit, { cost: l.levelOrder === 0 })}</span>
                                                              <MarginBadge margin={pr.margin} />
                                                          </span>
                                                      ) : (
                                                          "—"
                                                      );
                                                  },
                                              },
                                          ]
                                        : []),
                                    ...(can("products:images") && !p.isArchived
                                        ? [
                                              {
                                                  key: "img",
                                                  header: <span className="sr-only">{tx("Image")}</span>,
                                                  render: (l) => (
                                                      <label className="cursor-pointer text-sm font-medium text-accent-ink hover:underline">
                                                          {tx("Image")}
                                                          <input
                                                              type="file"
                                                              accept="image/png,image/jpeg,image/webp,image/gif"
                                                              className="sr-only"
                                                              onChange={(e) => {
                                                                  const f = e.target.files?.[0];
                                                                  e.target.value = "";
                                                                  if (f) upload(f, l.id);
                                                              }}
                                                          />
                                                      </label>
                                                  ),
                                              },
                                          ]
                                        : []),
                                ]}
                                rows={[...p.levels].reverse()}
                            />
                        </Card>
                        {p.retiredLevels.length > 0 && (
                            <Card>
                                <CardHeader icon={Archive} title={tx("Retired levels")} description={tx("Removed from the hierarchy but kept because history references them.")} />
                                <CardBody>
                                    <ul className="text-sm text-fg-muted">
                                        {p.retiredLevels.map((r) => (
                                            <li key={r.id}>
                                                {r.levelName} ({r.conversionToBaseUnit} {p.baseUnit}{tx(") — retired")} {fmt.date(r.retiredAt)}
                                            </li>
                                        ))}
                                    </ul>
                                </CardBody>
                            </Card>
                        )}
                    </div>
                )}

                {tab === "batches" && (
                    <Card>
                        <CardHeader icon={Layers} title={tx("Batches")} description={tx("Each delivery keeps its own cost and expiry date.")} />
                        <div className="border-b border-line px-5 py-3">
                            <Segmented
                                label={tx("Batch status")}
                                value={batchStatus}
                                onChange={setBatchStatus}
                                size="sm"
                                options={[
                                    { value: "active", label: tx("In stock") },
                                    { value: "expiring", label: tx("Expiring") },
                                    { value: "expired", label: tx("Expired") },
                                    { value: "depleted", label: tx("Used up") },
                                    { value: "all", label: tx("All") },
                                ]}
                            />
                        </div>
                        <BatchesTable productId={p.id} status={batchStatus} />
                    </Card>
                )}
                {tab === "movements" && (
                    <Card>
                        <CardHeader icon={Boxes} title={tx("Stock movements")} description={tx("Every change to this product's stock, newest first.")} />
                        <MovementsTable productId={p.id} />
                    </Card>
                )}
                {tab === "activity" && (
                    <Card>
                        <CardHeader icon={History} title={tx("Activity")} description={tx("Who changed what on this product, and when.")} />
                        <ActivityTable path={`/products/${p.id}/activity`} showProduct={false} />
                    </Card>
                )}
            </TabPanel>

            <ConfirmDialog
                open={deleteOpen}
                onClose={() => setDeleteOpen(false)}
                loading={busy}
                tone="danger"
                title={tx("Delete {{v0}}?", { v0: p.productName })}
                description={tx("It moves to the Recycle Bin and can be restored from there. Its invoices, purchases and stock history are kept.")}
                confirmLabel={tx("Move to Recycle Bin")}
                confirmText="DELETE"
                onConfirm={async () => {
                    const ok = await act(() => api.post(`/products/${p.id}/delete`, { confirm: true, confirmText: "DELETE" }), "Moved to the Recycle Bin");
                    if (ok) setDeleteOpen(false);
                    return ok;
                }}
            >
                <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl bg-surface-2/70 px-3 py-2.5 text-sm">
                    <dt className="text-fg-muted">{tx("Product")}</dt>
                    <dd className="font-medium text-fg">{p.productName}</dd>
                    {p.code && (
                        <>
                            <dt className="text-fg-muted">{tx("Code")}</dt>
                            <dd className="font-mono text-fg">#{p.code}</dd>
                        </>
                    )}
                    {p.category?.name && (
                        <>
                            <dt className="text-fg-muted">{tx("Category")}</dt>
                            <dd className="text-fg">{p.category.name}</dd>
                        </>
                    )}
                    {p.stock && (
                        <>
                            <dt className="text-fg-muted">{tx("Stock")}</dt>
                            <dd className="text-fg">{p.stock.quantity > 0 ? packedText(p.stock) : tx("None")}</dd>
                        </>
                    )}
                </dl>
                {p.stock?.quantity > 0 && (
                    <Alert tone="warning" className="mb-2" title={tx("This product still has stock")}>
                        {tx("{{v0}} in stock. The stock is not removed or changed: it stays in the inventory while the product is in the Recycle Bin. If it should leave the inventory, adjust the stock first.", { v0: packedText(p.stock) })}
                    </Alert>
                )}
            </ConfirmDialog>
            {purgeOpen && <PurgeDialog product={p} onClose={() => setPurgeOpen(false)} onDone={() => navigate("/products/recycle-bin", { replace: true })} />}
        </div>
    );
}

const ValueTile = ({ icon: Icon, label, value, hint, className }) => (
    <div className={`min-w-0 rounded-xl p-3 ${className}`}>
        <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Icon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{label}</span>
        </p>
        <p className="mt-1.5 text-lg leading-tight font-bold break-words text-fg tabular">
            {value}
            {hint && <span className="ms-1 text-xs font-medium text-fg-muted">{hint}</span>}
        </p>
    </div>
);

const DetailRow = ({ icon: Icon, label, value }) => (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3.5 py-2.5 text-sm">
        <dt className="flex items-center gap-2 text-fg-muted">
            <Icon className="size-4 shrink-0 text-fg-subtle" aria-hidden />
            {label}
        </dt>
        <dd className="font-medium text-fg">{value}</dd>
    </div>
);

/** Long descriptions start folded so the card stays tidy. */
function Description({ text }) {
    const [open, setOpen] = useState(false);
    const long = text.length > 160;
    return (
        <div className="rounded-xl bg-surface-2/70 p-3.5">
            <p className="mb-1 text-xs font-semibold tracking-wide text-fg-muted uppercase">{tx("Description")}</p>
            <p className={`text-sm leading-relaxed whitespace-pre-wrap text-fg ${long && !open ? "line-clamp-3" : ""}`}>{text}</p>
            {long && (
                <button type="button" onClick={() => setOpen((v) => !v)} className="mt-1.5 text-sm font-semibold text-accent hover:underline">
                    {open ? tx("Show less") : tx("Show more")}
                </button>
            )}
        </div>
    );
}

