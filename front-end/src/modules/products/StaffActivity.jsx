import { useState } from "react";
import { Link } from "react-router-dom";
import { Activity, ArrowRight, Boxes, CalendarDays, CheckCircle2, FolderTree, History, Package, Settings2, ShieldAlert, ShieldOff, UserCog, Users, X } from "lucide-react";
import { qs } from "../../lib/api.js";
import { useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Input, Pagination, Segmented, Select, Skeleton, SkeletonList, TechBackdrop } from "../../components/ui/index.js";
import { BarChart } from "../../features/home/dashboard/Viz.jsx";
import { Avatar } from "../sales/CustomersListParts.jsx";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";
import { fmtValue } from "./tables.jsx";
import { ACTION_LABELS, actionLabel } from "./shared.js";

/**
 * Employee activity (administrators): who did what, when — and what was refused. An overview of the last
 * 7 days on top, then the full history as a timeline. The history itself can't be edited or deleted.
 */

const KIND = {
    product: { icon: Package, tone: "accent", label: () => tx("Products") },
    stock: { icon: Boxes, tone: "info", label: () => tx("Stock") },
    staff: { icon: UserCog, tone: "purple", label: () => tx("Employees") },
    category: { icon: FolderTree, tone: "success", label: () => tx("Categories") },
    products: { icon: Settings2, tone: "warning", label: () => tx("Settings") },
};
const kindOf = (action) => KIND[String(action).split(".")[0]] ?? { icon: Activity, tone: "brand", label: () => tx("Other") };

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => iso(new Date(Date.now() - n * 86_400_000));
const RANGES = [
    { value: "all", label: () => tx("All time"), from: () => "" },
    { value: "today", label: () => tx("Today"), from: () => daysAgo(0) },
    { value: "7", label: () => tx("7 days"), from: () => daysAgo(6) },
    { value: "30", label: () => tx("30 days"), from: () => daysAgo(29) },
    { value: "custom", label: () => tx("Dates…"), from: () => "" },
];

function KindIcon({ action, denied, className }) {
    const k = kindOf(action);
    const Icon = denied ? ShieldOff : k.icon;
    return (
        <span className={cn(denied ? "tone-danger" : `tone-${k.tone}`, "grid size-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white shadow-[0_6px_14px_-8px_var(--tone-2)]", className)}>
            <Icon className="size-4" aria-hidden />
        </span>
    );
}

/* ─── Page ───────────────────────────────────────────────────────────────────────────────────── */

export function StaffActivityPage() {
    useDocumentTitle(tx("Employee activity"));
    const [actor, setActor] = useState("");
    const [action, setAction] = useState("");
    const [status, setStatus] = useState("all");
    const [range, setRange] = useState("all");
    const [custom, setCustom] = useState({ from: "", to: "" });
    const { data: staff } = useApiQuery(`/staff/employees${qs({ role: "staff", limit: 100 })}`, { staleMs: 60_000 });
    const { data: sum, error: sumError, reload: reloadSum } = useApiQuery("/staff/activity/summary", { staleMs: 15_000 });

    const from = range === "custom" ? custom.from : RANGES.find((r) => r.value === range).from();
    const to = range === "custom" ? custom.to : "";
    const filtered = actor || action || status !== "all" || range !== "all";
    const reset = () => {
        setActor("");
        setAction("");
        setStatus("all");
        setRange("all");
        setCustom({ from: "", to: "" });
    };
    const showPerson = (id) => {
        setActor(id);
        document.getElementById("activity-history")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    const showRefused = () => {
        setStatus("denied");
        document.getElementById("activity-history")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const prefixes = [
        { value: "", label: tx("All actions") },
        { value: "product.", label: tx("Product changes") },
        { value: "stock.", label: tx("Stock operations") },
        { value: "category.", label: tx("Category changes") },
        { value: "staff.", label: tx("Employee & permission changes") },
        ...Object.entries(ACTION_LABELS).map(([value, label]) => ({ value, label: `— ${label}` })),
    ];

    return (
        <div>
            <PageHeader eyebrow={tx("Administration")} title={tx("Employee activity")} description={tx("Every product and inventory action, recorded automatically under the signed-in employee. This history can't be edited or deleted.")} />

            {sumError && !sum ? <div className="mb-6"><ErrorState compact error={sumError} onRetry={reloadSum} /></div> : <Overview sum={sum} onPerson={showPerson} onRefused={showRefused} />}

            <Card id="activity-history" className="scroll-mt-20">
                <CardHeader title={tx("History")} description={tx("Newest first. Click a product to open it.")} action={filtered ? <Button size="sm" variant="ghost" leftIcon={X} onClick={reset}>{tx("Clear filters")}</Button> : null} />
                <div className="space-y-3 border-b border-line p-4 sm:px-5">
                    <div className="grid gap-3 sm:grid-cols-3">
                        <Select aria-label={tx("Employee")} value={actor} onChange={(e) => setActor(e.target.value)} options={[{ value: "", label: tx("All employees") }, ...(staff?.items ?? []).map((u) => ({ value: u.id, label: u.fullName }))]} />
                        <Select aria-label={tx("Action")} value={action} onChange={(e) => setAction(e.target.value)} options={prefixes} />
                        <Select
                            aria-label={tx("Outcome")}
                            value={status}
                            onChange={(e) => setStatus(e.target.value)}
                            options={[
                                { value: "all", label: tx("Any outcome") },
                                { value: "success", label: tx("Completed") },
                                { value: "denied", label: tx("Denied (no permission)") },
                            ]}
                        />
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                        <Segmented size="sm" label={tx("Period")} value={range} onChange={setRange} options={RANGES.map((r) => ({ value: r.value, label: r.label() }))} />
                        {range === "custom" && (
                            <div className="flex flex-wrap items-center gap-2">
                                <Input type="date" aria-label={tx("From")} value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="w-40" />
                                <ArrowRight className="size-4 text-fg-subtle" aria-hidden />
                                <Input type="date" aria-label={tx("To")} value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="w-40" />
                            </div>
                        )}
                    </div>
                </div>
                <Timeline key={`${actor}|${action}|${status}|${from}|${to}`} path={`/staff/activity${qs({ actorId: actor, action, status, from, to })}`} />
            </Card>
        </div>
    );
}

/* ─── Overview (last 7 days) ─────────────────────────────────────────────────────────────────── */

function Overview({ sum, onPerson, onRefused }) {
    const fmt = useFormat();
    if (!sum) return <Skeleton className="mb-6 h-72 rounded-3xl" />;
    const maxKind = Math.max(1, ...sum.byKind.map((k) => k.count));
    const maxActor = Math.max(1, ...sum.byActor.map((a) => a.count));
    return (
        <>
            <section className="brand-panel tone-brand relative mb-6 overflow-hidden rounded-3xl bg-[linear-gradient(120deg,var(--brand-night),var(--brand-deeper)_50%,#1b1468)] p-6 shadow-card">
                <TechBackdrop />
                <div className="relative grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
                    <div>
                        <p className="text-xs font-semibold tracking-wider text-(--brand-cyan) uppercase">{tx("Last 7 days")}</p>
                        <p className="mt-1 text-3xl font-bold tracking-tight text-fg">{tx("{{v0}} actions", { v0: fmt.number(sum.week) })}</p>
                        <p className="mt-1 max-w-md text-sm text-fg-muted">{tx("Everything your team did with products, stock, categories and employees — recorded automatically, and it can't be changed.")}</p>
                        <div className="mt-5 grid grid-cols-3 gap-2">
                            {[
                                [CalendarDays, tx("Today"), sum.today, "text-(--brand-cyan)", null],
                                [Users, tx("People active"), sum.people, "text-[#5eead4]", null],
                                [ShieldAlert, tx("Refused"), sum.denied, sum.denied ? "text-[#fda4af]" : "text-fg-subtle", sum.denied ? onRefused : null],
                            ].map(([Icon, label, n, c, onClick]) => {
                                const Tag = onClick ? "button" : "div";
                                return (
                                    <Tag key={label} type={onClick ? "button" : undefined} onClick={onClick ?? undefined} className={cn("rounded-2xl bg-white/[0.06] p-3 text-left ring-1 ring-white/10", onClick && "transition hover:bg-white/[0.1] focus-visible:ring-2 focus-visible:ring-(--brand-cyan) focus-visible:outline-none")}>
                                        <Icon className={cn("size-4", c)} aria-hidden />
                                        <p className="mt-1.5 text-2xl font-bold text-fg tabular">{fmt.number(n)}</p>
                                        <p className="text-[11px] text-fg-muted">{label}</p>
                                    </Tag>
                                );
                            })}
                        </div>
                    </div>
                    <div className="min-w-0 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/10">
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2 px-1">
                            <p className="text-xs font-semibold text-fg">{tx("Last 14 days")}</p>
                            <div className="flex items-center gap-3 text-[11px] text-fg-muted">
                                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[#5eead4]" aria-hidden />{tx("Completed")}</span>
                                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[#fb7185]" aria-hidden />{tx("Refused")}</span>
                            </div>
                        </div>
                        <BarChart
                            data={sum.perDay}
                            x="day"
                            stacked
                            height={190}
                            caption={tx("Activity per day, last 14 days")}
                            series={[
                                { key: "done", label: tx("Completed"), color: "#5eead4" },
                                { key: "denied", label: tx("Refused"), color: "#fb7185" },
                            ]}
                            format={(v) => fmt.number(v)}
                            formatX={(d) => fmt.dayShort(new Date(`${d}T00:00:00Z`))}
                        />
                    </div>
                </div>
            </section>

            <div className="mb-6 grid gap-6 lg:grid-cols-3">
                <Card className="lg:col-span-1">
                    <CardHeader title={tx("Most active")} description={tx("Last 7 days. Click a person to see what they did.")} />
                    {sum.byActor.length === 0 ? (
                        <EmptyState compact icon={Users} title={tx("No activity this week")} />
                    ) : (
                        <ul className="space-y-1 px-3 pb-4">
                            {sum.byActor.map((a) => (
                                <li key={a.id}>
                                    <button type="button" onClick={() => onPerson(a.id)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
                                        <Avatar name={a.name ?? "?"} className="size-9 rounded-xl text-[11px]" />
                                        <span className="min-w-0 flex-1">
                                            <span className="flex items-center justify-between gap-2">
                                                <span className="truncate text-sm font-semibold text-fg">{a.name}</span>
                                                <span className="text-sm font-bold text-fg tabular">{fmt.number(a.count)}</span>
                                            </span>
                                            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-2">
                                                <span className="block h-full rounded-full bg-accent" style={{ width: `${(a.count / maxActor) * 100}%` }} />
                                            </span>
                                            <span className="mt-1 flex items-center justify-between gap-2 text-[11px] text-fg-subtle">
                                                <span>{tx("Last: {{v0}}", { v0: fmt.relative(a.last) })}</span>
                                                {a.denied > 0 && <span className="font-semibold text-danger">{tx("{{v0}} refused", { v0: a.denied })}</span>}
                                            </span>
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>

                <Card className="lg:col-span-1">
                    <CardHeader title={tx("What was done")} description={tx("Last 7 days, by kind of work.")} />
                    {sum.byKind.length === 0 ? (
                        <EmptyState compact icon={Activity} title={tx("No activity this week")} />
                    ) : (
                        <ul className="space-y-3 px-5 pb-5">
                            {sum.byKind.map((k) => {
                                const K = KIND[k.kind] ?? { icon: Activity, tone: "brand", label: () => k.kind };
                                const Icon = K.icon;
                                return (
                                    <li key={k.kind} className="flex items-center gap-3">
                                        <span className={cn(`tone-${K.tone}`, "grid size-8 shrink-0 place-items-center rounded-lg bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white")}>
                                            <Icon className="size-4" aria-hidden />
                                        </span>
                                        <span className="min-w-0 flex-1">
                                            <span className="flex items-center justify-between text-sm">
                                                <span className="font-medium text-fg">{K.label()}</span>
                                                <span className="font-semibold text-fg tabular">{fmt.number(k.count)}</span>
                                            </span>
                                            <span className={cn(`tone-${K.tone}`, "mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-2")}>
                                                <span className="block h-full rounded-full bg-(--tone)" style={{ width: `${(k.count / maxKind) * 100}%` }} />
                                            </span>
                                        </span>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </Card>

                <Card className="lg:col-span-1">
                    <CardHeader title={tx("Refused attempts")} description={tx("Someone tried something they have no permission for. Nothing was changed.")} />
                    {sum.lastDenied.length === 0 ? (
                        <EmptyState compact icon={CheckCircle2} title={tx("Nothing refused")} description={tx("Everyone stayed within their permissions.")} />
                    ) : (
                        <ul className="divide-y divide-line px-5 pb-3">
                            {sum.lastDenied.map((a) => (
                                <li key={a.id} className="flex items-start gap-3 py-2.5">
                                    <KindIcon action={a.action} denied className="size-8 rounded-lg" />
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-sm font-medium text-fg">{actionLabel(a.action)}</p>
                                        <p className="truncate text-xs text-fg-muted">
                                            {a.actor?.name} · {fmt.relative(a.createdAt)}
                                        </p>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>
            </div>
        </>
    );
}

/* ─── Timeline ───────────────────────────────────────────────────────────────────────────────── */

function Timeline({ path }) {
    const fmt = useFormat();
    const [page, setPage] = useState(1);
    const { data, error, loading, fetching, reload } = useApiQuery(`${path}${path.includes("?") ? "&" : "?"}page=${page}&limit=20`, { staleMs: 10_000 });
    if (error && !data) return <div className="p-5"><ErrorState compact error={error} onRetry={reload} /></div>;
    if (loading) return <SkeletonList rows={6} className="p-5" />;
    if (!data.items.length) return <EmptyState icon={History} title={tx("No activity")} description={tx("Nothing matches these filters.")} className="py-12" />;

    // Group by day for a readable timeline.
    const groups = [];
    for (const a of data.items) {
        const key = iso(new Date(a.createdAt));
        if (groups.at(-1)?.key !== key) groups.push({ key, items: [] });
        groups.at(-1).items.push(a);
    }
    const today = iso(new Date());
    const yesterday = daysAgo(1);
    const dayLabel = (k) => (k === today ? tx("Today") : k === yesterday ? tx("Yesterday") : fmt.date(new Date(`${k}T12:00:00`)));

    return (
        <div className={cn("transition-opacity", fetching && "opacity-60")}>
            {groups.map((g) => (
                <section key={g.key}>
                    <h3 className="sticky top-0 z-[1] border-b border-line bg-surface/95 px-5 py-2 text-xs font-semibold tracking-wide text-fg-muted uppercase backdrop-blur">{dayLabel(g.key)}</h3>
                    <ol className="relative px-5 py-2">
                        <span className="absolute top-4 bottom-4 left-[2.3rem] w-px bg-line" aria-hidden />
                        {g.items.map((a) => (
                            <Entry key={a.id} a={a} fmt={fmt} />
                        ))}
                    </ol>
                </section>
            ))}
            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={tx("entries")} />
        </div>
    );
}

function Entry({ a, fmt }) {
    const denied = a.status !== "success";
    const before = fmtValue(a.previousValue);
    const after = fmtValue(a.newValue);
    const hasChange = before !== "—" || after !== "—";
    return (
        <li className="relative flex gap-3 py-2.5">
            <KindIcon action={a.action} denied={denied} className="relative z-[1] ring-4 ring-surface" />
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <p className="text-sm text-fg">
                        <span className="font-semibold">{a.actor?.name ?? tx("Someone")}</span> <span className="text-fg-muted">·</span> {actionLabel(a.action)}
                        {denied && (
                            <Badge tone="danger" className="ml-2 align-middle">
                                {tx("Refused — no permission")}
                            </Badge>
                        )}
                    </p>
                    <time dateTime={a.createdAt} title={fmt.dateTime(a.createdAt)} className="text-xs whitespace-nowrap text-fg-subtle tabular">
                        {fmt.time(a.createdAt)}
                    </time>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-fg-muted">
                    {a.product && (
                        <Link to={`/products/${a.product.id}`} className="inline-flex items-center gap-1 font-medium text-accent-ink hover:underline">
                            <Package className="size-3" aria-hidden />
                            {a.product.productName}
                        </Link>
                    )}
                    {a.targetUser && (
                        <span className="inline-flex items-center gap-1">
                            <UserCog className="size-3" aria-hidden />
                            {a.targetUser.name}
                        </span>
                    )}
                    {(a.quantity !== null && a.quantity !== undefined) && (
                        <span className="tabular">
                            {fmt.number(a.quantity)} {a.levelName ?? ""}
                        </span>
                    )}
                </div>
                {hasChange && !denied && (
                    <div className="mt-1.5 flex max-w-2xl flex-wrap items-center gap-1.5 text-xs [overflow-wrap:anywhere]">
                        <span className="rounded-md bg-surface-2 px-2 py-0.5 text-fg-muted line-through decoration-fg-subtle/50">{before}</span>
                        <ArrowRight className="size-3 shrink-0 text-fg-subtle" aria-hidden />
                        <span className="rounded-md bg-success/10 px-2 py-0.5 font-medium text-fg">{after}</span>
                    </div>
                )}
                {a.notes && <p className="mt-1 text-xs text-fg-subtle italic">“{translateServer(a.notes)}”</p>}
            </div>
        </li>
    );
}
