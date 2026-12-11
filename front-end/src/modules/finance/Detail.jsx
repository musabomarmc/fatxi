import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Ban, ExternalLink, History, Paperclip } from "lucide-react";
import { api } from "../../lib/api.js";
import { useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Badge, Button, Card, CardBody, ErrorState, Skeleton } from "../../components/ui/index.js";
import { DocumentHeader, PrintBar } from "../sales/components.jsx";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";
import { VoidDialog } from "./Dialogs.jsx";
import { classLabel, documentLink, refreshFinance, typeLabel, useAccountLabel, useMoney } from "./shared.jsx";

const Row = ({ label, children }) => (
    <div className="grid grid-cols-[10rem_minmax(0,1fr)] gap-3 border-b border-line/60 py-2 text-sm last:border-0">
        <dt className="text-fg-muted">{label}</dt>
        <dd className="min-w-0 text-fg">{children ?? "—"}</dd>
    </div>
);

const EVENT = { recorded: () => tx("Recorded"), attachment: () => tx("Document added"), voided: () => tx("Voided") };

/** The full statement of one transaction: every line it made, the balance before and after, its source and history. */
export function MovementDetail() {
    const { source, id } = useParams();
    const money = useMoney();
    const fmt = useFormat();
    const account = useAccountLabel();
    const { can } = useAuth();
    const toast = useToast();
    const [voiding, setVoiding] = useState(false);
    const [uploading, setUploading] = useState(false);
    const { data, error, reload } = useApiQuery(`/finance/movements/${source}/${id}`, { staleMs: 5_000 });
    useDocumentTitle(data ? data.number : tx("Transaction"));
    if (error) return <Card><ErrorState error={error} onRetry={reload} /></Card>;
    if (!data) return <Skeleton className="h-96 rounded-2xl" />;
    const main = data.lines.find((l) => !l.reversal) ?? data.lines[0];
    const t = data.transaction;
    const doc = documentLink(main);
    const upload = async (file) => {
        if (!file) return;
        setUploading(true);
        try {
            const form = new FormData();
            form.append("file", file);
            await api.post(`/finance/transactions/${t.id}/attachments`, form);
            toast.success(tx("Document added"));
            refreshFinance();
            reload();
        } catch (err) {
            toast.error(err.message);
        } finally {
            setUploading(false);
        }
    };
    return (
        <div className="mx-auto max-w-4xl">
            <PrintBar>
                {doc && source !== "finance" && (
                    <Button variant="secondary" leftIcon={ExternalLink} to={doc}>
                        {tx("Open the original")}
                    </Button>
                )}
                {t && !t.voided && can("finance:void") && (
                    <Button variant="danger" leftIcon={Ban} onClick={() => setVoiding(true)}>
                        {tx("Void")}
                    </Button>
                )}
            </PrintBar>
            <Card className="print:border-0 print:shadow-none">
                <CardBody className="space-y-6 p-6 sm:p-8">
                    <DocumentHeader title={tx("Transaction statement")} number={data.number} date={main.at} />
                    {t?.voided && (
                        <Alert tone="warning" title={tx("Voided by {{name}} on {{date}}", { name: t.voidedBy, date: fmt.dateTime(t.voidedAt) })}>
                            {translateServer(t.voidReason)}
                        </Alert>
                    )}
                    <div className="flex flex-wrap items-end justify-between gap-4">
                        <div>
                            <p className="flex flex-wrap items-center gap-2 text-lg font-semibold text-fg">
                                {typeLabel(main.type)}
                                <Badge tone="neutral">{classLabel(main.class)}</Badge>
                            </p>
                            <p className="text-sm text-fg-muted">{main.description || "—"}</p>
                        </div>
                        <p className={cn("text-3xl font-bold tabular", main.direction === "in" ? "text-success" : "text-danger")}>
                            {main.group === "transfer" ? "" : main.direction === "in" ? "+" : "−"}
                            {money(main.amount)}
                        </p>
                    </div>

                    <dl>
                        <Row label={tx("Transaction number")}><span className="font-mono">{data.number}</span></Row>
                        <Row label={tx("Date and time")}>{fmt.dateTime(main.at)}</Row>
                        <Row label={tx("Type")}>{typeLabel(main.type)}</Row>
                        <Row label={tx("Who")}>{main.party?.name ? <>{main.party.name}{t?.party?.phone && <span className="text-fg-muted"> · {t.party.phone}</span>}</> : "—"}</Row>
                        {main.group === "transfer" ? (
                            <>
                                <Row label={tx("From account")}>{account(t?.account ?? main.account)}</Row>
                                <Row label={tx("To account")}>{account(t?.toAccount ?? main.counterAccount)}</Row>
                            </>
                        ) : (
                            <Row label={main.direction === "in" ? tx("Account receiving the money") : tx("Account paying")}>{account(main.account)}</Row>
                        )}
                        <Row label={tx("Reference number")}>{main.reference || "—"}</Row>
                        <Row label={tx("Related documents")}>
                            {doc ? (
                                <Link to={doc} className="font-mono text-accent-ink hover:underline">
                                    {main.document?.number}
                                </Link>
                            ) : (
                                "—"
                            )}
                            {main.related?.length > 0 && <span className="text-fg-muted"> · {main.related.join(", ")}</span>}
                            {t?.relatedDocument && <span className="text-fg-muted"> · {t.relatedDocument}</span>}
                        </Row>
                        {t?.reason && <Row label={tx("Reason / notes")}>{t.reason}</Row>}
                        <Row label={tx("Recorded by")}>{main.recordedBy || "—"}</Row>
                        <Row label={tx("Created")}>{data.createdAt ? fmt.dateTime(data.createdAt) : "—"}</Row>
                        <Row label={tx("Last updated")}>{data.updatedAt ? fmt.dateTime(data.updatedAt) : "—"}</Row>
                    </dl>

                    <div>
                        <p className="mb-2 text-xs font-semibold text-fg-subtle uppercase">{tx("Effect on the accounts")}</p>
                        <div className="overflow-hidden rounded-xl border border-line">
                            <table className="w-full text-sm">
                                <thead className="bg-surface-2/60 text-left text-[11px] tracking-wider text-fg-muted uppercase">
                                    <tr>
                                        <th className="px-4 py-2.5 font-semibold">{tx("Date")}</th>
                                        <th className="px-3 py-2.5 font-semibold">{tx("Account")}</th>
                                        <th className="px-3 py-2.5 text-right font-semibold">{tx("Previous balance")}</th>
                                        <th className="px-3 py-2.5 text-right font-semibold">{tx("Money in")}</th>
                                        <th className="px-3 py-2.5 text-right font-semibold">{tx("Money out")}</th>
                                        <th className="px-4 py-2.5 text-right font-semibold">{tx("New balance")}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-line">
                                    {data.lines.map((l) => (
                                        <tr key={l.key}>
                                            <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                                                {fmt.dateTime(l.at)}
                                                {l.reversal && <Badge tone="neutral" className="ml-2">{tx("Reversal")}</Badge>}
                                            </td>
                                            <td className="px-3 py-2.5">{account(l.account)}</td>
                                            <td className="px-3 py-2.5 text-right tabular">{money(l.balanceBefore)}</td>
                                            <td className="px-3 py-2.5 text-right text-success tabular">{l.moneyIn ? money(l.moneyIn) : "—"}</td>
                                            <td className="px-3 py-2.5 text-right text-danger tabular">{l.moneyOut ? money(l.moneyOut) : "—"}</td>
                                            <td className="px-4 py-2.5 text-right font-semibold tabular">{money(l.balanceAfter)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <p className="mt-1.5 text-xs text-fg-muted">{tx("New balance = previous balance + money in − money out, on that account at that moment.")}</p>
                    </div>

                    {t && (
                        <div>
                            <p className="mb-2 flex items-center justify-between text-xs font-semibold text-fg-subtle uppercase">
                                <span>{tx("Supporting documents")}</span>
                                {can("finance:record") && t.attachments.length < 5 && (
                                    <label className={cn("inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-accent-ink normal-case hover:bg-surface-2 print:hidden", uploading && "opacity-50")}>
                                        <Paperclip className="size-3.5" aria-hidden />
                                        {uploading ? tx("Adding…") : tx("Add a photo")}
                                        <input type="file" accept="image/*" className="sr-only" disabled={uploading} onChange={(e) => upload(e.target.files?.[0])} />
                                    </label>
                                )}
                            </p>
                            {t.attachments.length ? (
                                <div className="flex flex-wrap gap-3">
                                    {t.attachments.map((a) => (
                                        <a key={a.id} href={`/api/finance/transactions/${t.id}/attachments/${a.id}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-line">
                                            <img src={`/api/finance/transactions/${t.id}/attachments/${a.id}`} alt={a.name || tx("Document")} className="h-32 w-auto object-cover" />
                                            <p className="px-2 py-1 text-[11px] text-fg-muted">{a.by} · {fmt.date(a.at)}</p>
                                        </a>
                                    ))}
                                </div>
                            ) : (
                                <p className="text-sm text-fg-muted">{tx("No documents")}</p>
                            )}
                        </div>
                    )}

                    {data.history && (
                        <div>
                            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-fg-subtle uppercase">
                                <History className="size-3.5" aria-hidden />
                                {tx("History")}
                            </p>
                            <ul className="space-y-1.5 text-sm">
                                {data.history.map((h) => (
                                    <li key={h.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-surface-2/50 px-3 py-2">
                                        <span>
                                            <b>{EVENT[h.kind]?.() ?? h.kind}</b>
                                            {h.details?.reason && <span className="text-fg-muted"> · {translateServer(h.details.reason)}</span>}
                                            {h.details?.name && <span className="text-fg-muted"> · {h.details.name}</span>}
                                        </span>
                                        <span className="text-xs text-fg-muted">{h.by} · {fmt.dateTime(h.at)}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </CardBody>
            </Card>
            {voiding && (
                <VoidDialog
                    transaction={t}
                    onClose={() => setVoiding(false)}
                    onDone={() => {
                        setVoiding(false);
                        reload();
                    }}
                />
            )}
        </div>
    );
}
