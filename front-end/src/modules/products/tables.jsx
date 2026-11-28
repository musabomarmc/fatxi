/**
 * Tables shared by the product pages: batches, stock movements and employee activity.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, History, Layers, PackageOpen, Undo2 } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useApiQuery } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Field, Pagination, SkeletonList, Table, Textarea } from "../../components/ui/index.js";
import { ExpiryBadge } from "./components.jsx";
import { MOVEMENT_LABELS, actionLabel, reasonLabel, useMoney } from "./shared.js";
import { translated, tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";

/* Batches ────────────────────────────────────────────────────────────────────────────── */

export function BatchesTable({ productId, status = "active", showProduct = false, limit = 10 }) {
    const fmt = useFormat();
    const money = useMoney();
    const { can } = useAuth();
    const [page, setPage] = useState(1);
    const { data, error, loading, fetching, reload } = useApiQuery(`/inventory/batches${qs({ productId, status, page, limit })}`, { staleMs: 10_000 });
    if (error && !data) return <ErrorState compact error={error} onRetry={reload} />;
    if (loading) return <SkeletonList rows={4} className="p-5" />;

    const columns = [
        {
            key: "batch",
            header: tx("Batch"),
            render: (b) => (
                <div className="min-w-0">
                    <p className="font-medium text-fg tabular">{b.batchNumber}</p>
                    {showProduct && (
                        <Link to={`/products/${b.product.id}`} onClick={(e) => e.stopPropagation()} className="block truncate text-xs text-accent-ink hover:underline">
                            {b.product.productName}
                        </Link>
                    )}
                    <p className="text-xs text-fg-muted">
                        {b.source === "receipt" ? tx("Received") : b.source === "return" ? tx("Returned") : tx("Adjustment")} {fmt.date(b.receivedAt)} · {b.receivedBy.name}
                    </p>
                </div>
            ),
        },
        {
            key: "qty",
            header: tx("Remaining"),
            render: (b) => (
                <div>
                    <p className="font-medium tabular">
                        {fmt.number(b.remainingQuantity)} / {fmt.number(b.receivedQuantity)} {b.baseUnit}
                    </p>
                    {b.receivedLevel && (
                        <p className="text-xs text-fg-muted">
                            {tx("as")} {b.receivedLevel.quantity} × {b.receivedLevel.levelName} (×{b.receivedLevel.conversionToBaseUnit})
                        </p>
                    )}
                </div>
            ),
        },
        { key: "expiry", header: tx("Expiry"), render: (b) => (b.expiresAt ? <ExpiryBadge status={b.expiryStatus} date={b.expiresAt} /> : <span className="text-fg-subtle">—</span>) },
        ...(can("inventory:view-cost")
            ? [{ key: "cost", header: tx("Unit cost"), hideBelow: "md", render: (b) => <span className="tabular">{money(b.unitCost, { cost: true })}</span> }]
            : []),
        { key: "ref", header: tx("Supplier / ref."), hideBelow: "lg", render: (b) => <span className="text-fg-muted">{[b.supplierName, b.referenceNumber].filter(Boolean).join(" · ") || "—"}</span> },
    ];
    return (
        <>
            <Table caption={tx("Inventory batches")} columns={columns} rows={data.items} loading={fetching} empty={<EmptyState compact icon={Layers} title={tx("No batches")} description={tx("Batches appear when stock is received.")} />} />
            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={tx("batches")} />
        </>
    );
}

/* Movements ──────────────────────────────────────────────────────────────────────────── */

const DIRECTION_ICON = { 1: ArrowDownLeft, "-1": ArrowUpRight, 0: PackageOpen };

export function MovementsTable({ productId, type, showProduct = false, limit = 10 }) {
    const fmt = useFormat();
    const money = useMoney();
    const toast = useToast();
    const { can } = useAuth();
    const [page, setPage] = useState(1);
    const [reverse, setReverse] = useState(null);
    const [notes, setNotes] = useState("");
    const [busy, setBusy] = useState(false);
    const path = `/inventory/movements${qs({ productId, type, page, limit })}`;
    const { data, error, loading, fetching, reload } = useApiQuery(path, { staleMs: 10_000 });
    if (error && !data) return <ErrorState compact error={error} onRetry={reload} />;
    if (loading) return <SkeletonList rows={4} className="p-5" />;

    const canReverse = (m) => m.type !== "REVERSAL" && m.direction !== 0 && !m.reversedBy && can("inventory:adjust") && can(`${m.operationKind}:edit`);
    const doReverse = async () => {
        setBusy(true);
        try {
            await api.post(`/inventory/movements/${reverse.id}/reverse`, { notes });
            invalidate("/inventory");
            invalidate("/products");
            toast.success(tx("Movement reversed"));
            setReverse(null);
            setNotes("");
        } catch (err) {
            toast.fromError(err, "Couldn't reverse the movement");
            return false;
        } finally {
            setBusy(false);
        }
    };

    const columns = [
        {
            key: "type",
            header: tx("Movement"),
            render: (m) => {
                const Icon = DIRECTION_ICON[m.direction];
                return (
                    <div className="flex min-w-0 items-start gap-2">
                        <Icon className={m.direction > 0 ? "mt-0.5 size-4 text-success" : m.direction < 0 ? "mt-0.5 size-4 text-danger" : "mt-0.5 size-4 text-fg-subtle"} aria-hidden />
                        <div className="min-w-0">
                            <p className="font-medium text-fg">
                                {MOVEMENT_LABELS[m.type]}
                                {m.reasonCode && <span className="font-normal text-fg-muted"> · {reasonLabel(m.reasonCode)}</span>}
                            </p>
                            {showProduct && (
                                <Link to={`/products/${m.product.id}`} className="block truncate text-xs text-accent-ink hover:underline">
                                    {m.product.productName}
                                </Link>
                            )}
                            <p className="text-xs text-fg-muted">
                                {fmt.dateTime(m.createdAt)} · {m.actor.name}
                            </p>
                            {m.notes && <p className="text-xs text-fg-subtle">“{translateServer(m.notes)}”</p>}
                        </div>
                    </div>
                );
            },
        },
        {
            key: "qty",
            header: tx("Quantity"),
            render: (m) => (
                <div>
                    <p className="font-medium tabular">
                        {m.direction < 0 ? "−" : m.direction > 0 ? "+" : ""}
                        {m.quantity} {m.level?.levelName}
                    </p>
                    <p className="text-xs text-fg-muted">
                        {fmt.number(m.quantityBase)} {tx("base · ×")}{m.level?.conversionToBaseUnit} · <Badge className="ml-0.5">{m.operationKind}</Badge>
                    </p>
                </div>
            ),
        },
        { key: "balance", header: tx("Stock"), hideBelow: "sm", render: (m) => <span className="whitespace-nowrap tabular text-fg-muted">{fmt.number(m.previousQuantity)} → <span className="text-fg">{fmt.number(m.newQuantity)}</span></span> },
        ...(can("inventory:view-cost") ? [{ key: "value", header: tx("Value"), hideBelow: "lg", render: (m) => <span className="tabular">{money(m.valueChange, { cost: true })}</span> }] : []),
        {
            key: "actions",
            header: <span className="sr-only">{tx("Actions")}</span>,
            className: "text-right",
            render: (m) =>
                m.reversedBy ? (
                    <Badge tone="neutral">{tx("Reversed")}</Badge>
                ) : canReverse(m) ? (
                    <Button size="sm" variant="ghost" leftIcon={Undo2} onClick={() => setReverse(m)}>
                        {tx("Reverse")}
                    </Button>
                ) : null,
        },
    ];

    return (
        <>
            <Table caption={tx("Stock movements")} columns={columns} rows={data.items} loading={fetching} empty={<EmptyState compact icon={History} title={tx("No movements yet")} />} />
            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={tx("movements")} />
            <ConfirmDialog
                open={Boolean(reverse)}
                onClose={() => setReverse(null)}
                onConfirm={doReverse}
                loading={busy}
                tone="warning"
                title={tx("Reverse this movement?")}
                description={reverse && tx("{{v0}} of {{v1}} {{v2}} will be undone with a new reversal movement. The original stays in the history.", { v0: MOVEMENT_LABELS[reverse.type], v1: reverse.quantity, v2: reverse.level?.levelName })}
                confirmLabel={tx("Reverse")}
            >
                <Field label={tx("Reason")} hint={tx("Required — explain the correction")}>
                    <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
                </Field>
            </ConfirmDialog>
        </>
    );
}

/* Activity ───────────────────────────────────────────────────────────────────────────── */

/** Readable "before → after" values: plain words instead of raw data. */
const FIELD_LABELS = translated({ quantity: "Quantity", batchNumber: "Batch", batches: "Batches", expiresAt: "Expires", reasonCode: "Reason", permissions: "Permissions", levels: "Packaging", minimumStockQuantity: "Minimum stock", wholesalePrice: "Price", costPrice: "Cost price", level: "Level", productName: "Name", description: "Description", archived: "Archived", inRecycleBin: "In Recycle Bin", permanentlyDeleted: "Deleted permanently", email: "Email" });
const fmtScalar = (k, v) => {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "boolean") return v ? tx("Yes") : tx("No");
    if (k === "expiresAt" && /^\d{4}-\d{2}-\d{2}/.test(String(v))) return String(v).slice(0, 10);
    if (k === "reasonCode") return reasonLabel(v);
    if (k === "permissions" && Array.isArray(v)) return v.length ? v.join(", ") : tx("None");
    if (Array.isArray(v)) return v.map((x) => (typeof x === "object" ? Object.values(x).filter((y) => y !== null && y !== undefined).join(" ") : x)).join(", ");
    if (typeof v === "object") return Object.entries(v).map(([kk, vv]) => fmtScalar(kk, vv)).filter(Boolean).join(" ");
    return String(v);
};
export const fmtValue = (v) => {
    if (v === null || v === undefined) return "—";
    if (Array.isArray(v)) return fmtScalar("", v) || "—";
    if (typeof v !== "object") return String(v);
    const parts = Object.entries(v).map(([k, val]) => {
        const shown = fmtScalar(k, val);
        return shown === null ? null : `${FIELD_LABELS[k] ?? k}: ${shown}`;
    }).filter(Boolean);
    return parts.length ? parts.join(" · ") : "—";
};

export function ActivityTable({ path, showProduct = true, showTarget = false }) {
    const fmt = useFormat();
    const [page, setPage] = useState(1);
    const sep = path.includes("?") ? "&" : "?";
    const { data, error, loading, fetching, reload } = useApiQuery(`${path}${sep}page=${page}&limit=15`, { staleMs: 10_000 });
    if (error && !data) return <ErrorState compact error={error} onRetry={reload} />;
    if (loading) return <SkeletonList rows={4} className="p-5" />;
    const columns = [
        {
            key: "what",
            header: tx("Activity"),
            render: (a) => (
                <div className="min-w-0">
                    <p className="font-medium text-fg">
                        {actionLabel(a.action)} {a.status !== "success" && <Badge tone="danger">{a.status}</Badge>}
                    </p>
                    {showProduct && a.product && (
                        <Link to={`/products/${a.product.id}`} className="block truncate text-xs text-accent-ink hover:underline">
                            {a.product.productName}
                        </Link>
                    )}
                    {showTarget && a.targetUser && <p className="text-xs text-fg-muted">{tx("Employee:")} {a.targetUser.name}</p>}
                    {(a.levelName || a.quantity !== null) && (
                        <p className="text-xs text-fg-muted">
                            {a.quantity ?? ""} {a.levelName ?? ""}
                        </p>
                    )}
                    {a.notes && <p className="text-xs text-fg-subtle">{translateServer(a.notes)}</p>}
                </div>
            ),
        },
        { key: "who", header: tx("By"), render: (a) => <span className="whitespace-nowrap">{a.actor.name}</span> },
        {
            key: "change",
            header: tx("Change"),
            hideBelow: "md",
            render: (a) => (
                <p className="max-w-sm text-xs text-fg-muted [overflow-wrap:anywhere]">
                    {fmtValue(a.previousValue)} → {fmtValue(a.newValue)}
                </p>
            ),
        },
        { key: "when", header: tx("When"), hideBelow: "sm", render: (a) => <span className="whitespace-nowrap text-fg-muted">{fmt.dateTime(a.createdAt)}</span> },
    ];
    return (
        <>
            <Table caption={tx("Activity")} columns={columns} rows={data.items} loading={fetching} empty={<EmptyState compact icon={History} title={tx("No activity")} />} />
            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={tx("entries")} />
        </>
    );
}
