import { useState } from "react";
import { DatabaseBackup, Download, HardDriveDownload, History, RotateCcw, Trash2 } from "lucide-react";
import { api } from "../../lib/api.js";
import { useAction, useApiQuery } from "../../hooks/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Badge, Button, Card, CardHeader, ConfirmDialog, Dialog, EmptyState, Field, IconButton, Input, Skeleton, Table } from "../../components/ui/index.js";
import { tx } from "../../i18n/tx.js";

const KIND = { manual: { tone: "accent", label: "Manual" }, automatic: { tone: "success", label: "Automatic" }, "before-restore": { tone: "warning", label: "Before restore" } };
const mb = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** System → Backups (super admin only). */
export function BackupsCard() {
    const fmt = useFormat();
    const toast = useToast();
    const { data, loading, reload } = useApiQuery("/admin/backups", { staleMs: 5_000 });
    const [restoring, setRestoring] = useState(null);
    const [deleting, setDeleting] = useState(null);
    const [now] = useState(() => Date.now());

    const create = useAction(async () => {
        const res = await api.post("/admin/backups");
        toast.success(tx("Backup created"), `${res.backup.documents} ${tx("records")} · ${res.backup.files} ${tx("files")} · ${mb(res.backup.sizeBytes)}`);
        reload();
    });
    const remove = useAction(async () => {
        await api.del(`/admin/backups/${encodeURIComponent(deleting.name)}`);
        toast.success(tx("Backup deleted"));
        setDeleting(null);
        reload();
    });

    const items = data?.items ?? [];
    const latest = items[0];
    const columns = [
        { key: "date", header: tx("Date"), render: (b) => <span className="whitespace-nowrap">{fmt.dateTime(b.createdAt)}</span> },
        { key: "kind", header: tx("Type"), render: (b) => <Badge tone={KIND[b.kind]?.tone ?? "neutral"}>{tx(KIND[b.kind]?.label ?? b.kind)}</Badge> },
        { key: "size", header: tx("Size"), render: (b) => <span className="tabular">{mb(b.sizeBytes)}</span> },
        { key: "content", header: tx("Contains"), hideBelow: "md", render: (b) => (b.documents !== undefined ? <span className="text-fg-muted tabular">{b.documents} {tx("records")} · {b.files} {tx("files")}</span> : "—") },
        { key: "by", header: tx("By"), hideBelow: "lg", render: (b) => b.by ?? "—" },
        {
            key: "actions",
            header: <span className="sr-only">{tx("Actions")}</span>,
            className: "text-right",
            render: (b) => (
                <div className="flex justify-end gap-1">
                    <Button size="xs" variant="secondary" leftIcon={Download} href={`/api/admin/backups/${encodeURIComponent(b.name)}/download`} download>
                        {tx("Download")}
                    </Button>
                    <Button size="xs" variant="ghost" leftIcon={RotateCcw} onClick={() => setRestoring(b)}>
                        {tx("Restore")}
                    </Button>
                    <IconButton icon={Trash2} label={tx("Delete")} size="sm" variant="ghost" onClick={() => setDeleting(b)} />
                </div>
            ),
        },
    ];

    return (
        <Card className="lg:col-span-3">
            <CardHeader
                icon={DatabaseBackup}
                title={tx("Backups")}
                description={tx("A full copy of the store — products, stock, sales, customers, debts, suppliers, cash, accounts and images — in one file.")}
                action={
                    <Button leftIcon={HardDriveDownload} loading={create.loading || data?.running === "backup"} onClick={() => create.run()}>
                        {tx("Back up now")}
                    </Button>
                }
            />
            <div className="space-y-4 p-5">
                {create.error && <Alert tone="danger">{create.error.message}</Alert>}
                <div className="grid gap-3 sm:grid-cols-3">
                    <Fact label={tx("Last backup")} value={latest ? fmt.relative(latest.createdAt) : tx("Never")} tone={!latest || now - new Date(latest.createdAt).getTime() > 2 * 86_400_000 ? "text-danger" : "text-fg"} />
                    <Fact label={tx("Automatic backups")} value={data ? (data.settings.automatic ? tx("Every day · keeps the last {{v0}}", { v0: data.settings.keep }) : tx("Off")) : "…"} />
                    <Fact label={tx("Next automatic backup")} value={data?.settings.nextAutomaticAt ? fmt.relative(data.settings.nextAutomaticAt) : "—"} />
                </div>
                <Alert tone="info" title={tx("Keep a copy somewhere else")}>
                    {tx("Backups are saved on this computer in")} <code className="rounded bg-surface-2 px-1 text-xs [overflow-wrap:anywhere]">{data?.settings.folder ?? "backups"}</code>.{" "}
                    {tx("Download one at least every week to a USB drive or a cloud folder — if this computer is lost or broken, that copy is how you get the store back.")}
                </Alert>
            </div>
            {loading ? (
                <Skeleton className="m-5 h-32" />
            ) : (
                <Table caption={tx("Backups")} columns={columns} rows={items.map((b) => ({ ...b, id: b.name }))} empty={<EmptyState compact icon={History} title={tx("No backups yet")} description={tx("Press “Back up now” to make the first one.")} />} />
            )}

            {restoring && <RestoreDialog backup={restoring} onClose={() => setRestoring(null)} />}
            <ConfirmDialog
                open={Boolean(deleting)}
                onClose={() => {
                    setDeleting(null);
                    remove.reset();
                }}
                onConfirm={() => remove.run()}
                loading={remove.loading}
                tone="danger"
                title={tx("Delete this backup?")}
                description={deleting && `${fmt.dateTime(deleting.createdAt)} · ${mb(deleting.sizeBytes)} — ${tx("this file is removed for good.")}`}
                confirmLabel={tx("Delete")}
            >
                {remove.error && <Alert tone="danger">{remove.error.message}</Alert>}
            </ConfirmDialog>
        </Card>
    );
}

const Fact = ({ label, value, tone = "text-fg" }) => (
    <div className="rounded-xl border border-line p-3">
        <p className="text-xs text-fg-subtle uppercase">{label}</p>
        <p className={`text-sm font-semibold ${tone}`}>{value}</p>
    </div>
);

function RestoreDialog({ backup, onClose }) {
    const fmt = useFormat();
    const [confirm, setConfirm] = useState("");
    const run = useAction(async () => {
        await api.post(`/admin/backups/${backup.name}/restore`, { confirm });
        // Everything — including sign-in sessions — is now as it was in the backup.
        window.location.assign("/sign-in");
    });
    return (
        <Dialog
            open
            onClose={onClose}
            icon={RotateCcw}
            title={tx("Restore this backup?")}
            description={fmt.dateTime(backup.createdAt)}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button variant="danger" loading={run.loading} disabled={confirm !== "RESTORE"} onClick={() => run.run()}>
                        {tx("Restore")}
                    </Button>
                </>
            }
        >
            <div className="space-y-3 pb-2">
                <Alert tone="warning">{tx("All current data is replaced by the data in this backup. Anything recorded after it was made — sales, payments, stock — will be gone. A safety backup of the current data is made first, so this can be undone.")}</Alert>
                <p className="text-sm text-fg-muted">{tx("Everyone, including you, will need to sign in again.")}</p>
                {run.error && <Alert tone="danger">{run.error.message}</Alert>}
                <Field label={tx("Type RESTORE to confirm")}>
                    <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} />
                </Field>
            </div>
        </Dialog>
    );
}
