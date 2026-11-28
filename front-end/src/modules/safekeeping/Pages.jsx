/**
 * Safekeeping pages: overview of held money, an owner's account, and the safekeeping report.
 */
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { motion } from "motion/react";
import {
    ArrowDownToLine,
    ArrowUpFromLine,
    Briefcase,
    Clock,
    Download,
    FileSpreadsheet,
    HandCoins,
    History,
    Landmark,
    Pencil,
    Phone,
    Printer,
    Scale,
    Send,
    ShieldCheck,
    UserPlus,
    Users,
    Wallet,
} from "lucide-react";
import { qs } from "../../lib/api.js";
import { useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Badge, Button, Card, CardHeader, CountUp, EmptyState, ErrorState, Input, Menu, MenuItem, Pagination, ProgressRing, SearchInput, Segmented, Select, Skeleton, TechBackdrop } from "../../components/ui/index.js";
import { BarChart } from "../../features/home/dashboard/Viz.jsx";
import { useMoney } from "../products/shared.js";
import { downloadCsv } from "../sales/shared.js";
import { Avatar } from "../sales/CustomersListParts.jsx";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";
import { OwnerDialog, TransactionDetail, TransactionDialog } from "./Dialogs.jsx";
import { METHODS, STATUS, StatusPill, TYPE, TypeIcon, owedChange, useMethodLabel } from "./shared.jsx";

/* ─── Shared bits ────────────────────────────────────────────────────────────────────────────── */

function Tile({ icon: Icon, tone, label, value, hint, money = true, index = 0, to }) {
    const fmtMoney = useMoney();
    const fmt = useFormat();
    const inner = (
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.04, duration: 0.45 }} className={cn(`tone-${tone}`, "group relative h-full overflow-hidden rounded-2xl border border-line bg-surface p-4 shadow-card transition hover:-translate-y-0.5 hover:shadow-pop")}>
            <span className="absolute inset-x-0 top-0 h-[3px] bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
            <span className="grid size-10 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white">
                <Icon className="size-5" aria-hidden />
            </span>
            <p className="mt-3 text-sm text-fg-muted">{label}</p>
            <p className="text-2xl font-bold tracking-tight text-fg tabular">
                <CountUp value={value} format={money ? fmtMoney : (v) => fmt.number(Math.round(v))} />
            </p>
            {hint && <p className="text-xs text-fg-subtle">{hint}</p>}
        </motion.div>
    );
    return to ? (
        <Link to={to} data-no-underline className="block h-full rounded-2xl">
            {inner}
        </Link>
    ) : (
        inner
    );
}

/** One row of the activity history: what happened, the amount, owed before → after, who, reference, status. */
function ActivityRow({ t, onOpen, showOwner = false }) {
    const money = useMoney();
    const fmt = useFormat();
    const change = owedChange(t);
    const T = TYPE[t.type] ?? TYPE.REVERSAL;
    return (
        <tr className="cursor-pointer transition-colors hover:bg-surface-2/60" onClick={() => onOpen(t.id)}>
            <td className="px-4 py-3 align-top whitespace-nowrap text-fg-muted">
                {fmt.date(t.createdAt)}
                <span className="block text-xs text-fg-subtle">{fmt.time(t.createdAt)}</span>
            </td>
            <td className="px-3 py-3 align-top">
                <div className="flex items-start gap-2.5">
                    <TypeIcon type={t.type} className="size-8" />
                    <div className="min-w-0">
                        <p className="font-medium text-fg">{T.label()}</p>
                        <p className="max-w-[18rem] truncate text-xs text-fg-muted">
                            {[showOwner && t.owner.name, t.recipient && `→ ${t.recipient.name}`, t.depositorName && t.depositorName !== t.owner.name && `${tx("from")} ${t.depositorName}`, t.reason].filter(Boolean).join(" · ")}
                        </p>
                    </div>
                </div>
            </td>
            <td className={cn("px-3 py-3 text-right align-top font-semibold tabular", change > 0 ? "text-success" : change < 0 ? "text-danger" : "text-fg")}>
                {change > 0 ? "+" : change < 0 ? "−" : ""}
                {money(t.amount)}
            </td>
            <td className="hidden px-3 py-3 text-right align-top text-xs text-fg-muted tabular md:table-cell">
                {t.balanceBefore ? (
                    <>
                        {money(t.balanceBefore.owed)} → <span className="font-semibold text-fg">{money(t.balanceAfter.owed)}</span>
                        <span className="block">
                            {tx("held")} {money(t.balanceAfter.held)}
                        </span>
                    </>
                ) : (
                    "—"
                )}
            </td>
            <td className="hidden px-3 py-3 align-top text-xs text-fg-muted lg:table-cell">{t.completedBy?.name ?? t.requestedBy.name}</td>
            <td className="hidden px-3 py-3 align-top font-mono text-xs text-fg-muted sm:table-cell">{t.reference}</td>
            <td className="px-4 py-3 text-right align-top">
                <StatusPill t={t} />
            </td>
        </tr>
    );
}

function ActivityTable({ items, onOpen, showOwner }) {
    return (
        <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
                <thead className="bg-surface-2 text-left text-[11px] tracking-wide text-fg-subtle uppercase">
                    <tr>
                        <th className="px-4 py-2 font-medium">{tx("Date")}</th>
                        <th className="px-3 py-2 font-medium">{tx("Activity")}</th>
                        <th className="px-3 py-2 text-right font-medium">{tx("Amount")}</th>
                        <th className="hidden px-3 py-2 text-right font-medium md:table-cell">{tx("Owed before → after")}</th>
                        <th className="hidden px-3 py-2 font-medium lg:table-cell">{tx("By")}</th>
                        <th className="hidden px-3 py-2 font-medium sm:table-cell">{tx("Reference")}</th>
                        <th className="px-4 py-2 text-right font-medium">{tx("Status")}</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-line">
                    {items.map((t) => (
                        <ActivityRow key={t.id} t={t} onOpen={onOpen} showOwner={showOwner} />
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/* ─── Dashboard ──────────────────────────────────────────────────────────────────────────────── */

export function SafekeepingHome() {
    useDocumentTitle(tx("Safekeeping funds"));
    const { can } = useAuth();
    const money = useMoney();
    const methodLabel = useMethodLabel();
    const navigate = useNavigate();
    const { data: s, error, reload } = useApiQuery("/safekeeping/summary", { staleMs: 10_000 });
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("all");
    const [page, setPage] = useState(1);
    const q = useDebounce(search.trim(), 300);
    const { data: owners, loading } = useApiQuery(`/safekeeping/owners${qs({ search: q, status, page, limit: 24 })}`, { staleMs: 10_000 });
    const [adding, setAdding] = useState(false);
    const [open, setOpen] = useState(null);
    const monthFmt = new Intl.DateTimeFormat(useFormat().locale, { month: "short" });

    return (
        <div>
            <PageHeader
                eyebrow={tx("Money & cash")}
                title={tx("Safekeeping funds")}
                description={tx("Money people leave with you to keep for them. It belongs to them — never revenue or profit — and every movement is recorded.")}
                actions={
                    <>
                        <Button variant="secondary" leftIcon={History} to="/safekeeping/report">
                            {tx("Reports")}
                        </Button>
                        {can("safekeeping:manage") && (
                            <Button leftIcon={UserPlus} onClick={() => setAdding(true)}>
                                {tx("New owner")}
                            </Button>
                        )}
                    </>
                }
            />
            {error && !s ? (
                <Card>
                    <ErrorState error={error} onRetry={reload} />
                </Card>
            ) : !s ? (
                <Skeleton className="h-60 rounded-3xl" />
            ) : (
                <div className="space-y-6">
                    {/* Hero: owed vs held vs used */}
                    <section className="brand-panel tone-brand relative overflow-hidden rounded-3xl bg-[linear-gradient(120deg,var(--brand-night),var(--brand-deeper)_50%,#0f3b5c)] p-6 shadow-card sm:p-7">
                        <TechBackdrop variant="finance" />
                        <div className="relative grid items-center gap-6 lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,18rem)]">
                            <ProgressRing value={s.liability > 0 ? (s.held / s.liability) * 100 : 100} size={140} stroke={10}>
                                <div>
                                    <p className="text-2xl font-bold text-fg tabular">{s.liability > 0 ? Math.round((s.held / s.liability) * 100) : 100}%</p>
                                    <p className="text-[10px] font-semibold tracking-wide text-fg-muted uppercase">{tx("Held")}</p>
                                </div>
                            </ProgressRing>
                            <div className="min-w-0">
                                <p className="text-xs font-semibold tracking-wider text-(--brand-cyan) uppercase">{tx("Safekeeping liability")}</p>
                                <p className="mt-1 text-4xl font-bold tracking-tight text-fg tabular sm:text-5xl">
                                    <CountUp value={s.liability} format={money} duration={1.2} />
                                </p>
                                <p className="mt-1 text-sm text-fg-muted">{tx("Owed to {{v0}} people — not business money", { v0: s.activeOwners })}</p>
                                <div className="mt-4 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-white/10">
                                    <motion.div className="h-full bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue))]" initial={{ width: 0 }} animate={{ width: `${s.liability ? (s.held / s.liability) * 100 : 0}%` }} transition={{ duration: 1 }} />
                                    <motion.div className="h-full bg-[linear-gradient(90deg,#f5a524,#eb6834)]" initial={{ width: 0 }} animate={{ width: `${s.liability ? (s.usedOutstanding / s.liability) * 100 : 0}%` }} transition={{ duration: 1, delay: 0.2 }} />
                                </div>
                                <div className="mt-1.5 flex flex-wrap justify-between gap-2 text-xs font-medium tabular">
                                    <span className="text-(--brand-cyan)">
                                        {tx("Held")} {money(s.held)}
                                    </span>
                                    <span className="text-[#ffc27a]">
                                        {tx("Used by the business")} {money(s.usedOutstanding)}
                                    </span>
                                </div>
                            </div>
                            <div className="rounded-2xl bg-white/[0.06] p-4 ring-1 ring-white/10">
                                <p className="text-xs font-semibold text-fg-muted">{tx("Where the money is")}</p>
                                {s.heldByMethod.length ? (
                                    <ul className="mt-2 space-y-1.5 text-sm">
                                        {s.heldByMethod.map((h) => (
                                            <li key={h.method} className="flex justify-between gap-3">
                                                <span className="text-fg-muted">{methodLabel(h.method)}</span>
                                                <span className="font-semibold text-fg tabular">{money(h.amount)}</span>
                                            </li>
                                        ))}
                                        {s.usedOutstanding > 0 && (
                                            <li className="flex justify-between gap-3 border-t border-white/10 pt-1.5">
                                                <span className="text-[#ffc27a]">{tx("With the business")}</span>
                                                <span className="font-semibold text-fg tabular">{money(s.usedOutstanding)}</span>
                                            </li>
                                        )}
                                    </ul>
                                ) : (
                                    <p className="mt-2 text-sm text-fg-subtle">{tx("Nothing held yet")}</p>
                                )}
                            </div>
                        </div>
                    </section>

                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                        <Tile index={0} icon={ArrowDownToLine} tone="success" label={tx("Total received")} value={s.totals.received} />
                        <Tile index={1} icon={ArrowUpFromLine} tone="danger" label={tx("Returned to owners")} value={s.totals.returned} />
                        <Tile index={2} icon={Send} tone="purple" label={tx("Given to other people")} value={s.totals.transferred} hint={s.transfersCount === 1 ? tx("1 transfer") : tx("{{v0}} transfers", { v0: s.transfersCount })} />
                        <Tile index={3} icon={Briefcase} tone="warning" label={tx("Used by the business")} value={s.totals.used} hint={tx("{{v0}} not settled · {{v1}}", { v0: s.unsettledUses.count, v1: money(s.unsettledUses.amount) })} />
                        <Tile index={4} icon={HandCoins} tone="info" label={tx("Repaid by the business")} value={s.totals.repaid} />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                        <Tile index={5} icon={Users} tone="accent" label={tx("People with money held")} value={s.activeOwners} money={false} hint={tx("{{v0}} accounts in total", { v0: s.owners })} />
                        <Tile index={6} icon={Clock} tone={s.pending.authorization + s.pending.payment ? "warning" : "neutral"} label={tx("Outstanding transactions")} value={s.pending.authorization + s.pending.payment} money={false} hint={tx("{{v0}} to approve · {{v1}} to hand over", { v0: s.pending.authorization, v1: s.pending.payment })} />
                        <Tile index={7} icon={Briefcase} tone={s.unsettledUses.overdue ? "danger" : "neutral"} label={tx("Unsettled business uses")} value={s.unsettledUses.count} money={false} hint={s.unsettledUses.overdue ? tx("{{v0}} past the expected date", { v0: s.unsettledUses.overdue }) : undefined} />
                    </div>

                    <div className="grid gap-4 xl:grid-cols-5">
                        <Card className="xl:col-span-3">
                            <CardHeader icon={Landmark} title={tx("Money in and out, last 12 months")} description={tx("Received from owners, paid out (returns and transfers), used and repaid by the business.")} />
                            <div className="p-5">
                                <BarChart
                                    data={s.months}
                                    x="month"
                                    series={[
                                        { key: "received", label: tx("Received"), color: "var(--viz-3)" },
                                        { key: "paidOut", label: tx("Paid out"), color: "var(--viz-2)" },
                                        { key: "used", label: tx("Used"), color: "var(--viz-4)" },
                                        { key: "repaid", label: tx("Repaid"), color: "var(--viz-1)" },
                                    ]}
                                    format={money}
                                    formatX={(v) => monthFmt.format(new Date(`${v}-15T12:00:00`))}
                                    height={240}
                                    caption={tx("Money in and out, last 12 months")}
                                />
                            </div>
                        </Card>
                        <Card className="xl:col-span-2">
                            <CardHeader icon={ShieldCheck} title={tx("Waiting for action")} description={tx("Approvals and money still to hand over.")} />
                            {!s.pendingList.length ? (
                                <EmptyState compact icon={ShieldCheck} title={tx("Nothing waiting")} />
                            ) : (
                                <ul className="divide-y divide-line">
                                    {s.pendingList.map((t) => (
                                        <li key={t.id}>
                                            <button type="button" onClick={() => setOpen(t.id)} className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-surface-2/60">
                                                <TypeIcon type={t.type} className="size-8" />
                                                <span className="min-w-0 flex-1">
                                                    <span className="block truncate text-sm font-medium text-fg">
                                                        {TYPE[t.type].short()} · {t.owner.name}
                                                    </span>
                                                    <span className="block text-xs text-fg-muted">
                                                        {t.reference} · {t.requestedBy.name}
                                                    </span>
                                                </span>
                                                <span className="text-right">
                                                    <span className="block text-sm font-semibold text-fg tabular">{money(t.amount)}</span>
                                                    <StatusPill t={t} />
                                                </span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Card>
                    </div>

                    {/* Owners */}
                    <Card className="overflow-hidden">
                        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
                            <div className="w-full sm:w-72">
                                <SearchInput value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder={tx("Name or phone…")} />
                            </div>
                            <Segmented
                                size="sm"
                                label={tx("Show")}
                                value={status}
                                onChange={(v) => (setStatus(v), setPage(1))}
                                options={[
                                    { value: "all", label: tx("All owners") },
                                    { value: "active", label: tx("Money held") },
                                    { value: "used", label: tx("Business owes back") },
                                ]}
                            />
                        </div>
                        {loading && !owners ? (
                            <div className="fit-cards gap-3 p-4">
                                {Array.from({ length: 6 }, (_, i) => (
                                    <Skeleton key={i} className="h-36" />
                                ))}
                            </div>
                        ) : !owners?.items.length ? (
                            <EmptyState icon={Wallet} title={q ? tx("No matching owners") : tx("No safekeeping accounts yet")} description={tx("Open an account for anyone who leaves money with you.")} />
                        ) : (
                            <>
                                <ul className="fit-cards gap-3 p-4">
                                    {owners.items.map((o, i) => (
                                        <motion.li key={o.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.03, 0.3) }}>
                                            <button type="button" onClick={() => navigate(`/safekeeping/owners/${o.id}`)} className="group flex h-full w-full flex-col rounded-2xl border border-line bg-surface p-4 text-left shadow-card transition hover:-translate-y-1 hover:border-accent/40 hover:shadow-pop">
                                                <span className="flex items-start gap-3">
                                                    <Avatar name={o.name} />
                                                    <span className="min-w-0 flex-1">
                                                        <span className="block truncate font-semibold text-fg">{o.name}</span>
                                                        <span className="flex items-center gap-1 text-sm text-fg-muted">
                                                            <Phone className="size-3.5" aria-hidden /> {o.phone || "—"}
                                                        </span>
                                                    </span>
                                                    {o.used > 0 && <Badge tone="warning">{tx("Business owes")}</Badge>}
                                                </span>
                                                <span className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-surface-2/70 p-3 text-sm">
                                                    <span>
                                                        <span className="block text-xs text-fg-muted">{tx("Owed")}</span>
                                                        <span className="font-bold text-fg tabular">{money(o.owed)}</span>
                                                    </span>
                                                    <span>
                                                        <span className="block text-xs text-fg-muted">{tx("Held")}</span>
                                                        <span className="font-bold text-success tabular">{money(o.held)}</span>
                                                    </span>
                                                </span>
                                            </button>
                                        </motion.li>
                                    ))}
                                </ul>
                                <Pagination page={owners.page} pages={owners.pages} total={owners.total} onChange={setPage} label={tx("owners")} />
                            </>
                        )}
                    </Card>
                </div>
            )}
            {adding && <OwnerDialog onClose={() => setAdding(false)} onSaved={(o) => navigate(`/safekeeping/owners/${o.id}`)} />}
            {open && <TransactionDetail id={open} onClose={() => setOpen(null)} onChanged={reload} />}
        </div>
    );
}

/* ─── Owner profile ──────────────────────────────────────────────────────────────────────────── */

const ACTIONS = [
    { type: "DEPOSIT", perm: "safekeeping:deposit", icon: ArrowDownToLine, label: () => tx("Receive money") },
    { type: "WITHDRAWAL", perm: "safekeeping:withdraw", icon: ArrowUpFromLine, label: () => tx("Return money") },
    { type: "TRANSFER", perm: "safekeeping:transfer", icon: Send, label: () => tx("Give to someone") },
    { type: "BUSINESS_USE", perm: "safekeeping:use", icon: Briefcase, label: () => tx("Business use") },
    { type: "BUSINESS_REPAY", perm: "safekeeping:repay", icon: HandCoins, label: () => tx("Business repays") },
    { type: "ADJUSTMENT", perm: "safekeeping:approve", icon: Scale, label: () => tx("Adjust") },
];

const EVENT_TEXT = {
    "owner.created": () => tx("Account opened"),
    "owner.updated": () => tx("Contact details changed"),
    "tx.requested": () => tx("Registered"),
    "tx.approved": () => tx("Approved"),
    "tx.rejected": () => tx("Rejected"),
    "tx.cancelled": () => tx("Cancelled"),
    "tx.completed": () => tx("Completed — balance updated"),
    "tx.reversed": () => tx("Reversed"),
    "recipient.confirmed": () => tx("Recipient confirmed receipt"),
};

export function OwnerProfile() {
    const { id } = useParams();
    const { can } = useAuth();
    const money = useMoney();
    const fmt = useFormat();
    const { data, error, reload } = useApiQuery(`/safekeeping/owners/${id}`, { staleMs: 5_000 });
    const [page, setPage] = useState(1);
    const [view, setView] = useState("money");
    const { data: list, reload: reloadList } = useApiQuery(`/safekeeping/transactions${qs({ ownerId: id, page, limit: 25 })}`, { staleMs: 5_000 });
    const { data: events } = useApiQuery(view === "events" ? `/safekeeping/owners/${id}/events?limit=100` : null, { staleMs: 5_000 });
    const [doing, setDoing] = useState(null);
    const [open, setOpen] = useState(null);
    const [editing, setEditing] = useState(false);
    const o = data?.owner;
    useDocumentTitle(o?.name ?? tx("Safekeeping"));
    const refresh = () => {
        reload();
        reloadList();
    };
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!o) return <Skeleton className="h-80 rounded-3xl" />;

    return (
        <div>
            <PageHeader
                eyebrow={tx("Safekeeping funds")}
                title={o.name}
                description={[o.phone, o.idNumber && `${tx("ID")} ${o.idNumber}`, o.address].filter(Boolean).join(" · ") || tx("Opened {{v0}}", { v0: fmt.date(o.createdAt) })}
                actions={
                    can("safekeeping:manage") && (
                        <Button variant="secondary" leftIcon={Pencil} onClick={() => setEditing(true)}>
                            {tx("Edit details")}
                        </Button>
                    )
                }
            />
            <div className="space-y-6">
                <section className="brand-panel tone-brand relative overflow-hidden rounded-3xl bg-[linear-gradient(120deg,var(--brand-night),var(--brand-deeper)_50%,#1b1468)] p-6 shadow-card">
                    <TechBackdrop />
                    <div className="relative flex flex-wrap items-center gap-6">
                        <Avatar name={o.name} className="size-16 text-lg" />
                        <div className="min-w-0 flex-1 basis-64">
                            <p className="text-xs font-semibold tracking-wider text-(--brand-cyan) uppercase">{tx("Owed to {{v0}}", { v0: o.name })}</p>
                            <p className="text-4xl font-bold tracking-tight text-fg tabular">
                                <CountUp value={o.owed} format={money} duration={1.1} />
                            </p>
                            <p className="mt-1 text-sm text-fg-muted">
                                {tx("Held")} <span className="font-semibold text-fg">{money(o.held)}</span>
                                {o.used > 0 && (
                                    <>
                                        {" "}
                                        · <span className="text-[#ffc27a]">{tx("The business still owes back {{v0}}", { v0: money(o.used) })}</span>
                                    </>
                                )}
                            </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {ACTIONS.filter((a) => can(a.perm)).map(({ type, icon: Icon, label }) => (
                                <button key={type} type="button" onClick={() => setDoing(type)} disabled={type === "BUSINESS_REPAY" && o.used <= 0} className={cn("inline-flex h-10 items-center gap-2 rounded-xl px-3.5 text-sm font-medium transition disabled:opacity-40", type === "DEPOSIT" ? "bg-(--brand-cyan) font-semibold text-(--brand-deeper) hover:brightness-110" : "bg-white/10 text-fg ring-1 ring-white/15 hover:bg-white/15")}>
                                    <Icon className="size-4" aria-hidden />
                                    {label()}
                                </button>
                            ))}
                        </div>
                    </div>
                </section>

                <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
                    <Tile index={0} icon={ArrowDownToLine} tone="success" label={tx("Deposits")} value={o.totals.deposits} />
                    <Tile index={1} icon={ArrowUpFromLine} tone="danger" label={tx("Withdrawals")} value={o.totals.withdrawals} />
                    <Tile index={2} icon={Send} tone="purple" label={tx("Given to others")} value={o.totals.transfers} />
                    <Tile index={3} icon={Briefcase} tone="warning" label={tx("Used by business")} value={o.totals.used} />
                    <Tile index={4} icon={HandCoins} tone="info" label={tx("Repaid by business")} value={o.totals.repaid} />
                    <Tile index={5} icon={Wallet} tone="brand" label={tx("Available now")} value={o.held} />
                </div>

                {(data.pending.length > 0 || data.openUses.length > 0) && (
                    <div className="grid gap-4 lg:grid-cols-2">
                        {data.pending.length > 0 && (
                            <Card>
                                <CardHeader icon={Clock} title={tx("Waiting for action")} />
                                <ul className="divide-y divide-line">
                                    {data.pending.map((t) => (
                                        <li key={t.id}>
                                            <button type="button" onClick={() => setOpen(t.id)} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface-2/60">
                                                <TypeIcon type={t.type} className="size-8" />
                                                <span className="min-w-0 flex-1 text-sm">
                                                    <span className="block font-medium text-fg">{TYPE[t.type].label()}</span>
                                                    <span className="block text-xs text-fg-muted">{t.reference}</span>
                                                </span>
                                                <span className="font-semibold text-fg tabular">{money(t.amount)}</span>
                                                <StatusPill t={t} />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </Card>
                        )}
                        {data.openUses.length > 0 && (
                            <Card>
                                <CardHeader icon={Briefcase} title={tx("Money the business still owes back")} />
                                <ul className="divide-y divide-line">
                                    {data.openUses.map((u) => (
                                        <li key={u.id}>
                                            <button type="button" onClick={() => setOpen(u.id)} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface-2/60">
                                                <span className="min-w-0 flex-1 text-sm">
                                                    <span className="block font-medium text-fg">{u.reason}</span>
                                                    <span className="block text-xs text-fg-muted">
                                                        {u.reference} · {fmt.date(u.completedAt)}
                                                        {u.expectedRepaymentDate && ` · ${tx("expected by {{v0}}", { v0: fmt.date(u.expectedRepaymentDate) })}`}
                                                    </span>
                                                </span>
                                                <span className="text-right">
                                                    <span className="block font-semibold text-warning tabular">{money(u.outstanding)}</span>
                                                    <span className="block text-xs text-fg-subtle tabular">
                                                        {tx("of")} {money(u.amount)}
                                                    </span>
                                                </span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </Card>
                        )}
                    </div>
                )}

                <Card className="overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
                        <h2 className="font-semibold text-fg">{tx("Activity history")}</h2>
                        <Segmented
                            size="sm"
                            label={tx("Activity history")}
                            value={view}
                            onChange={setView}
                            options={[
                                { value: "money", label: tx("Money movements") },
                                { value: "events", label: tx("Every step") },
                            ]}
                        />
                    </div>
                    {view === "money" ? (
                        !list ? (
                            <Skeleton className="m-5 h-40" />
                        ) : !list.items.length ? (
                            <EmptyState compact icon={History} title={tx("No activity yet")} description={tx("Start with “Receive money”.")} />
                        ) : (
                            <>
                                <ActivityTable items={list.items} onOpen={setOpen} />
                                <Pagination page={list.page} pages={list.pages} total={list.total} onChange={setPage} label={tx("entries")} />
                            </>
                        )
                    ) : !events ? (
                        <Skeleton className="m-5 h-40" />
                    ) : (
                        <ol className="relative space-y-1 px-5 py-4">
                            <span className="absolute top-6 bottom-6 left-[29px] w-px bg-[linear-gradient(180deg,var(--brand-cyan),var(--brand-violet),transparent)] opacity-50" aria-hidden />
                            {events.items.map((e) => (
                                <li key={e.id} className="relative flex items-start gap-3 py-1.5">
                                    <span className={cn("relative z-[1] mt-1 size-3 shrink-0 rounded-full ring-4 ring-surface", e.kind === "tx.completed" ? "bg-success" : e.kind === "tx.reversed" || e.kind === "tx.rejected" ? "bg-danger" : e.kind.startsWith("owner") ? "bg-accent" : "bg-warning")} />
                                    <div className="min-w-0 flex-1 text-sm">
                                        <p className="text-fg">
                                            <span className="font-medium">{EVENT_TEXT[e.kind]?.() ?? e.kind}</span>
                                            {e.reference && (
                                                <button type="button" className="ms-2 font-mono text-xs text-accent-ink hover:underline" onClick={() => setOpen(e.transaction)}>
                                                    {e.reference}
                                                </button>
                                            )}
                                        </p>
                                        <p className="text-xs text-fg-muted">
                                            {e.by} · {fmt.dateTime(e.at)}
                                            {e.details?.amount !== undefined && ` · ${money(e.details.amount)}`}
                                            {e.details?.reason && ` · ${e.details.reason}`}
                                            {e.kind === "owner.updated" && ` · ${Object.entries(e.details ?? {}).map(([k, c]) => `${k}: ${c.from || "—"} → ${c.to || "—"}`).join(", ")}`}
                                        </p>
                                    </div>
                                </li>
                            ))}
                        </ol>
                    )}
                </Card>
            </div>
            {doing && <TransactionDialog owner={o} type={doing} openUses={data.openUses} onClose={() => setDoing(null)} onDone={() => (setDoing(null), refresh())} />}
            {open && <TransactionDetail id={open} onClose={() => setOpen(null)} onChanged={refresh} />}
            {editing && <OwnerDialog owner={o} onClose={() => setEditing(false)} onSaved={() => (setEditing(false), refresh())} />}
        </div>
    );
}

/* ─── Reports ────────────────────────────────────────────────────────────────────────────────── */

export function SafekeepingReport() {
    useDocumentTitle(tx("Safekeeping reports"));
    const { can } = useAuth();
    const money = useMoney();
    const fmt = useFormat();
    const methodLabel = useMethodLabel();
    const [f, setF] = useState({ type: "", status: "", method: "", from: "", to: "", search: "" });
    const [page, setPage] = useState(1);
    const [open, setOpen] = useState(null);
    const search = useDebounce(f.search.trim(), 300);
    const query = { ...f, search, page, limit: 25 };
    const { data, error, reload } = useApiQuery(`/safekeeping/transactions${qs(query)}`, { staleMs: 5_000 });
    const set = (k) => (e) => {
        setF((s) => ({ ...s, [k]: e.target.value }));
        setPage(1);
    };
    const exportCsv = async () => {
        const { api } = await import("../../lib/api.js");
        const all = await api.get(`/safekeeping/transactions${qs({ ...f, search, export: "true" })}`);
        downloadCsv(
            `safekeeping-${f.from || "all"}-${f.to || "all"}.csv`,
            [tx("Reference"), tx("Date"), tx("Owner"), tx("Activity"), tx("Amount"), tx("Method"), tx("Recipient"), tx("Owed before"), tx("Owed after"), tx("Held after"), tx("Status"), tx("Registered by"), tx("Completed by"), tx("Reason")],
            all.items.map((t) => [t.reference, fmt.dateTime(t.createdAt), t.owner.name, TYPE[t.type]?.label(), t.amount, t.method ? methodLabel(t.method) : "", t.recipient?.name ?? "", t.balanceBefore?.owed ?? "", t.balanceAfter?.owed ?? "", t.balanceAfter?.held ?? "", STATUS[t.status]?.label(), t.requestedBy.name, t.completedBy?.name ?? "", t.reason])
        );
    };
    const totals = data?.totals ?? {};
    return (
        <div>
            <PageHeader
                eyebrow={tx("Safekeeping funds")}
                title={tx("Safekeeping reports")}
                description={tx("Every safekeeping transaction, filtered by owner, activity, status, method and date. Totals count completed entries only.")}
                actions={
                    can("safekeeping:export") && (
                        <Menu width="w-52" trigger={(p) => <Button {...p} variant="secondary" leftIcon={Download}>{tx("Export")}</Button>}>
                            <MenuItem icon={Printer} onSelect={() => window.print()}>
                                {tx("PDF (print)")}
                            </MenuItem>
                            <MenuItem icon={FileSpreadsheet} onSelect={exportCsv}>
                                {tx("Excel (CSV)")}
                            </MenuItem>
                        </Menu>
                    )
                }
            />
            <div className="mb-6 grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
                {["DEPOSIT", "WITHDRAWAL", "TRANSFER", "BUSINESS_USE", "BUSINESS_REPAY", "ADJUSTMENT"].map((k) => (
                    <div key={k} className={cn(`tone-${TYPE[k].tone}`, "rounded-2xl border border-line bg-surface p-4")}>
                        <p className="flex items-center gap-2 text-xs text-fg-muted">
                            <TypeIcon type={k} className="size-6 rounded-lg [&_svg]:size-3" />
                            {TYPE[k].short()}
                        </p>
                        <p className="mt-1.5 text-lg font-bold text-fg tabular">{money(totals[k]?.amount ?? 0)}</p>
                        <p className="text-xs text-fg-subtle">{tx("{{v0}} entries", { v0: totals[k]?.count ?? 0 })}</p>
                    </div>
                ))}
            </div>
            <Card className="overflow-hidden">
                <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-2 lg:grid-cols-6 print:hidden">
                    <SearchInput value={f.search} onChange={(v) => (setF((s) => ({ ...s, search: v })), setPage(1))} placeholder={tx("Reference, owner or recipient…")} className="lg:col-span-2" />
                    <Select value={f.type} onChange={set("type")} aria-label={tx("Activity")} options={[{ value: "", label: tx("All activities") }, ...Object.keys(TYPE).map((k) => ({ value: k, label: TYPE[k].label() }))]} />
                    <Select value={f.status} onChange={set("status")} aria-label={tx("Status")} options={[{ value: "", label: tx("Any status") }, { value: "pending", label: tx("Waiting (any)") }, ...Object.keys(STATUS).map((k) => ({ value: k, label: STATUS[k].label() }))]} />
                    <Select value={f.method} onChange={set("method")} aria-label={tx("Method")} options={[{ value: "", label: tx("Any method") }, ...METHODS.map((m) => ({ value: m, label: methodLabel(m) }))]} />
                    <div className="flex gap-2">
                        <Input type="date" value={f.from} onChange={set("from")} aria-label={tx("From")} />
                        <Input type="date" value={f.to} onChange={set("to")} aria-label={tx("To")} />
                    </div>
                </div>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : !data ? (
                    <Skeleton className="m-5 h-60" />
                ) : !data.items.length ? (
                    <EmptyState compact icon={History} title={tx("No transactions match")} />
                ) : (
                    <>
                        <ActivityTable items={data.items} onOpen={setOpen} showOwner />
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={tx("entries")} />
                    </>
                )}
            </Card>
            {open && <TransactionDetail id={open} onClose={() => setOpen(null)} onChanged={reload} />}
        </div>
    );
}
