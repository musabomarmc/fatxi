import { useNavigate, useSearchParams } from "react-router-dom";
import { PackageCheck } from "lucide-react";
import { qs } from "../../lib/api.js";
import { useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Card, EmptyState, ErrorState, Pagination, Segmented, Select, SkeletonList, Table } from "../../components/ui/index.js";
import { ProductThumb, StockBadge } from "./components.jsx";
import { BatchesTable, MovementsTable } from "./tables.jsx";
import { MOVEMENT_LABELS, packedText, useProductsMeta } from "./shared.js";
import { tx } from "../../i18n/tx.js";

/** Small hook: one URL search param as state. */
function useParam(name, fallback) {
    const [params, setParams] = useSearchParams();
    const value = params.get(name) ?? fallback;
    const set = (v) => {
        const next = new URLSearchParams(params);
        if (v && v !== fallback) next.set(name, v);
        else next.delete(name);
        setParams(next, { replace: true });
    };
    return [value, set];
}

export function BatchesPage() {
    useDocumentTitle(tx("Inventory batches"));
    const [status, setStatus] = useParam("status", "active");
    return (
        <div>
            <PageHeader eyebrow={tx("Inventory")} title={tx("Inventory batches")} description={tx("Every delivery is a batch with its own quantity, cost and expiry date.")} />
            <Card>
                <div className="border-b border-line p-4">
                    <Segmented
                        label={tx("Batch status")}
                        value={status}
                        onChange={setStatus}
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
                <BatchesTable key={status} status={status} showProduct limit={20} />
            </Card>
        </div>
    );
}

export function MovementsPage() {
    useDocumentTitle(tx("Stock movements"));
    const [type, setType] = useParam("type", "");
    return (
        <div>
            <PageHeader eyebrow={tx("Inventory")} title={tx("Stock movement history")} description={tx("Every change to stock, who made it, and the conversion factor used. History can't be edited — mistakes are corrected with reversals.")} />
            <Card>
                <div className="border-b border-line p-4 sm:max-w-xs">
                    <Select aria-label={tx("Movement type")} value={type} onChange={(e) => setType(e.target.value)} options={[{ value: "", label: tx("All movement types") }, ...Object.entries(MOVEMENT_LABELS).filter(([k]) => k !== "STOCK_TRANSFER").map(([value, label]) => ({ value, label }))]} />
                </div>
                <MovementsTable key={type} type={type || undefined} showProduct limit={20} />
            </Card>
        </div>
    );
}

export function LowStockPage() {
    useDocumentTitle(tx("Low stock"));
    const fmt = useFormat();
    const navigate = useNavigate();
    const [status, setStatus] = useParam("status", "low");
    const [page, setPage] = useParam("page", "1");
    const { data, error, loading, fetching, reload } = useApiQuery(`/inventory/low-stock${qs({ status, page, limit: 20 })}`, { staleMs: 10_000 });
    const columns = [
        {
            key: "product",
            header: tx("Product"),
            render: (p) => (
                <div className="flex items-center gap-3">
                    <ProductThumb src={p.imageUrl} name={p.productName} size="sm" />
                    <span className="font-medium">{p.productName}</span>
                </div>
            ),
        },
        { key: "stock", header: tx("Stock"), render: (p) => <span className="tabular">{packedText(p.stock)}</span> },
        { key: "total", header: tx("Total"), hideBelow: "md", render: (p) => <span className="tabular text-fg-muted">{fmt.number(p.stock.quantity)} {p.baseUnit}</span> },
        { key: "min", header: tx("Minimum"), render: (p) => <span className="tabular text-fg-muted">{fmt.number(p.minimumStockQuantity)}</span> },
        { key: "status", header: tx("Status"), render: (p) => <StockBadge status={p.stock.status} /> },
    ];
    return (
        <div>
            <PageHeader eyebrow={tx("Inventory")} title={tx("Stock alerts")} description={tx("Low stock is below the product's minimum; out of stock means none left. Products with a minimum of 0 never show as low.")} />
            <Card>
                <div className="border-b border-line p-4">
                    <Segmented
                        label={tx("Alert")}
                        value={status}
                        onChange={(v) => {
                            setStatus(v);
                        }}
                        options={[
                            { value: "low", label: tx("Low stock") },
                            { value: "out", label: tx("Out of stock") },
                        ]}
                    />
                </div>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading ? (
                    <SkeletonList rows={5} className="p-5" />
                ) : (
                    <>
                        <Table caption={tx("Stock alerts")} columns={columns} rows={data.items} loading={fetching} onRowClick={(p) => navigate(`/products/${p.id}`)} empty={<EmptyState compact icon={PackageCheck} title={status === "low" ? tx("Nothing is running low") : tx("Nothing is out of stock")} />} />
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={(p) => setPage(String(p))} label={tx("products")} />
                    </>
                )}
            </Card>
        </div>
    );
}

export function ExpiringPage() {
    useDocumentTitle(tx("Expiring stock"));
    const meta = useProductsMeta();
    const [status, setStatus] = useParam("status", "expiring");
    return (
        <div>
            <PageHeader eyebrow={tx("Inventory")} title={tx("Expiring & expired stock")} description={tx("Batches expiring within {{v0}} days, and expired batches that still have stock. Expired stock is excluded from normal removals.", { v0: meta.expiryWarningDays })} />
            <Card>
                <div className="border-b border-line p-4">
                    <Segmented
                        label={tx("Expiry")}
                        value={status}
                        onChange={setStatus}
                        options={[
                            { value: "expiring", label: tx("Expiring soon") },
                            { value: "expired", label: tx("Expired") },
                        ]}
                    />
                </div>
                <BatchesTable key={status} status={status} showProduct limit={20} />
            </Card>
        </div>
    );
}
