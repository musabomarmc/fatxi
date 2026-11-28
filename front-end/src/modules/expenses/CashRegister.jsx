import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowDownToLine, ArrowUpFromLine, CalendarDays, History, Lock, LockOpen, Vault } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { useAction, useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, ErrorState, Field, Input, Pagination, Skeleton, Table, Textarea } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { DocumentHeader, PrintBar } from "../sales/components.jsx";
import { refreshMoney } from "./Expenses.jsx";
import { isoDay, useMoney, useT } from "./shared.js";
import { CashGuideButton } from "./CashGuide.jsx";

/** Lines of the cash breakdown, in the order a cashier counts them. sign: + adds to the drawer. */
const FLOW = [
    ["salesCash", 1],
    ["debtCollected", 1],
    ["paymentReversals", -1],
    ["refunds", -1],
    ["supplierPayments", -1],
    ["supplierReversals", 1],
    ["supplierRefunds", 1],
    ["expenses", -1],
    ["expenseVoids", 1],
    ["cashIn", 1],
    ["cashOut", -1],
    ["walletDeposits", 1],
    ["walletRefunds", -1],
    ["safekeepingIn", 1],
    ["safekeepingOut", -1],
];

function Breakdown({ session, flow, float }) {
    const t = useT();
    const money = useMoney();
    const rows = FLOW.filter(([k]) => flow[k]);
    return (
        <dl className="space-y-1.5 text-sm">
            {float !== undefined && (
                <div className="flex justify-between gap-3">
                    <dt className="text-fg-muted">{t("cash.float")}</dt>
                    <dd className="tabular">{money(float)}</dd>
                </div>
            )}
            {rows.map(([k, sign]) => (
                <div key={k} className="flex justify-between gap-3">
                    <dt className="text-fg-muted">{t(`cash.flow.${k}`)}</dt>
                    <dd className={cn("tabular", sign > 0 ? "text-success" : "text-danger")}>
                        {sign > 0 ? "+" : "−"} {money(flow[k])}
                    </dd>
                </div>
            ))}
            {!rows.length && <p className="text-fg-subtle">{t("cash.noMovements")}</p>}
            {session && (
                <div className="flex justify-between gap-3 border-t border-line pt-2 text-base font-semibold">
                    <dt>{t("cash.expected")}</dt>
                    <dd className="tabular">{money(session.expectedCash)}</dd>
                </div>
            )}
        </dl>
    );
}

export function CashRegisterPage() {
    const t = useT();
    useDocumentTitle(t("cash.title"));
    const { can } = useAuth();
    const fmt = useFormat();
    const money = useMoney();
    const toast = useToast();
    const navigate = useNavigate();
    const { data, error, reload } = useApiQuery("/cash/current", { staleMs: 2_000 });
    const [float, setFloat] = useState("");
    const [openNotes, setOpenNotes] = useState("");
    const [entry, setEntry] = useState(null); // "in" | "out"
    const [closing, setClosing] = useState(false);
    const open = useAction(async () => {
        await api.post("/cash/open", { openingFloat: float || 0, notes: openNotes });
        refreshMoney();
        toast.success(t("cash.opened"));
        reload();
    });
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!data) return <Skeleton className="h-96" />;
    const s = data.session;

    return (
        <div>
            <PageHeader
                eyebrow={t("eyebrow")}
                title={t("cash.title")}
                description={t("cash.subtitle")}
                actions={
                    <>
                        <CashGuideButton />
                        {can("cash:view") && (
                        <>
                            <Button variant="secondary" leftIcon={CalendarDays} to="/cash/daily">
                                {t("daily.title")}
                            </Button>
                            <Button variant="secondary" leftIcon={History} to="/cash/sessions">
                                {t("cash.history")}
                            </Button>
                        </>
                        )}
                    </>
                }
            />
            {!s ? (
                <Card className="mx-auto max-w-lg">
                    <CardHeader icon={LockOpen} title={t("cash.openTitle")} />
                    <CardBody>
                        <form
                            noValidate
                            className="space-y-4"
                            onSubmit={(e) => {
                                e.preventDefault();
                                open.run();
                            }}
                        >
                            <p className="text-sm text-fg-muted">{t("cash.openHint")}</p>
                            {open.error && <Alert tone="danger">{open.error.message}</Alert>}
                            <Field label={t("cash.float")} error={open.fieldErrors.openingFloat}>
                                <Input type="number" inputMode="decimal" min={0} step="0.01" value={float} onChange={(e) => setFloat(e.target.value)} className="h-12 text-lg font-semibold" autoFocus placeholder="0" />
                            </Field>
                            <Field label={t("notes")} optional>
                                <Input value={openNotes} onChange={(e) => setOpenNotes(e.target.value)} maxLength={300} />
                            </Field>
                            <Button type="submit" size="lg" fullWidth leftIcon={LockOpen} loading={open.loading}>
                                {t("cash.open")}
                            </Button>
                        </form>
                    </CardBody>
                </Card>
            ) : (
                <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
                    <div className="space-y-6">
                        <Card>
                            <CardHeader
                                icon={Vault}
                                title={`${t("cash.drawer")} ${s.sessionNumber}`}
                                description={t("cash.openedBy", { name: s.openedBy.name, time: fmt.dateTime(s.openedAt) })}
                                action={<Badge tone="success">{t("cash.statusOpen")}</Badge>}
                            />
                            <CardBody>
                                <Breakdown session={s} flow={s.breakdown} float={s.openingFloat} />
                            </CardBody>
                        </Card>
                        <Card>
                            <CardHeader icon={History} title={t("cash.entries")} />
                            {s.entries.length ? (
                                <ul className="divide-y divide-line">
                                    {s.entries.map((e) => (
                                        <li key={e.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                                            <span className="min-w-0">
                                                <span className="block font-medium text-fg">{e.reason}</span>
                                                <span className="text-xs text-fg-muted">
                                                    {fmt.dateTime(e.createdAt)} · {e.actor.name}
                                                </span>
                                            </span>
                                            <span className={cn("font-semibold tabular", e.direction === "in" ? "text-success" : "text-danger")}>
                                                {e.direction === "in" ? "+" : "−"} {money(e.amount)}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <EmptyState compact icon={History} title={t("cash.noEntries")} />
                            )}
                        </Card>
                    </div>
                    <Card className="h-fit lg:sticky lg:top-20">
                        <CardBody className="space-y-4">
                            <div className="rounded-2xl bg-accent-soft/50 p-5 text-center">
                                <p className="text-sm text-fg-muted">{t("cash.shouldBe")}</p>
                                <p className="text-4xl font-bold tracking-tight text-fg tabular">{money(s.expectedCash)}</p>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                                <Button variant="secondary" leftIcon={ArrowDownToLine} onClick={() => setEntry("in")}>
                                    {t("cash.cashIn")}
                                </Button>
                                <Button variant="secondary" leftIcon={ArrowUpFromLine} onClick={() => setEntry("out")}>
                                    {t("cash.cashOut")}
                                </Button>
                            </div>
                            <Button size="lg" fullWidth leftIcon={Lock} onClick={() => setClosing(true)}>
                                {t("cash.close")}
                            </Button>
                        </CardBody>
                    </Card>
                </div>
            )}
            {entry && <EntryDialog direction={entry} onClose={() => setEntry(null)} onDone={reload} />}
            {closing && s && <CloseDialog session={s} onClose={() => setClosing(false)} onDone={(x) => (can("cash:view") ? navigate(`/cash/sessions/${x.id}`) : reload())} />}
        </div>
    );
}

function EntryDialog({ direction, onClose, onDone }) {
    const t = useT();
    const toast = useToast();
    const [amount, setAmount] = useState("");
    const [reason, setReason] = useState("");
    const save = useAction(async () => {
        await api.post("/cash/entries", { direction, amount, reason });
        refreshMoney();
        toast.success(direction === "in" ? t("cash.cashIn") : t("cash.cashOut"));
        onDone();
        onClose();
    });
    return (
        <Dialog
            open
            onClose={onClose}
            icon={direction === "in" ? ArrowDownToLine : ArrowUpFromLine}
            title={direction === "in" ? t("cash.cashIn") : t("cash.cashOut")}
            description={direction === "in" ? t("cash.cashInHint") : t("cash.cashOutHint")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("cancel")}
                    </Button>
                    <Button type="submit" form="cash-entry" loading={save.loading}>
                        {t("save")}
                    </Button>
                </>
            }
        >
            <form
                id="cash-entry"
                noValidate
                className="space-y-3 pb-2"
                onSubmit={(e) => {
                    e.preventDefault();
                    save.run();
                }}
            >
                {save.error && !Object.keys(save.fieldErrors).length && <Alert tone="danger">{save.error.message}</Alert>}
                <Field label={t("amount")} error={save.fieldErrors.amount}>
                    <Input type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
                </Field>
                <Field label={t("reason")} error={save.fieldErrors.reason}>
                    <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder={direction === "in" ? t("cash.inPlaceholder") : t("cash.outPlaceholder")} />
                </Field>
            </form>
        </Dialog>
    );
}

function CloseDialog({ session, onClose, onDone }) {
    const t = useT();
    const money = useMoney();
    const toast = useToast();
    const [counted, setCounted] = useState("");
    const [notes, setNotes] = useState("");
    const diff = counted === "" ? null : Math.round((Number(counted) - session.expectedCash) * 100) / 100;
    const save = useAction(async () => {
        const res = await api.post("/cash/close", { countedCash: counted, notes });
        refreshMoney();
        toast.success(t("cash.closed"), res.session.sessionNumber);
        onClose();
        onDone(res.session);
    });
    return (
        <Dialog
            open
            onClose={onClose}
            icon={Lock}
            title={t("cash.closeTitle")}
            description={t("cash.closeHint")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t("cancel")}
                    </Button>
                    <Button type="submit" form="cash-close" loading={save.loading} disabled={counted === ""}>
                        {t("cash.close")}
                    </Button>
                </>
            }
        >
            <form
                id="cash-close"
                noValidate
                className="space-y-4 pb-2"
                onSubmit={(e) => {
                    e.preventDefault();
                    save.run();
                }}
            >
                {save.error && <Alert tone="danger">{save.error.message}</Alert>}
                <Field label={t("cash.counted")} error={save.fieldErrors.countedCash}>
                    <Input type="number" inputMode="decimal" min={0} step="0.01" value={counted} onChange={(e) => setCounted(e.target.value)} className="h-12 text-lg font-semibold" autoFocus />
                </Field>
                {diff !== null && (
                    <div className={cn("rounded-xl p-3 text-sm", diff === 0 ? "bg-success-soft text-success" : diff < 0 ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning")}>
                        <p className="flex justify-between font-semibold">
                            <span>{diff === 0 ? t("cash.exact") : diff < 0 ? t("cash.short") : t("cash.over")}</span>
                            <span className="tabular">{money(Math.abs(diff))}</span>
                        </p>
                        <p className="mt-1 text-xs opacity-80">
                            {t("cash.expected")}: {money(session.expectedCash)}
                        </p>
                    </div>
                )}
                <Field label={t("notes")} optional>
                    <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} className="min-h-14" />
                </Field>
            </form>
        </Dialog>
    );
}

/* ─── History & printable session report ────────────────────────────────────── */

export function CashSessionsPage() {
    const t = useT();
    useDocumentTitle(t("cash.history"));
    const fmt = useFormat();
    const money = useMoney();
    const navigate = useNavigate();
    const [page, setPage] = useState(1);
    const { data, error, loading, reload } = useApiQuery(`/cash/sessions${qs({ page, limit: 20 })}`, { staleMs: 5_000 });
    const columns = [
        { key: "num", header: t("cash.session"), render: (s) => <span className="font-mono text-sm">{s.sessionNumber}</span> },
        { key: "open", header: t("cash.openedAt"), render: (s) => <span className="whitespace-nowrap">{fmt.dateTime(s.openedAt)}</span> },
        { key: "close", header: t("cash.closedAt"), hideBelow: "md", render: (s) => (s.closedAt ? fmt.dateTime(s.closedAt) : <Badge tone="success">{t("cash.statusOpen")}</Badge>) },
        { key: "exp", header: t("cash.expected"), hideBelow: "sm", className: "text-right", render: (s) => (s.expectedCash === null ? "—" : <span className="tabular">{money(s.expectedCash)}</span>) },
        { key: "cnt", header: t("cash.counted"), className: "text-right", render: (s) => (s.countedCash === null ? "—" : <span className="tabular">{money(s.countedCash)}</span>) },
        {
            key: "diff",
            header: t("cash.difference"),
            className: "text-right",
            render: (s) => (s.difference === null ? "—" : <span className={cn("font-semibold tabular", s.difference < 0 ? "text-danger" : s.difference > 0 ? "text-warning" : "text-success")}>{s.difference > 0 ? "+" : ""}{money(s.difference)}</span>),
        },
        { key: "by", header: t("by"), hideBelow: "lg", render: (s) => s.closedBy?.name ?? s.openedBy.name },
    ];
    return (
        <div>
            <PageHeader eyebrow={t("cash.title")} title={t("cash.history")} description={t("cash.historyHint")} />
            <Card>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading ? (
                    <Skeleton className="m-5 h-60" />
                ) : (
                    <>
                        <Table caption={t("cash.history")} columns={columns} rows={data.items} onRowClick={(s) => navigate(`/cash/sessions/${s.id}`)} empty={<EmptyState compact icon={Vault} title={t("cash.noSessions")} />} />
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={t("cash.history").toLowerCase()} />
                    </>
                )}
            </Card>
        </div>
    );
}

export function CashSessionView() {
    const t = useT();
    const { id } = useParams();
    const fmt = useFormat();
    const money = useMoney();
    const { data, error, reload } = useApiQuery(`/cash/sessions/${id}`, { staleMs: 3_000 });
    const s = data?.session;
    useDocumentTitle(s?.sessionNumber ?? t("cash.session"));
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!s) return <Skeleton className="h-96" />;
    return (
        <div className="mx-auto max-w-xl">
            <PrintBar />
            <Card className="print:border-0 print:shadow-none">
                <CardBody className="space-y-6 p-6 sm:p-8">
                    <DocumentHeader title={t("cash.report")} number={s.sessionNumber} date={s.closedAt ?? s.openedAt} />
                    <dl className="grid gap-3 text-sm sm:grid-cols-2">
                        <Info label={t("cash.openedAt")} value={`${fmt.dateTime(s.openedAt)} · ${s.openedBy.name}`} />
                        <Info label={t("cash.closedAt")} value={s.closedAt ? `${fmt.dateTime(s.closedAt)} · ${s.closedBy?.name}` : t("cash.statusOpen")} />
                    </dl>
                    <Breakdown session={s} flow={s.breakdown} float={s.openingFloat} />
                    {s.countedCash !== null && (
                        <div className={cn("rounded-2xl p-5 text-center", s.difference < 0 ? "bg-danger-soft" : s.difference > 0 ? "bg-warning-soft" : "bg-success-soft")}>
                            <p className="text-sm text-fg-muted">{t("cash.counted")}</p>
                            <p className="text-3xl font-bold text-fg tabular">{money(s.countedCash)}</p>
                            <p className={cn("mt-1 font-semibold", s.difference < 0 ? "text-danger" : s.difference > 0 ? "text-warning" : "text-success")}>
                                {s.difference === 0 ? t("cash.exact") : `${s.difference < 0 ? t("cash.short") : t("cash.over")}: ${money(Math.abs(s.difference))}`}
                            </p>
                        </div>
                    )}
                    {s.entries.length > 0 && (
                        <div>
                            <p className="mb-2 text-xs font-medium text-fg-subtle uppercase">{t("cash.entries")}</p>
                            <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                                {s.entries.map((e) => (
                                    <li key={e.id} className="flex justify-between gap-2 px-3 py-2">
                                        <span>
                                            {e.reason} <span className="text-fg-muted">· {e.actor.name}</span>
                                        </span>
                                        <span className="tabular">
                                            {e.direction === "in" ? "+" : "−"} {money(e.amount)}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {(s.openingNotes || s.closingNotes) && <p className="text-sm text-fg-muted">{[s.openingNotes, s.closingNotes].filter(Boolean).join(" · ")}</p>}
                    <div className="grid grid-cols-2 gap-8 pt-8 text-center text-xs text-fg-subtle">
                        <p className="border-t border-line pt-2">{t("cash.signCashier")}</p>
                        <p className="border-t border-line pt-2">{t("cash.signManager")}</p>
                    </div>
                </CardBody>
            </Card>
        </div>
    );
}

const Info = ({ label, value }) => (
    <div>
        <dt className="text-xs text-fg-subtle uppercase">{label}</dt>
        <dd className="text-fg">{value}</dd>
    </div>
);

/* ─── Daily cash report ─────────────────────────────────────────────────────── */

export function DailyCashReport() {
    const t = useT();
    useDocumentTitle(t("daily.title"));
    const money = useMoney();
    const navigate = useNavigate();
    const [day, setDay] = useState(isoDay(0));
    const { data, error, reload } = useApiQuery(`/cash/daily${qs({ day })}`, { staleMs: 5_000 });
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    return (
        <div className="mx-auto max-w-3xl">
            <PrintBar>
                <Input type="date" max={isoDay(0)} value={day} onChange={(e) => setDay(e.target.value || isoDay(0))} className="h-10 w-44!" aria-label={t("date")} />
            </PrintBar>
            {!data ? (
                <Skeleton className="h-96" />
            ) : (
                <Card className="print:border-0 print:shadow-none">
                    <CardBody className="space-y-6 p-6 sm:p-8">
                        <DocumentHeader title={t("daily.title")} number={data.day} />
                        <div className="grid gap-3 sm:grid-cols-3">
                            <Tile label={t("daily.netSales")} value={money(data.sales.net)} hint={t("daily.salesHint", { count: data.sales.count, returns: money(data.sales.returns) })} />
                            <Tile label={t("daily.expenses")} value={money(data.expenses.total)} tone="text-danger" />
                            <Tile label={t("daily.cashNet")} value={money(data.cash.net)} tone={data.cash.net < 0 ? "text-danger" : "text-success"} />
                        </div>
                        <Section title={t("daily.received")}>
                            {Object.keys(data.moneyReceived).length ? (
                                Object.entries(data.moneyReceived).map(([k, v]) => <Row key={k} label={t(`methods.${k}`)} value={money(v)} />)
                            ) : (
                                <p className="text-fg-subtle">—</p>
                            )}
                        </Section>
                        <Section title={t("daily.cashMovements")}>
                            <Breakdown flow={data.cash} />
                        </Section>
                        <Section title={t("daily.expensesByCategory")}>
                            {data.expenses.byCategory.length ? data.expenses.byCategory.map((c) => <Row key={c.category} label={`${c.category} (${c.count})`} value={money(c.total)} />) : <p className="text-fg-subtle">—</p>}
                        </Section>
                        {(data.purchases.count > 0 || data.purchases.paidToSuppliers > 0) && (
                            <Section title={t("daily.purchases")}>
                                <Row label={t("daily.bought", { count: data.purchases.count })} value={money(data.purchases.total)} />
                                <Row label={t("daily.paidSuppliers")} value={money(data.purchases.paidToSuppliers)} />
                            </Section>
                        )}
                        <Section title={t("daily.sessions")}>
                            {data.sessions.length ? (
                                data.sessions.map((s) => (
                                    <button key={s.id} type="button" onClick={() => navigate(`/cash/sessions/${s.id}`)} className="flex w-full justify-between gap-2 rounded-lg px-1 py-1 text-left hover:bg-surface-2 print:hover:bg-transparent">
                                        <span className="font-mono">{s.sessionNumber}</span>
                                        <span className={cn("tabular", s.difference < 0 ? "text-danger" : "text-fg")}>{s.difference === null ? t("cash.statusOpen") : `${t("cash.difference")}: ${money(s.difference)}`}</span>
                                    </button>
                                ))
                            ) : (
                                <p className="text-fg-subtle">{t("cash.noSessions")}</p>
                            )}
                        </Section>
                    </CardBody>
                </Card>
            )}
        </div>
    );
}

const Tile = ({ label, value, hint, tone }) => (
    <div className="rounded-xl border border-line p-4">
        <p className="text-xs text-fg-subtle uppercase">{label}</p>
        <p className={cn("text-xl font-bold tabular", tone ?? "text-fg")}>{value}</p>
        {hint && <p className="text-xs text-fg-muted">{hint}</p>}
    </div>
);
const Section = ({ title, children }) => (
    <div className="text-sm">
        <p className="mb-2 text-xs font-medium text-fg-subtle uppercase">{title}</p>
        <div className="space-y-1.5">{children}</div>
    </div>
);
const Row = ({ label, value }) => (
    <div className="flex justify-between gap-3">
        <span className="text-fg-muted">{label}</span>
        <span className="tabular">{value}</span>
    </div>
);
