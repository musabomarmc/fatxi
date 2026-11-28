/**
 * Support inbox for staff: read and answer contact-form requests.
 */
import { useState } from "react";
import { Inbox, Ticket } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Badge, Button, Card, Dialog, EmptyState, ErrorState, Pagination, Segmented, Table } from "../../components/ui/index.js";
import { tx } from "../../i18n/tx.js";

/* ─── Support tickets ───────────────────────────────────────────────────────── */

const STATUS_TONE = { open: "warning", in_progress: "accent", resolved: "success" };
const STATUS_LABEL = { open: "Open", in_progress: "In progress", resolved: "Resolved" };

export default function SupportInbox() {
    useDocumentTitle(tx("Support tickets"));
    const fmt = useFormat();
    const toast = useToast();
    const { can } = useAuth();
    const [status, setStatus] = useState("all");
    const [page, setPage] = useState(1);
    const [open, setOpen] = useState(null);
    const { data, error, loading, fetching, reload, setData } = useApiQuery(`/support/tickets${qs({ status, page, limit: 10 })}`, { staleMs: 5_000 });

    const update = useAction(async (ticket, next) => {
        try {
            await api.patch(`/support/tickets/${ticket.id}`, { status: next });
            setData((d) => ({ ...d, items: d.items.map((t) => (t.id === ticket.id ? { ...t, status: next } : t)) }));
            setOpen((o) => (o && o.id === ticket.id ? { ...o, status: next } : o));
            invalidate("/support/tickets");
                        toast.success(tx("Ticket marked {{v0}}", { v0: STATUS_LABEL[next].toLowerCase() }));
        } catch (err) {
            toast.fromError(err, "Couldn't update ticket");
        }
    });

    const columns = [
        {
            key: "subject",
            header: tx("Request"),
            render: (t) => (
                <div className="min-w-0">
                    <p className="truncate font-medium text-fg">{t.subject}</p>
                    <p className="truncate text-xs text-fg-muted">
                        {t.name ? `${t.name} · ` : ""}
                        {t.email}
                    </p>
                </div>
            ),
        },
        { key: "category", header: tx("Category"), hideBelow: "sm", render: (t) => <Badge className="capitalize">{t.category}</Badge> },
        { key: "status", header: tx("Status"), render: (t) => <Badge tone={STATUS_TONE[t.status]}>{STATUS_LABEL[t.status]}</Badge> },
        { key: "createdAt", header: tx("Received"), hideBelow: "md", render: (t) => <span className="whitespace-nowrap text-fg-muted">{fmt.relative(t.createdAt)}</span> },
    ];

    return (
        <div>
            <PageHeader eyebrow={tx("Support")} title={tx("Support inbox")} description={tx("Messages sent from the Help Center contact form.")} />
            <Card>
                <div className="border-b border-line p-4">
                    <Segmented
                        label={tx("Status")}
                        value={status}
                        onChange={(v) => {
                            setStatus(v);
                            setPage(1);
                        }}
                        options={[
                            { value: "all", label: tx("All") },
                            { value: "open", label: tx("Open") },
                            { value: "in_progress", label: tx("In progress") },
                            { value: "resolved", label: tx("Resolved") },
                        ]}
                    />
                </div>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading ? (
                    <div className="space-y-2 p-5">
                        {Array.from({ length: 5 }, (_, i) => (
                            <div key={i} className="skeleton h-12" />
                        ))}
                    </div>
                ) : (
                    <>
                        <Table caption={tx("Support tickets")} columns={columns} rows={data.items} loading={fetching} onRowClick={setOpen} empty={<EmptyState compact icon={Inbox} title={tx("No tickets")} description={tx("New contact-form messages will appear here.")} />} />
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={tx("tickets")} />
                    </>
                )}
            </Card>
            <Dialog
                open={Boolean(open)}
                onClose={() => setOpen(null)}
                icon={Ticket}
                size="lg"
                title={open?.subject}
                description={open && `${open.name || "Anonymous"} <${open.email}> · ${fmt.dateTime(open.createdAt)} · ${open.category}`}
                footer={
                    open &&
                    can("support:manage") && (
                        <>
                            <a href={`mailto:${open.email}?subject=${encodeURIComponent(`Re: ${open.subject}`)}`} className="inline-flex h-10 items-center justify-center rounded-xl border border-line px-4 text-sm font-medium text-fg hover:bg-surface-2">
                                {tx("Reply by email")}
                            </a>
                            {open.status !== "in_progress" && open.status !== "resolved" && (
                                <Button variant="secondary" onClick={() => update.run(open, "in_progress")} loading={update.loading}>
                                    {tx("Mark in progress")}
                                </Button>
                            )}
                            {open.status !== "resolved" ? (
                                <Button onClick={() => update.run(open, "resolved")} loading={update.loading}>
                                    {tx("Mark resolved")}
                                </Button>
                            ) : (
                                <Button variant="secondary" onClick={() => update.run(open, "open")} loading={update.loading}>
                                    {tx("Reopen")}
                                </Button>
                            )}
                        </>
                    )
                }
            >
                {open && (
                    <div className="pb-2">
                        <Badge tone={STATUS_TONE[open.status]} className="mb-3">
                            {STATUS_LABEL[open.status]}
                        </Badge>
                        <p className="text-sm leading-relaxed whitespace-pre-wrap text-fg">{open.message}</p>
                    </div>
                )}
            </Dialog>
        </div>
    );
}
