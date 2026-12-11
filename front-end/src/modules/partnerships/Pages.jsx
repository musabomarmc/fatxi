/**
 * Partners & profit: dashboard, partners, monthly profit calculation, profit distributions, partner
 * payments, partner statements, reports and settings.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Calculator, CheckCircle2, Coins, Download, FileStack, HandCoins, Handshake, History, KeyRound, Landmark, Lock, Pencil, PiggyBank, Printer, Receipt, Scale, ShieldCheck, TrendingUp, UserCheck, UserMinus, UserPlus, Users, Wallet } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Badge, Breadcrumbs, Button, Card, CardBody, CardHeader, CountUp, Dialog, EmptyState, ErrorState, Field, Input, MetricCard, Pagination, ProgressRing, Segmented, Select, SettingRow, Skeleton, Switch, Table, TechBackdrop, Textarea } from "../../components/ui/index.js";
import { DocumentHeader, PrintBar } from "../sales/components.jsx";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";
import { CapitalDialog, LoginDialog, PartnerDialog, PayDialog, ReasonDialog } from "./Dialogs.jsx";
import { EVENT_LABEL, METHODS, PartnerAvatar, PartnershipTabs, PayStatus, ShareBar, ShareDonut, partnerTone, downloadCsv, refreshPartnerships, thisPeriod, useMethodLabel, useMoney, useMonthLabel } from "./shared.jsx";

/* ─── Shared bits ────────────────────────────────────────────────────────────────────────────── */

const YEARS = () => {
    const y = new Date().getFullYear();
    return Array.from({ length: 6 }, (_, i) => y - i);
};
const yearOptions = (all = false) => [...(all ? [{ value: "", label: tx("All years") }] : []), ...YEARS().map((y) => ({ value: String(y), label: String(y) }))];

/**
 * Every partnership page opens with the same emerald hero: title, the partners network in motion,
 * the page's own figures (`hero`) and the tabs.
 */
function Shell({ title, description, actions, hero, children }) {
    useDocumentTitle(title);
    return (
        <div>
            <div className="mb-6 print:hidden">
                <Breadcrumbs className="mb-2" />
                <section className="partners-panel tone-profit relative overflow-hidden rounded-3xl shadow-card">
                    <TechBackdrop variant="partners" />
                    <div className="relative px-5 pt-6 pb-4 sm:px-8 sm:pt-8">
                        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                            <div className="min-w-0 max-w-2xl">
                                <p className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-(--gold) uppercase ring-1 ring-white/15">
                                    <Handshake className="size-3.5" aria-hidden />
                                    {tx("Partners & profit")}
                                </p>
                                <h1 className="mt-2 text-2xl font-bold tracking-tight text-fg sm:text-[30px]">{title}</h1>
                                <span className="mt-2 block h-1 w-16 rounded-full bg-[linear-gradient(90deg,var(--tone),var(--gold),var(--tone))] bg-[length:200%_100%] animate-[brand-flow_4s_linear_infinite]" aria-hidden />
                                {description && <p className="mt-2 text-sm text-fg-muted sm:text-[15px]">{description}</p>}
                            </div>
                            {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
                        </div>
                        {hero && <div className="mt-6">{hero}</div>}
                        <PartnershipTabs className="mt-6 w-fit max-w-full bg-black/15! backdrop-blur-sm" />
                    </div>
                </section>
            </div>
            {children}
        </div>
    );
}

/** A figure on the dark hero. */
const HeroStat = ({ label, value, tone }) => (
    <div className="rounded-xl bg-white/[0.07] px-3.5 py-2.5 ring-1 ring-white/10 backdrop-blur-sm">
        <p className="text-xs text-fg-muted">{label}</p>
        <p className={cn("font-bold text-fg tabular", tone)}>{value}</p>
    </div>
);

function Loading({ error, reload }) {
    if (error)
        return (
            <Card>
                <ErrorState error={error} onRetry={reload} />
            </Card>
        );
    return <Skeleton className="h-72 rounded-2xl" />;
}

/** Label + value line for statements and receipts. */
const Line = ({ label, value, strong, tone }) => (
    <div className="flex justify-between gap-3 py-1.5 text-sm">
        <span className="text-fg-muted">{label}</span>
        <span className={cn("tabular", strong && "font-bold", tone)}>{value}</span>
    </div>
);

/** The six figures of a month: sales, cost of goods, expenses, net profit, reserve, distributable. */
function Figures({ figures, reserve, distributable }) {
    const money = useMoney();
    const cells = [
        { label: tx("Total sales"), value: figures.revenue, icon: TrendingUp, tone: "teal" },
        { label: tx("Cost of goods sold"), value: figures.costOfGoods, icon: Scale, tone: "neutral" },
        { label: tx("Total expenses"), value: figures.expenses, icon: Receipt, tone: "warning" },
        { label: tx("Net monthly profit"), value: figures.netProfit, icon: Coins, tone: figures.netProfit < 0 ? "danger" : "profit" },
        { label: tx("Shop reserve"), value: reserve.amount, icon: PiggyBank, tone: "purple" },
        { label: tx("Distributable profit"), value: distributable, icon: HandCoins, tone: "gold" },
    ];
    return (
        <div className="fit-stats stagger gap-3">
            {cells.map((c) => (
                <MetricCard key={c.label} label={c.label} value={money(c.value)} icon={c.icon} tone={c.tone} />
            ))}
        </div>
    );
}

/** Each partner's share of a month, with what was paid and what is still owed. */
function AllocationTable({ allocations, payments = [], onPay }) {
    const money = useMoney();
    const fmt = useFormat();
    const methodLabel = useMethodLabel();
    const byPartner = useMemo(() => {
        const map = new Map();
        for (const p of payments.filter((x) => !x.voided)) map.set(p.partner.id, [...(map.get(p.partner.id) ?? []), p]);
        return map;
    }, [payments]);
    if (!allocations.length) return <EmptyState compact icon={Users} title={tx("No partners with a share")} />;
    const total = (k) => allocations.reduce((s, a) => s + a[k], 0);
    return (
        <div className="scrollbar-thin overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm">
                <thead className="bg-surface-2/60 text-left text-[11px] tracking-wider text-fg-muted uppercase">
                    <tr>
                        <th className="px-5 py-3 font-semibold">{tx("Partner")}</th>
                        <th className="px-3 py-3 text-right font-semibold">{tx("Share")}</th>
                        <th className="px-3 py-3 text-right font-semibold">{tx("Profit")}</th>
                        <th className="px-3 py-3 text-right font-semibold">{tx("Taken")}</th>
                        <th className="px-3 py-3 text-right font-semibold">{tx("Pending")}</th>
                        <th className="px-3 py-3 font-semibold">{tx("Status")}</th>
                        {payments.length > 0 && <th className="px-3 py-3 font-semibold">{tx("Taken on / method")}</th>}
                        {onPay && <th className="px-5 py-3 print:hidden" />}
                    </tr>
                </thead>
                <tbody className="divide-y divide-line">
                    {allocations.map((a, i) => {
                        const paid = byPartner.get(a.partner.id) ?? [];
                        return (
                            <tr key={a.partner.id} className="transition-colors hover:bg-surface-2/50">
                                <td className="px-5 py-3 font-medium">
                                    <Link to={`/partnerships/partners/${a.partner.id}`} className="inline-flex items-center gap-2.5 text-fg hover:underline">
                                        <PartnerAvatar name={a.partner.name} tone={partnerTone(i)} size="sm" className="print:hidden" />
                                        {a.partner.name}
                                    </Link>
                                </td>
                                <td className="px-3 py-3 text-right tabular">
                                    <span className="inline-flex items-center justify-end gap-2">
                                        <span className={cn(partnerTone(i), "hidden h-1.5 w-14 overflow-hidden rounded-full bg-surface-2 sm:inline-block print:hidden")}>
                                            <span className="tech-bar block h-full rounded-full bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" style={{ width: `${a.share}%` }} />
                                        </span>
                                        {a.share}%
                                    </span>
                                </td>
                                <td className="px-3 py-3 text-right font-semibold tabular">{money(a.amount)}</td>
                                <td className="px-3 py-3 text-right text-success tabular">{money(a.paid)}</td>
                                <td className={cn("px-3 py-3 text-right tabular", a.outstanding > 0 ? "font-semibold text-warning" : "text-fg-muted")}>{money(a.outstanding)}</td>
                                <td className="px-3 py-3">
                                    <PayStatus status={a.status} />
                                </td>
                                {payments.length > 0 && (
                                    <td className="px-3 py-3 text-xs text-fg-muted">
                                        {paid.length ? paid.map((p) => <span key={p.id} className="block whitespace-nowrap">{`${fmt.date(p.paidAt)} · ${methodLabel(p.method)} · ${money(p.amount)}`}</span>) : "—"}
                                    </td>
                                )}
                                {onPay && (
                                    <td className="px-5 py-3 text-right print:hidden">
                                        {a.outstanding > 0 && (
                                            <Button size="sm" leftIcon={HandCoins} onClick={() => onPay(a)}>
                                                {tx("Approve taken")}
                                            </Button>
                                        )}
                                    </td>
                                )}
                            </tr>
                        );
                    })}
                </tbody>
                <tfoot className="border-t-2 border-line font-semibold">
                    <tr>
                        <td className="px-5 py-3">{tx("Total")}</td>
                        <td className="px-3 py-3 text-right tabular">{Math.round(total("share") * 100) / 100}%</td>
                        <td className="px-3 py-3 text-right tabular">{money(total("amount"))}</td>
                        <td className="px-3 py-3 text-right text-success tabular">{money(total("paid"))}</td>
                        <td className="px-3 py-3 text-right text-danger tabular">{money(total("outstanding"))}</td>
                        <td colSpan={3} />
                    </tr>
                </tfoot>
            </table>
        </div>
    );
}

/* ─── 1. Dashboard ───────────────────────────────────────────────────────────────────────────── */

export function PartnershipHome() {
    const money = useMoney();
    const monthLabel = useMonthLabel();
    const { can } = useAuth();
    const [year, setYear] = useState("");
    const { data: s, error, reload } = useApiQuery(`/partnerships/summary${qs({ year })}`, { staleMs: 10_000 });
    const { data: dists } = useApiQuery("/partnerships/distributions", { staleMs: 10_000 });
    const { data: partners } = useApiQuery("/partnerships/partners", { staleMs: 10_000 });
    const owners = (partners?.items ?? []).filter((p) => p.isActive && p.share > 0);
    return (
        <Shell
            title={tx("Partners & profit")}
            description={tx("Each month's real profit, the part the shop keeps, and what every partner is owed and paid.")}
            actions={
                can("partners:distribute") && (
                    <Button leftIcon={Calculator} to="/partnerships/profit">
                        {tx("Monthly profit")}
                    </Button>
                )
            }
            hero={
                s && (
                    <div className="grid gap-4 md:grid-cols-[minmax(0,auto)_minmax(0,1fr)] md:items-end lg:max-w-[46rem]">
                        <div>
                            <p className="text-xs font-semibold tracking-wider text-(--gold) uppercase">{tx("This month so far · {{month}}", { month: monthLabel(s.currentMonth.period) })}</p>
                            <p className={cn("mt-1 text-4xl font-bold tracking-tight tabular sm:text-5xl", s.currentMonth.netProfit < 0 ? "text-danger" : "text-fg")}>
                                <CountUp value={s.currentMonth.netProfit} format={money} duration={1.2} />
                            </p>
                            <p className="mt-1 text-xs text-fg-muted">{tx("Net profit = sales − cost of goods − expenses")}</p>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-sm">
                            <HeroStat label={tx("Sales")} value={money(s.currentMonth.revenue)} />
                            <HeroStat label={tx("Shop reserve")} value={money(s.currentMonth.reserve)} />
                            <HeroStat label={tx("To distribute")} value={money(s.currentMonth.distributable)} tone="text-(--gold)" />
                        </div>
                    </div>
                )
            }
        >
            {!s ? (
                <Loading error={error} reload={reload} />
            ) : (
                <div className="space-y-6">
                    {!s.lastMonth.finalized && (
                        <Alert tone="info" title={tx("{{month}} is not distributed yet", { month: monthLabel(s.lastMonth.period) })} action={<Button size="sm" variant="secondary" to={`/partnerships/profit?month=${s.lastMonth.period}`}>{tx("Calculate")}</Button>}>
                            {tx("The month has ended: check its profit and finalize the distribution.")}
                        </Alert>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="text-base font-semibold text-fg">{tx("Finalized months")}</h2>
                        <Select value={year} onChange={(e) => setYear(e.target.value)} options={yearOptions(true)} className="h-9 w-36!" aria-label={tx("Year")} />
                    </div>
                    <div className="fit-stats stagger gap-3">
                        <MetricCard label={tx("Partners")} value={s.partners.active} hint={tx("{{n}}% shared out", { n: s.partners.totalShare })} icon={Users} tone="teal" to="/partnerships/partners" />
                        <MetricCard label={tx("Total shop reserve")} value={money(s.totals.reserve)} hint={tx("{{n}} months", { n: s.totals.months })} icon={PiggyBank} tone="purple" />
                        <MetricCard label={tx("Total distributable profit")} value={money(s.totals.distributable)} icon={Coins} tone="profit" />
                        <MetricCard label={tx("Allocated to partners")} value={money(s.totals.allocated)} icon={FileStack} tone="info" to="/partnerships/distributions" />
                        <MetricCard label={tx("Total taken")} value={money(s.totals.paid)} icon={CheckCircle2} tone="gold" to="/partnerships/payments" />
                        <MetricCard label={tx("Pending for partners")} value={money(s.totals.outstanding)} icon={Wallet} tone={s.totals.outstanding > 0 ? "warning" : "neutral"} attention={s.totals.outstanding > 0} to="/partnerships/reports" />
                    </div>

                    <div className="grid gap-6 xl:grid-cols-[22rem_minmax(0,1fr)]">
                        <Card className="tone-profit relative overflow-hidden">
                            <span className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
                            <CardHeader title={tx("Who owns what")} icon={Handshake} action={<Button size="sm" variant="ghost" to="/partnerships/partners">{tx("Partners")}</Button>} />
                            <CardBody className="flex flex-col items-center gap-5 pt-0">
                                <ShareDonut parts={owners}>
                                    <div>
                                        <p className="text-2xl font-bold text-fg tabular">{owners.length}</p>
                                        <p className="text-xs text-fg-muted">{tx("Partners")}</p>
                                    </div>
                                </ShareDonut>
                                <ul className="w-full space-y-2">
                                    {owners.map((p, i) => (
                                        <li key={p.id}>
                                            <Link to={`/partnerships/partners/${p.id}`} className="flex items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-surface-2">
                                                <PartnerAvatar name={p.name} tone={partnerTone(i)} size="sm" />
                                                <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{p.name}</span>
                                                <span className="text-sm font-semibold text-fg tabular">{p.share}%</span>
                                            </Link>
                                        </li>
                                    ))}
                                </ul>
                            </CardBody>
                        </Card>
                        <Card>
                            <CardHeader title={tx("Recent distributions")} icon={FileStack} action={<Button size="sm" variant="ghost" to="/partnerships/distributions">{tx("See all")}</Button>} />
                            <DistributionRows items={(dists?.items ?? []).slice(0, 6)} />
                        </Card>
                    </div>
                </div>
            )}
        </Shell>
    );
}

function DistributionRows({ items }) {
    const money = useMoney();
    const monthLabel = useMonthLabel();
    const navigate = useNavigate();
    return (
        <Table
            rows={items}
            onRowClick={(d) => navigate(`/partnerships/distributions/${d.id}`)}
            empty={tx("No month has been finalized yet")}
            columns={[
                { key: "period", header: tx("Month"), render: (d) => <span className="font-medium">{monthLabel(d.period)}{d.status === "voided" && <Badge tone="neutral" className="ml-2">{tx("Voided")}</Badge>}</span> },
                { key: "net", header: tx("Net profit"), className: "text-right tabular", render: (d) => <span className={d.figures.netProfit < 0 ? "text-danger" : ""}>{money(d.figures.netProfit)}</span> },
                { key: "reserve", header: tx("Reserve"), className: "text-right tabular", hideBelow: "md", render: (d) => money(d.reserve.amount) },
                { key: "dist", header: tx("Distributable"), className: "text-right font-semibold tabular", render: (d) => money(d.distributable) },
                { key: "paid", header: tx("Taken"), className: "text-right text-success tabular", hideBelow: "sm", render: (d) => money(d.totals.paid) },
                { key: "owed", header: tx("Pending"), className: "text-right tabular", render: (d) => <span className={d.totals.outstanding > 0 ? "font-semibold text-warning" : "text-fg-muted"}>{money(d.totals.outstanding)}</span> },
                { key: "status", header: tx("Status"), render: (d) => <PayStatus status={d.paymentStatus} /> },
            ]}
        />
    );
}

/* ─── 2. Partners ────────────────────────────────────────────────────────────────────────────── */

export function PartnersPage() {
    const money = useMoney();
    const { can } = useAuth();
    const navigate = useNavigate();
    const { data, error, reload } = useApiQuery("/partnerships/partners", { staleMs: 10_000 });
    const [editing, setEditing] = useState(null); // partner | "new"
    const [moneyOf, setMoneyOf] = useState(null);
    const [leaving, setLeaving] = useState(null);
    const toast = useToast();
    const manage = can("partners:manage");
    const owners = (data?.items ?? []).filter((p) => p.isActive && p.share > 0);
    const toneOf = (p) => {
        const i = owners.findIndex((o) => o.id === p.id);
        return i < 0 ? "tone-neutral" : partnerTone(i);
    };
    const activate = async (p) => {
        try {
            await api.post(`/partnerships/partners/${p.id}/activate`);
            toast.success(tx("Partner activated"), tx("Their share comes from their money again."));
            refreshPartnerships();
        } catch (err) {
            toast.error(err.message);
        }
    };
    return (
        <Shell
            title={tx("Partners")}
            description={tx("Who owns the business and the money each one put in. Shares are worked out from the money.")}
            hero={
                data && (
                    <div className="max-w-2xl rounded-2xl bg-white/[0.07] p-4 ring-1 ring-white/10 backdrop-blur-sm">
                        <div className="mb-2.5 flex flex-wrap items-end justify-between gap-2">
                            <div>
                                <p className="text-xs text-fg-muted">{tx("Money in the business")}</p>
                                <p className="text-2xl font-bold text-fg tabular">
                                    <CountUp value={data.totalInvestment} format={money} duration={1} />
                                </p>
                            </div>
                            <span className="text-xs text-fg-muted">{tx("Share = partner's money ÷ all money × 100")}</span>
                        </div>
                        <ShareBar parts={owners} />
                        <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-fg-muted">
                            {owners.map((p, i) => (
                                <span key={p.id} className="inline-flex items-center gap-1.5">
                                    <span className={cn(partnerTone(i), "size-2.5 rounded-full bg-[linear-gradient(135deg,var(--tone),var(--tone-2))]")} />
                                    <span className="text-fg">{p.name}</span> {p.share}%
                                </span>
                            ))}
                        </div>
                    </div>
                )
            }
            actions={
                manage && (
                    <Button leftIcon={UserPlus} onClick={() => setEditing("new")}>
                        {tx("New partner")}
                    </Button>
                )
            }
        >
            {!data ? (
                <Loading error={error} reload={reload} />
            ) : (
                <div className="space-y-5">
                    <Card>
                        <Table
                            rows={data.items}
                            onRowClick={(p) => navigate(`/partnerships/partners/${p.id}`)}
                            columns={[
                                {
                                    key: "name",
                                    header: tx("Partner"),
                                    render: (p) => (
                                        <div className="flex items-center gap-3">
                                            <PartnerAvatar name={p.name} tone={toneOf(p)} />
                                            <div>
                                            <p className="flex flex-wrap items-center gap-1.5 font-medium text-fg">
                                                {p.name}
                                                {p.isOwner && <Badge tone="warning">{tx("Owner")}</Badge>}
                                                {!p.isActive && <Badge tone="neutral">{tx("Inactive")}</Badge>}
                                                {p.login.enabled && <KeyRound className="size-3.5 text-success" aria-label={tx("Can sign in")} />}
                                            </p>
                                            <p className="text-xs text-fg-muted">{p.phone || "—"}</p>
                                            </div>
                                        </div>
                                    ),
                                },
                                { key: "investment", header: tx("Money put in"), className: "text-right tabular", render: (p) => money(p.investment) },
                                { key: "share", header: tx("Share"), className: "text-right font-semibold tabular", render: (p) => `${p.share}%` },
                                { key: "allocated", header: tx("Profit allocated"), className: "text-right tabular", hideBelow: "lg", render: (p) => money(p.allocated) },
                                { key: "paid", header: tx("Taken"), className: "text-right text-success tabular", hideBelow: "sm", render: (p) => money(p.paid) },
                                { key: "owed", header: tx("Pending"), className: "text-right tabular", render: (p) => <span className={p.outstanding > 0 ? "font-semibold text-warning" : "text-fg-muted"}>{money(p.outstanding)}</span> },
                                ...(manage
                                    ? [
                                          {
                                              key: "actions",
                                              header: "",
                                              className: "text-right",
                                              render: (p) => (
                                                  <span className="inline-flex flex-wrap justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                                                      {p.isActive && (
                                                          <Button size="sm" variant="ghost" leftIcon={Coins} onClick={() => setMoneyOf(p)}>
                                                              {tx("Money")}
                                                          </Button>
                                                      )}
                                                      <Button size="sm" variant="ghost" leftIcon={Pencil} onClick={() => setEditing(p)}>
                                                          {tx("Edit")}
                                                      </Button>
                                                      {!p.isOwner &&
                                                          (p.isActive ? (
                                                              <Button size="sm" variant="ghost" leftIcon={UserMinus} onClick={() => setLeaving(p)}>
                                                                  {tx("Deactivate")}
                                                              </Button>
                                                          ) : (
                                                              <Button size="sm" variant="ghost" leftIcon={UserCheck} onClick={() => activate(p)}>
                                                                  {tx("Activate")}
                                                              </Button>
                                                          ))}
                                                  </span>
                                              ),
                                          },
                                      ]
                                    : []),
                            ]}
                        />
                    </Card>
                    {data.totalInvestment === 0 && <Alert tone="info">{tx("Nobody has put money in yet, so the owner has 100%. When other partners join, enter the owner's money too (Money → Add money) so the shares come out right.")}</Alert>}
                </div>
            )}
            {editing && <PartnerDialog partner={editing === "new" ? null : editing} partners={data?.items ?? []} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />}
            {moneyOf && <CapitalDialog partner={moneyOf} partners={data?.items ?? []} onClose={() => setMoneyOf(null)} onDone={() => setMoneyOf(null)} />}
            {leaving && (
                <ReasonDialog
                    title={tx("Deactivate {{name}}?", { name: leaving.name })}
                    description={tx("Their money no longer counts and the other partners' shares are worked out again. Profit already owed to them stays payable.")}
                    confirmLabel={tx("Deactivate")}
                    url={`/partnerships/partners/${leaving.id}/deactivate`}
                    onClose={() => setLeaving(null)}
                    onDone={() => setLeaving(null)}
                />
            )}
        </Shell>
    );
}


/* ─── 6. A partner's profile (staff) and the partner's own page ──────────────────────────────── */

/** Everything about one partner: details, money and share, profit by month, what they took, money history. */
function PartnerProfile({ data, title }) {
    const money = useMoney();
    const fmt = useFormat();
    const monthLabel = useMonthLabel();
    const p = data.partner;
    return (
        <Card className="print:border-0 print:shadow-none">
            <CardBody className="space-y-6 p-6 sm:p-8">
                <DocumentHeader title={title} number={data.year || tx("All years")} date={new Date()} />
                <div className="tone-profit relative flex flex-wrap items-center justify-between gap-5 overflow-hidden rounded-2xl border border-line bg-[linear-gradient(135deg,oklch(from_var(--tone)_l_c_h/0.14),transparent_55%)] p-5 text-sm print:bg-none">
                    <span className="pointer-events-none absolute -top-12 -right-12 size-40 rounded-full bg-[var(--tone)] opacity-15 blur-2xl print:hidden" aria-hidden />
                    <div className="relative flex min-w-0 items-center gap-4">
                        <PartnerAvatar name={p.name} size="lg" className="print:hidden" />
                        <div className="min-w-0">
                            <p className="flex flex-wrap items-center gap-2 text-lg font-semibold text-fg">
                                {p.name}
                                {p.isOwner && <Badge tone="warning">{tx("Owner")}</Badge>}
                                {!p.isActive && <Badge tone="neutral">{tx("Inactive")}</Badge>}
                            </p>
                            <p className="text-fg-muted">{[p.phone, p.email, p.address].filter(Boolean).join(" · ")}</p>
                            {p.joinedAt && <p className="text-fg-muted">{tx("Partner since")}: {fmt.date(p.joinedAt)}</p>}
                        </div>
                    </div>
                    <div className="relative flex items-center gap-4">
                        <ProgressRing value={p.share} size={92} stroke={8} className="print:hidden">
                            <div>
                                <p className="text-lg leading-none font-bold text-fg tabular">{p.share}%</p>
                                <p className="mt-0.5 text-[10px] text-fg-muted uppercase">{tx("Share")}</p>
                            </div>
                        </ProgressRing>
                        <div className="min-w-48">
                            <Line label={tx("Money put in")} value={money(p.investment)} strong />
                            <Line label={tx("Current share")} value={`${p.share}%`} strong />
                        </div>
                    </div>
                </div>
                <div className="fit-stats gap-3">
                    <MetricCard label={tx("Profit allocated")} value={money(data.totals.allocated)} icon={Coins} tone="profit" />
                    <MetricCard label={tx("Taken")} value={money(data.totals.paid)} icon={CheckCircle2} tone="gold" />
                    <MetricCard label={tx("Pending")} value={money(data.totals.outstanding)} icon={Wallet} tone={data.totals.outstanding > 0 ? "warning" : "neutral"} attention={data.totals.outstanding > 0} />
                </div>
                <div>
                    <p className="mb-2 text-xs font-semibold text-fg-subtle uppercase">{tx("Profit by month")}</p>
                    <div className="overflow-hidden rounded-xl border border-line">
                        <Table
                            rows={data.rows.map((r) => ({ ...r, id: r.distribution.id }))}
                            empty={tx("No finalized months")}
                            columns={[
                                { key: "period", header: tx("Month"), render: (r) => <span className="font-medium">{monthLabel(r.period)}</span> },
                                { key: "net", header: tx("Net profit"), className: "text-right tabular", hideBelow: "md", render: (r) => money(r.netProfit) },
                                { key: "dist", header: tx("Distributable"), className: "text-right tabular", hideBelow: "sm", render: (r) => money(r.distributable) },
                                { key: "share", header: tx("Share"), className: "text-right tabular", render: (r) => `${r.share}%` },
                                { key: "amount", header: tx("Profit"), className: "text-right font-semibold tabular", render: (r) => money(r.amount) },
                                { key: "paid", header: tx("Taken"), className: "text-right text-success tabular", render: (r) => money(r.paid) },
                                { key: "owed", header: tx("Pending"), className: "text-right tabular", render: (r) => money(r.outstanding) },
                                { key: "status", header: tx("Status"), render: (r) => <PayStatus status={r.status} /> },
                            ]}
                        />
                    </div>
                </div>
                <div>
                    <p className="mb-2 text-xs font-semibold text-fg-subtle uppercase">{tx("Money taken")}</p>
                    <div className="overflow-hidden rounded-xl border border-line">
                        <PaymentTable items={data.payments} showPartner={false} linked={false} />
                    </div>
                </div>
                {data.capital && (
                    <div>
                        <p className="mb-2 text-xs font-semibold text-fg-subtle uppercase">{tx("Money put in — history")}</p>
                        <div className="overflow-hidden rounded-xl border border-line">
                            <Table
                                rows={data.capital}
                                empty={tx("No changes yet")}
                                columns={[
                                    { key: "date", header: tx("Date"), render: (c) => <span className="whitespace-nowrap">{fmt.date(c.date)}</span> },
                                    { key: "kind", header: tx("Change"), render: (c) => <span className={cn("font-medium", c.kind === "decrease" ? "text-warning" : "text-success")}>{CAPITAL_LABEL[c.kind]?.() ?? c.kind}</span> },
                                    { key: "amount", header: tx("Amount"), className: "text-right tabular", render: (c) => `${c.kind === "decrease" ? "−" : "+"}${money(c.amount)}` },
                                    { key: "after", header: tx("Money after"), className: "text-right tabular", render: (c) => money(c.after) },
                                    { key: "share", header: tx("Share"), className: "text-right tabular", hideBelow: "sm", render: (c) => `${c.shareBefore}% → ${c.shareAfter}%` },
                                    { key: "reason", header: tx("Reason"), hideBelow: "md", render: (c) => <span className="text-xs text-fg-muted">{translateServer(c.reason) || "—"}</span> },
                                    { key: "by", header: tx("By"), hideBelow: "lg", render: (c) => <span className="text-xs text-fg-muted">{translateServer(c.by)}</span> },
                                ]}
                            />
                        </div>
                    </div>
                )}
            </CardBody>
        </Card>
    );
}

const CAPITAL_LABEL = { initial: () => tx("First money"), increase: () => tx("Money added"), decrease: () => tx("Money taken out") };

/** Staff: one partner's profile with their statement, and (for admins) money and sign-in. */
export function PartnerStatement() {
    const { id } = useParams();
    const { can } = useAuth();
    const [year, setYear] = useState("");
    const [dialog, setDialog] = useState(null); // "money" | "edit" | "login"
    const { data, error, reload } = useApiQuery(`/partnerships/partners/${id}/statement${qs({ year })}`, { staleMs: 5_000 });
    const { data: cap } = useApiQuery(`/partnerships/partners/${id}/capital`, { staleMs: 5_000 });
    const { data: all } = useApiQuery(can("partners:manage") ? "/partnerships/partners" : null, { staleMs: 10_000 });
    useDocumentTitle(tx("Partner statement"));
    if (!data) return <Loading error={error} reload={reload} />;
    const p = (all?.items ?? []).find((x) => x.id === id) ?? data.partner;
    const manage = can("partners:manage");
    return (
        <div className="mx-auto max-w-5xl">
            <PrintBar>
                <Select value={year} onChange={(e) => setYear(e.target.value)} options={yearOptions(true)} className="h-10 w-36!" aria-label={tx("Year")} />
                {manage && p.isActive && (
                    <Button variant="secondary" leftIcon={Coins} onClick={() => setDialog("money")}>
                        {tx("Money")}
                    </Button>
                )}
                {manage && (
                    <Button variant="secondary" leftIcon={Pencil} onClick={() => setDialog("edit")}>
                        {tx("Edit")}
                    </Button>
                )}
                {manage && !p.isOwner && p.login && (
                    <Button variant="secondary" leftIcon={KeyRound} onClick={() => setDialog("login")}>
                        {p.login.enabled ? tx("Sign-in") : tx("Let them sign in")}
                    </Button>
                )}
            </PrintBar>
            <PartnerProfile data={{ ...data, capital: cap?.items ?? [] }} title={tx("Partner profit statement")} />
            {dialog === "money" && <CapitalDialog partner={p} partners={all?.items ?? [p]} onClose={() => setDialog(null)} onDone={() => setDialog(null)} />}
            {dialog === "edit" && <PartnerDialog partner={p} onClose={() => setDialog(null)} onSaved={() => setDialog(null)} />}
            {dialog === "login" && <LoginDialog partner={p} onClose={() => setDialog(null)} />}
        </div>
    );
}

/** The signed-in partner's own page: only their information. */
export function MyPartnerPage() {
    const money = useMoney();
    const { data, error, reload } = useApiQuery("/partnerships/me", { staleMs: 10_000 });
    useDocumentTitle(tx("My profit"));
    if (!data) return <Loading error={error} reload={reload} />;
    return (
        <div className="mx-auto max-w-5xl">
            <section className="partners-panel tone-profit relative mb-6 overflow-hidden rounded-3xl px-5 py-6 shadow-card sm:px-8 sm:py-8 print:hidden">
                <TechBackdrop variant="partners" />
                <div className="relative max-w-xl">
                    <p className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-(--gold) uppercase ring-1 ring-white/15">
                        <Handshake className="size-3.5" aria-hidden />
                        {tx("My profit")}
                    </p>
                    <h1 className="mt-2 text-2xl font-bold tracking-tight text-fg sm:text-[30px]">{data.partner.name}</h1>
                    <p className="mt-1 text-sm text-fg-muted">{tx("Your profit waits here until an admin approves that you took it.")}</p>
                    <div className="mt-5 grid grid-cols-3 gap-2 text-sm">
                        <HeroStat label={tx("Share")} value={`${data.partner.share}%`} />
                        <HeroStat label={tx("Taken")} value={money(data.totals.paid)} tone="text-(--gold)" />
                        <HeroStat label={tx("Pending")} value={money(data.totals.outstanding)} tone={data.totals.outstanding > 0 ? "text-warning" : undefined} />
                    </div>
                </div>
            </section>
            <PrintBar />
            <PartnerProfile data={data} title={tx("My profit")} />
        </div>
    );
}

function PaymentTable({ items, showPartner = true, onVoid, linked = true }) {
    const money = useMoney();
    const fmt = useFormat();
    const monthLabel = useMonthLabel();
    const methodLabel = useMethodLabel();
    const navigate = useNavigate();
    return (
        <Table
            rows={items}
            onRowClick={linked ? (p) => navigate(`/partnerships/payments/${p.id}`) : undefined}
            empty={tx("No payments yet")}
            columns={[
                { key: "date", header: tx("Payment date"), render: (p) => <span className={cn(p.voided && "text-fg-subtle line-through")}>{fmt.date(p.paidAt)}</span> },
                { key: "number", header: tx("Receipt"), className: "font-mono text-xs", hideBelow: "sm", render: (p) => p.number },
                ...(showPartner ? [{ key: "partner", header: tx("Partner"), render: (p) => <span className="font-medium">{p.partner.name}</span> }] : []),
                { key: "period", header: tx("For month"), render: (p) => monthLabel(p.distribution.period) },
                { key: "method", header: tx("Method"), hideBelow: "md", render: (p) => methodLabel(p.method) },
                { key: "amount", header: tx("Amount"), className: "text-right font-semibold tabular", render: (p) => (p.voided ? <span className="text-fg-subtle line-through">{money(p.amount)}</span> : money(p.amount)) },
                { key: "left", header: tx("Pending after"), className: "text-right tabular", hideBelow: "lg", render: (p) => (p.voided ? <Badge tone="neutral">{tx("Voided")}</Badge> : money(p.remainingAfter)) },
                ...(onVoid
                    ? [
                          {
                              key: "actions",
                              header: "",
                              className: "text-right print:hidden",
                              render: (p) =>
                                  !p.voided && (
                                      <span onClick={(e) => e.stopPropagation()}>
                                          <Button size="sm" variant="ghost" onClick={() => onVoid(p)}>
                                              {tx("Void")}
                                          </Button>
                                      </span>
                                  ),
                          },
                      ]
                    : []),
            ]}
        />
    );
}

/* ─── 3. Monthly profit calculation ──────────────────────────────────────────────────────────── */

export function MonthlyProfitPage() {
    const [params, setParams] = useSearchParams();
    const period = params.get("month") || thisPeriod(-1);
    const money = useMoney();
    const monthLabel = useMonthLabel();
    const { can } = useAuth();
    const navigate = useNavigate();
    // The shop's percentage for this month: empty = the default from Settings.
    const [percent, setPercent] = useState("");
    const validPercent = percent === "" || (/^\d+(\.\d{1,2})?$/.test(percent) && Number(percent) <= 100);
    const typed = useDebounce(validPercent ? percent : "", 300);
    const [confirming, setConfirming] = useState(false);
    const { data, error, reload } = useApiQuery(`/partnerships/months/${period}${qs({ reservePercent: typed })}`, { staleMs: 5_000 });
    const PROBLEM = { monthNotEnded: tx("This month hasn't ended yet. The figures are so far; you can finalize it once the month is over."), noPartners: tx("Add the partners first."), sharesNot100: tx("The active partners' shares add up to {{n}}%. They must add up to 100%.", { n: data?.totalShare }) };
    return (
        <Shell
            title={tx("Monthly profit")}
            description={tx("The month's actual profit from sales, cost of goods and expenses, the shop reserve, and each partner's profit.")}
            actions={<Input type="month" value={period} max={thisPeriod(0)} onChange={(e) => e.target.value && setParams({ month: e.target.value })} className="h-10 w-48!" aria-label={tx("Month")} />}
        >
            {!data ? (
                <Loading error={error} reload={reload} />
            ) : data.finalized ? (
                <div className="space-y-5">
                    <Alert tone="success" title={tx("{{month}} is finalized", { month: monthLabel(period) })} action={<Button size="sm" to={`/partnerships/distributions/${data.distribution.id}`}>{tx("Open the statement")}</Button>}>
                        {tx("The figures are kept as they were when it was finalized; later changes to shares don't change them.")}
                    </Alert>
                    <Figures figures={data.distribution.figures} reserve={data.distribution.reserve} distributable={data.distribution.distributable} />
                    <Card>
                        <CardHeader title={tx("Profit distribution")} icon={Lock} />
                        <AllocationTable allocations={data.distribution.allocations} />
                    </Card>
                </div>
            ) : (
                <div className="space-y-5">
                    {data.problems.map((p) => (
                        <Alert key={p} tone={p === "monthNotEnded" ? "info" : "warning"}>
                            {PROBLEM[p]}
                        </Alert>
                    ))}
                    <Figures figures={data.preview.figures} reserve={data.preview.reserve} distributable={data.preview.distributable} />
                    <Card>
                        <CardBody className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                            <div className="text-sm">
                                <p className="font-semibold text-fg">{tx("Calculation")}</p>
                                <Line label={tx("Total sales")} value={money(data.preview.figures.revenue)} />
                                <Line label={`− ${tx("Cost of goods sold")}`} value={money(data.preview.figures.costOfGoods)} />
                                <Line label={`− ${tx("Total expenses")}`} value={money(data.preview.figures.expenses)} />
                                <Line label={`= ${tx("Net monthly profit")}`} value={money(data.preview.figures.netProfit)} strong />
                                <Line label={`− ${tx("Shop reserve")}${data.preview.reserve.type === "percent" ? ` (${data.preview.reserve.value}%)` : ""}`} value={money(data.preview.reserve.amount)} />
                                <Line label={`= ${tx("Distributable profit")}`} value={money(data.preview.distributable)} strong tone="text-success" />
                            </div>
                            <Field label={tx("Shop percentage for this month")} hint={tx("Empty = the default from Settings ({{n}}%)", { n: data.defaultReservePercent })} error={validPercent ? undefined : tx("Between 0 and 100")}>
                                <Input value={percent} onChange={(e) => setPercent(e.target.value.trim())} inputMode="decimal" placeholder={String(data.defaultReservePercent)} right={<span className="text-sm text-fg-muted">%</span>} className="w-44!" />
                            </Field>
                        </CardBody>
                    </Card>
                    <Card>
                        <CardHeader
                            title={tx("Each partner's profit")}
                            description={tx("Partner profit = distributable profit × share ÷ 100")}
                            icon={Users}
                            action={
                                can("partners:distribute") && (
                                    <Button leftIcon={ShieldCheck} disabled={!data.canFinalize} onClick={() => setConfirming(true)}>
                                        {tx("Finalize {{month}}", { month: monthLabel(period, { short: true }) })}
                                    </Button>
                                )
                            }
                        />
                        <AllocationTable allocations={data.preview.allocations} />
                    </Card>
                    {data.voided.length > 0 && (
                        <p className="text-xs text-fg-muted">
                            {tx("Voided before:")}{" "}
                            {data.voided.map((d) => (
                                <Link key={d.id} to={`/partnerships/distributions/${d.id}`} className="mr-2 font-mono hover:underline">
                                    {d.number}
                                </Link>
                            ))}
                        </p>
                    )}
                </div>
            )}
            {confirming && data && !data.finalized && <FinalizeDialog period={period} preview={data.preview} percent={typed} onClose={() => setConfirming(false)} onDone={(d) => navigate(`/partnerships/distributions/${d.id}`)} />}
        </Shell>
    );
}

function FinalizeDialog({ period, preview, percent, onClose, onDone }) {
    const money = useMoney();
    const monthLabel = useMonthLabel();
    const toast = useToast();
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = await api.post(`/partnerships/months/${period}/finalize`, { note, ...(percent ? { reservePercent: percent } : {}) });
            toast.success(tx("Month finalized"), res.distribution.number);
            refreshPartnerships();
            onDone(res.distribution);
        } catch (err) {
            setError(err);
        } finally {
            setBusy(false);
        }
    };
    return (
        <Dialog
            open
            onClose={onClose}
            icon={ShieldCheck}
            title={tx("Finalize {{month}}?", { month: monthLabel(period) })}
            description={tx("The figures and each partner's profit are saved for good. A month can be finalized only once.")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button loading={busy} onClick={submit}>
                        {tx("Finalize")}
                    </Button>
                </>
            }
        >
            <div className="space-y-3">
                {error && <Alert tone="danger">{error.message}</Alert>}
                <div className="rounded-xl border border-line p-3">
                    <Line label={tx("Net monthly profit")} value={money(preview.figures.netProfit)} />
                    <Line label={`${tx("Shop reserve")} (${preview.reserve.value}%)`} value={money(preview.reserve.amount)} />
                    <Line label={tx("Distributable profit")} value={money(preview.distributable)} strong />
                </div>
                <Field label={tx("Note")} optional>
                    <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} />
                </Field>
            </div>
        </Dialog>
    );
}

/* ─── 4. Profit distribution ─────────────────────────────────────────────────────────────────── */

export function DistributionsPage() {
    const [year, setYear] = useState(String(new Date().getFullYear()));
    const [voided, setVoided] = useState(false);
    const { data, error, reload } = useApiQuery(`/partnerships/distributions${qs({ year, includeVoided: voided ? "true" : "" })}`, { staleMs: 5_000 });
    return (
        <Shell title={tx("Profit distribution")} description={tx("Every finalized month: the profit, the reserve and each partner's share, with what has been paid.")}>
            <Card>
                <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
                    <Select value={year} onChange={(e) => setYear(e.target.value)} options={yearOptions(true)} className="h-9 w-36!" aria-label={tx("Year")} />
                    <Segmented
                        size="sm"
                        label={tx("Show")}
                        value={voided ? "all" : "final"}
                        onChange={(v) => setVoided(v === "all")}
                        options={[
                            { value: "final", label: tx("Finalized") },
                            { value: "all", label: tx("Include voided") },
                        ]}
                    />
                </div>
                {!data ? <Loading error={error} reload={reload} /> : <DistributionRows items={data.items} />}
            </Card>
        </Shell>
    );
}

/** 5. Monthly profit distribution statement: printable, with payments. */
export function DistributionDetail() {
    const { id } = useParams();
    const money = useMoney();
    const fmt = useFormat();
    const monthLabel = useMonthLabel();
    const { can } = useAuth();
    const { data, error, reload } = useApiQuery(`/partnerships/distributions/${id}`, { staleMs: 3_000 });
    const [paying, setPaying] = useState(null);
    const [voidingPayment, setVoidingPayment] = useState(null);
    const [voiding, setVoiding] = useState(false);
    useDocumentTitle(tx("Profit distribution statement"));
    if (!data) return <Loading error={error} reload={reload} />;
    const d = data.distribution;
    const final = d.status === "final";
    const anyPaid = d.totals.paid > 0;
    return (
        <div className="mx-auto max-w-5xl">
            <PrintBar>
                {final && can("partners:distribute") && !anyPaid && (
                    <Button variant="secondary" onClick={() => setVoiding(true)}>
                        {tx("Void")}
                    </Button>
                )}
            </PrintBar>
            {!final && (
                <Alert tone="danger" title={tx("Voided")} className="mb-4">
                    {`${d.voided.by} · ${fmt.dateTime(d.voided.at)} · ${d.voided.reason}`}
                </Alert>
            )}
            <Card className="print:border-0 print:shadow-none">
                <CardBody className="space-y-6 p-6 sm:p-8">
                    <DocumentHeader title={tx("Profit distribution statement")} number={d.number} date={d.finalizedAt} />
                    <div className="flex flex-wrap justify-between gap-4 text-sm">
                        <div>
                            <p className="text-xs text-fg-subtle uppercase">{tx("Reporting month")}</p>
                            <p className="text-xl font-bold text-fg">{monthLabel(d.period)}</p>
                            <p className="text-fg-muted">{tx("Finalized by {{name}}", { name: d.auto ? tx("Automatic") : d.finalizedBy.name })}</p>
                            {d.note && <p className="text-fg-muted">{d.note}</p>}
                        </div>
                        <div className="min-w-64">
                            <Line label={tx("Total sales")} value={money(d.figures.revenue)} />
                            <Line label={tx("Cost of goods sold")} value={money(d.figures.costOfGoods)} />
                            <Line label={tx("Total expenses")} value={money(d.figures.expenses)} />
                            <Line label={tx("Net monthly profit")} value={money(d.figures.netProfit)} strong />
                            <Line label={`${tx("Shop reserve")}${d.reserve.type === "percent" ? ` (${d.reserve.value}%)` : ""}`} value={money(d.reserve.amount)} />
                            <Line label={tx("Distributable profit")} value={money(d.distributable)} strong tone="text-success" />
                        </div>
                    </div>
                    <div className="overflow-hidden rounded-xl border border-line">
                        <AllocationTable allocations={d.allocations} payments={data.payments} onPay={final && can("partners:pay") ? setPaying : undefined} />
                    </div>
                    <div>
                        <p className="mb-2 text-xs font-semibold text-fg-subtle uppercase">{tx("Payments")}</p>
                        <div className="overflow-hidden rounded-xl border border-line">
                            <PaymentTable items={data.payments} onVoid={can("partners:pay") ? setVoidingPayment : undefined} />
                        </div>
                    </div>
                </CardBody>
            </Card>
            {paying && <PayDialog distribution={d} allocation={paying} onClose={() => setPaying(null)} onDone={() => setPaying(null)} />}
            {voidingPayment && (
                <ReasonDialog
                    title={tx("Void payment {{n}}?", { n: voidingPayment.number })}
                    description={tx("It stays in the history, marked void, and the amount is owed to the partner again.")}
                    confirmLabel={tx("Void payment")}
                    url={`/partnerships/payments/${voidingPayment.id}/void`}
                    onClose={() => setVoidingPayment(null)}
                    onDone={() => setVoidingPayment(null)}
                />
            )}
            {voiding && (
                <ReasonDialog
                    title={tx("Void {{n}}?", { n: d.number })}
                    description={tx("Use this only if the month was finalized by mistake. It stays in the history, and the month can be finalized again.")}
                    confirmLabel={tx("Void")}
                    url={`/partnerships/distributions/${d.id}/void`}
                    onClose={() => setVoiding(false)}
                    onDone={() => setVoiding(false)}
                />
            )}
        </div>
    );
}

/* ─── 5. Partner payments ────────────────────────────────────────────────────────────────────── */

function usePartnerOptions(allLabel) {
    const { data } = useApiQuery("/partnerships/partners", { staleMs: 30_000 });
    return [{ value: "", label: allLabel }, ...(data?.items ?? []).map((p) => ({ value: p.id, label: p.name }))];
}

export function PaymentsPage() {
    const money = useMoney();
    const fmt = useFormat();
    const monthLabel = useMonthLabel();
    const methodLabel = useMethodLabel();
    const [f, setF] = useState({ partnerId: "", year: "", month: "", method: "" });
    const [page, setPage] = useState(1);
    const partners = usePartnerOptions(tx("All partners"));
    const set = (k) => (e) => {
        setPage(1);
        setF((s) => ({ ...s, [k]: e.target.value, ...(k === "year" && !e.target.value ? { month: "" } : {}) }));
    };
    const { data, error, reload, fetching } = useApiQuery(`/partnerships/payments${qs({ ...f, page, limit: 25 })}`, { staleMs: 5_000 });
    const exportCsv = async () => {
        const all = await api.get(`/partnerships/payments${qs({ ...f, page: 1, limit: 100 })}`);
        downloadCsv(
            "partner-payments.csv",
            [tx("Receipt"), tx("Payment date"), tx("Partner"), tx("For month"), tx("Method"), tx("Amount"), tx("Reference"), tx("Status")],
            all.items.map((p) => [p.number, fmt.date(p.paidAt), p.partner.name, monthLabel(p.distribution.period), methodLabel(p.method), p.amount, p.reference, p.voided ? tx("Voided") : ""])
        );
    };
    return (
        <Shell
            title={tx("Partner payments")}
            description={tx("Every profit payment to a partner. Open one to print its receipt.")}
            actions={
                <Button variant="secondary" leftIcon={Download} onClick={exportCsv}>
                    {tx("Download CSV")}
                </Button>
            }
        >
            <Card>
                <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
                    <Select value={f.partnerId} onChange={set("partnerId")} options={partners} className="h-9 w-48!" aria-label={tx("Partner")} />
                    <Select value={f.year} onChange={set("year")} options={yearOptions(true)} className="h-9 w-32!" aria-label={tx("Year")} />
                    <Select value={f.month} onChange={set("month")} disabled={!f.year} options={[{ value: "", label: tx("All months") }, ...Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: monthLabel(`2000-${String(i + 1).padStart(2, "0")}`).replace(/ 2000$/, "") }))]} className="h-9 w-40!" aria-label={tx("Month")} />
                    <Select value={f.method} onChange={set("method")} options={[{ value: "", label: tx("All methods") }, ...METHODS.map((m) => ({ value: m, label: methodLabel(m) }))]} className="h-9 w-40!" aria-label={tx("Method")} />
                    {data && <span className="ml-auto text-sm text-fg-muted">{tx("Total taken")}: <strong className="text-fg tabular">{money(data.totals.amount)}</strong></span>}
                </div>
                {!data ? (
                    <Loading error={error} reload={reload} />
                ) : (
                    <div className={cn(fetching && "opacity-60")}>
                        <PaymentTable items={data.items} />
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={tx("payments")} />
                    </div>
                )}
            </Card>
        </Shell>
    );
}

/** A payment receipt (print or save as PDF). */
export function PaymentReceipt() {
    const { id } = useParams();
    const money = useMoney();
    const fmt = useFormat();
    const monthLabel = useMonthLabel();
    const methodLabel = useMethodLabel();
    const [params] = useSearchParams();
    const { data, error, reload } = useApiQuery(`/partnerships/payments/${id}`, { staleMs: 5_000 });
    useDocumentTitle(tx("Profit payment receipt"));
    const printed = useRef(false);
    useEffect(() => {
        if (!data || printed.current || params.get("print") !== "1") return;
        printed.current = true;
        const t = setTimeout(() => window.print(), 300);
        return () => clearTimeout(t);
    }, [data, params]);
    if (!data) return <Loading error={error} reload={reload} />;
    const p = data.payment;
    return (
        <div className="mx-auto max-w-2xl">
            <PrintBar />
            {p.voided && (
                <Alert tone="danger" title={tx("This payment was voided")} className="mb-4">
                    {`${p.voided.by} · ${fmt.dateTime(p.voided.at)} · ${p.voided.reason}`}
                </Alert>
            )}
            <Card className="print:border-0 print:shadow-none">
                <CardBody className="space-y-5 p-6 sm:p-8">
                    <DocumentHeader title={tx("Profit payment receipt")} number={p.number} date={p.paidAt} />
                    <div className="text-sm">
                        <p className="text-xs text-fg-subtle uppercase">{tx("Paid to")}</p>
                        <p className="text-lg font-semibold text-fg">{p.partner.name}</p>
                        {data.partner && <p className="text-fg-muted">{[data.partner.phone, data.partner.email].filter(Boolean).join(" · ")}</p>}
                    </div>
                    <div className={cn("rounded-2xl border border-line p-5 text-center", p.voided && "opacity-60")}>
                        <p className="text-xs text-fg-subtle uppercase">{tx("Amount paid")}</p>
                        <p className={cn("text-4xl font-bold text-success tabular", p.voided && "line-through")}>{money(p.amount)}</p>
                    </div>
                    <div>
                        <Line label={tx("Profit for")} value={monthLabel(p.distribution.period)} />
                        {data.allocation && <Line label={tx("Share")} value={`${data.allocation.share}%`} />}
                        {data.allocation && <Line label={tx("Profit for the month")} value={money(data.allocation.amount)} />}
                        <Line label={tx("Payment method")} value={methodLabel(p.method)} />
                        {p.reference && <Line label={tx("Reference")} value={p.reference} />}
                        <Line label={tx("Still pending for the month after this")} value={money(p.remainingAfter)} strong />
                        {p.note && <Line label={tx("Note")} value={p.note} />}
                        <Line label={tx("Recorded by")} value={p.createdBy.name} />
                    </div>
                    <p className="border-t border-line pt-4 text-xs text-fg-muted">{tx("This is a payment of profit only. It does not change the partner's share or investment.")}</p>
                    <div className="grid grid-cols-2 gap-8 pt-10 text-center text-xs text-fg-muted">
                        <p className="border-t border-line pt-2">{tx("Paid by")}</p>
                        <p className="border-t border-line pt-2">{tx("Received by")}</p>
                    </div>
                </CardBody>
            </Card>
        </div>
    );
}

/* ─── 7. Reports ─────────────────────────────────────────────────────────────────────────────── */

export function ReportsPage() {
    const money = useMoney();
    const monthLabel = useMonthLabel();
    const navigate = useNavigate();
    const [year, setYear] = useState(String(new Date().getFullYear()));
    const [partnerId, setPartnerId] = useState("");
    const [month, setMonth] = useState("");
    const partners = usePartnerOptions(tx("All partners"));
    const { data, error, reload } = useApiQuery(`/partnerships/reports/yearly${qs({ year, partnerId })}`, { staleMs: 5_000 });
    const { data: all } = useApiQuery("/partnerships/partners", { staleMs: 10_000 });
    const months = (data?.months ?? []).filter((m) => !month || m.period.endsWith(`-${month.padStart(2, "0")}`));
    const exportYear = () =>
        downloadCsv(
            `profit-distribution-${year}.csv`,
            [tx("Month"), tx("Net profit"), tx("Shop reserve"), tx("Distributable"), tx("Allocated"), tx("Taken"), tx("Pending")],
            data.months.filter((m) => m.finalized).map((m) => [m.period, m.netProfit, m.reserve, m.distributable, m.allocated, m.paid, m.outstanding])
        );
    return (
        <Shell
            title={tx("Partnership reports")}
            description={tx("Monthly distributions, a yearly summary, each partner's totals and what is still owed.")}
            actions={
                <>
                    <Button variant="secondary" leftIcon={Download} disabled={!data} onClick={exportYear}>
                        {tx("Download CSV")}
                    </Button>
                    <Button variant="secondary" leftIcon={Printer} onClick={() => window.print()} className="print:hidden">
                        {tx("Print")}
                    </Button>
                </>
            }
        >
            <div className="mb-4 flex flex-wrap gap-3 print:hidden">
                <Select value={year} onChange={(e) => setYear(e.target.value)} options={yearOptions()} className="h-10 w-32!" aria-label={tx("Year")} />
                <Select value={month} onChange={(e) => setMonth(e.target.value)} options={[{ value: "", label: tx("All months") }, ...Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: monthLabel(`2000-${String(i + 1).padStart(2, "0")}`).replace(/ 2000$/, "") }))]} className="h-10 w-40!" aria-label={tx("Month")} />
                <Select value={partnerId} onChange={(e) => setPartnerId(e.target.value)} options={partners} className="h-10 w-48!" aria-label={tx("Partner")} />
            </div>
            {!data ? (
                <Loading error={error} reload={reload} />
            ) : (
                <div className="space-y-6">
                    <p className="hidden text-lg font-bold print:block">{tx("Partnership reports")} · {year}</p>
                    <div className="fit-stats gap-3">
                        <MetricCard label={tx("Net profit")} value={money(data.totals.netProfit)} hint={tx("{{n}} months", { n: data.totals.months })} icon={Coins} tone="info" />
                        <MetricCard label={tx("Shop reserve")} value={money(data.totals.reserve)} icon={PiggyBank} tone="purple" />
                        <MetricCard label={partnerId ? tx("Partner's profit") : tx("Distributable profit")} value={money(data.totals.allocated)} icon={HandCoins} tone="accent" />
                        <MetricCard label={tx("Taken")} value={money(data.totals.paid)} icon={CheckCircle2} tone="success" />
                        <MetricCard label={tx("Pending")} value={money(data.totals.outstanding)} icon={Wallet} tone={data.totals.outstanding > 0 ? "danger" : "neutral"} />
                    </div>
                    <Card>
                        <CardHeader title={tx("Yearly profit distribution summary")} icon={FileStack} />
                        <Table
                            rows={months.map((m) => ({ ...m, key: m.period }))}
                            rowKey="key"
                            onRowClick={(m) => m.finalized && navigate(`/partnerships/distributions/${m.id}`)}
                            columns={[
                                { key: "period", header: tx("Month"), render: (m) => <span className="font-medium">{monthLabel(m.period)}</span> },
                                { key: "net", header: tx("Net profit"), className: "text-right tabular", render: (m) => (m.finalized ? money(m.netProfit) : <span className="text-fg-subtle">{tx("Not finalized")}</span>) },
                                { key: "reserve", header: tx("Reserve"), className: "text-right tabular", hideBelow: "md", render: (m) => (m.finalized ? money(m.reserve) : "") },
                                { key: "alloc", header: partnerId ? tx("Profit") : tx("Distributable"), className: "text-right font-semibold tabular", render: (m) => (m.finalized ? money(m.allocated) : "") },
                                { key: "paid", header: tx("Taken"), className: "text-right text-success tabular", render: (m) => (m.finalized ? money(m.paid) : "") },
                                { key: "owed", header: tx("Pending"), className: "text-right tabular", render: (m) => (m.finalized ? <span className={m.outstanding > 0 ? "font-semibold text-danger" : "text-fg-muted"}>{money(m.outstanding)}</span> : "") },
                            ]}
                        />
                    </Card>
                    <Card>
                        <CardHeader title={tx("Partner totals for {{year}}", { year })} icon={Users} />
                        <Table
                            rows={data.partners.map((p) => ({ ...p, id: p.partner.id }))}
                            onRowClick={(p) => navigate(`/partnerships/partners/${p.id}`)}
                            empty={tx("No finalized months")}
                            columns={[
                                { key: "name", header: tx("Partner"), render: (p) => <span className="font-medium">{p.partner.name}</span> },
                                { key: "months", header: tx("Months"), className: "text-right tabular", hideBelow: "sm", render: (p) => p.months },
                                { key: "alloc", header: tx("Profit allocated"), className: "text-right tabular", render: (p) => money(p.allocated) },
                                { key: "paid", header: tx("Taken"), className: "text-right text-success tabular", render: (p) => money(p.paid) },
                                { key: "owed", header: tx("Pending"), className: "text-right tabular", render: (p) => <span className={p.outstanding > 0 ? "font-semibold text-danger" : "text-fg-muted"}>{money(p.outstanding)}</span> },
                            ]}
                        />
                    </Card>
                    {all && (
                        <Card>
                            <CardHeader title={tx("Outstanding partner balances")} description={tx("All months, everything still owed to each partner")} icon={Wallet} />
                            <Table
                                rows={all.items.filter((p) => !partnerId || p.id === partnerId)}
                                onRowClick={(p) => navigate(`/partnerships/partners/${p.id}`)}
                                empty={tx("No partners yet")}
                                columns={[
                                    { key: "name", header: tx("Partner"), render: (p) => <span className="font-medium">{p.name}</span> },
                                    { key: "share", header: tx("Share"), className: "text-right tabular", hideBelow: "sm", render: (p) => `${p.share}%` },
                                    { key: "alloc", header: tx("Profit allocated"), className: "text-right tabular", render: (p) => money(p.allocated) },
                                    { key: "paid", header: tx("Taken"), className: "text-right text-success tabular", render: (p) => money(p.paid) },
                                    { key: "owed", header: tx("Pending"), className: "text-right tabular", render: (p) => <span className={p.outstanding > 0 ? "font-bold text-danger" : "text-fg-muted"}>{money(p.outstanding)}</span> },
                                ]}
                            />
                        </Card>
                    )}
                </div>
            )}
        </Shell>
    );
}

/* ─── 2b. Settings: shares, reserve, automation, audit trail ─────────────────────────────────── */

export function PartnershipSettingsPage() {
    const { data: partners, error, reload } = useApiQuery("/partnerships/partners", { staleMs: 5_000 });
    const { data: s } = useApiQuery("/partnerships/settings", { staleMs: 5_000 });
    return (
        <Shell title={tx("Partnership settings")} description={tx("How shares are worked out, the shop's percentage and automatic monthly distribution. Every change is recorded.")}>
            {!partners || !s ? (
                <Loading error={error} reload={reload} />
            ) : (
                <div className="grid gap-5 lg:grid-cols-2">
                    <SharesCard data={partners} />
                    <ReserveCard key={s.settings.updatedAt ?? "new"} settings={s.settings} />
                    <AuditTrail className="lg:col-span-2" />
                </div>
            )}
        </Shell>
    );
}

/** Shares are never typed: they come from the money each partner put in. */
function SharesCard({ data }) {
    const money = useMoney();
    const active = data.items.filter((p) => p.isActive);
    return (
        <Card>
            <CardHeader title={tx("Profit shares")} description={tx("Worked out from the money: a partner's money ÷ all partners' money × 100. Change a partner's money on the Partners page.")} icon={Users} />
            <CardBody className="space-y-2 text-sm">
                {active.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-3">
                        <span className="min-w-0 truncate font-medium text-fg">
                            {p.name} {p.isOwner && <Badge tone="accent">{tx("Owner")}</Badge>}
                        </span>
                        <span className="tabular text-fg-muted">
                            {money(p.investment)} · <strong className="text-fg">{p.share}%</strong>
                        </span>
                    </div>
                ))}
                <div className="flex items-center justify-between border-t border-line pt-2 font-semibold">
                    <span>{tx("Total")}</span>
                    <span className="tabular">
                        {money(data.totalInvestment)} · {data.totalShare}%
                    </span>
                </div>
                {data.totalInvestment === 0 && <p className="text-xs text-fg-muted">{tx("Nobody has put money in yet, so the owner has 100%.")}</p>}
            </CardBody>
        </Card>
    );
}

function ReserveCard({ settings }) {
    const toast = useToast();
    const money = useMoney();
    const [v, setV] = useState({ reservePercent: String(settings.reservePercent), autoFinalize: settings.autoFinalize });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const pct = Number(v.reservePercent) || 0;
    const save = async () => {
        setBusy(true);
        setError(null);
        try {
            await api.put("/partnerships/settings", v);
            toast.success(tx("Settings saved"));
            refreshPartnerships();
        } catch (err) {
            setError(err);
        } finally {
            setBusy(false);
        }
    };
    return (
        <Card>
            <CardHeader title={tx("Shop percentage")} description={tx("The part of each month's profit kept in the business before it is shared. Never given to partners. You can change it for any month on the Monthly profit page.")} icon={Landmark} />
            <CardBody className="space-y-4">
                {error && <Alert tone="danger">{error.message}</Alert>}
                <Field label={tx("Default percentage each month")} error={error?.fields?.reservePercent} hint={tx("Example: profit {{a}}, {{p}}% → {{b}} kept, {{c}} shared", { a: money(8000), p: pct, b: money((8000 * pct) / 100), c: money(8000 - (8000 * pct) / 100) })}>
                    <Input value={v.reservePercent} onChange={(e) => setV((s) => ({ ...s, reservePercent: e.target.value }))} inputMode="decimal" right={<span className="text-sm text-fg-muted">%</span>} className="w-40!" />
                </Field>
                <SettingRow title={tx("Finalize each month automatically")} description={tx("On the 1st, last month's profit is finalized with the default percentage and the admins are told.")}>
                    <Switch checked={v.autoFinalize} onChange={(x) => setV((s) => ({ ...s, autoFinalize: x }))} label={tx("Finalize each month automatically")} />
                </SettingRow>
                <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
                    <span className="text-xs text-fg-muted">{settings.updatedBy ? tx("Last changed by {{name}}", { name: settings.updatedBy }) : ""}</span>
                    <Button loading={busy} onClick={save}>
                        {tx("Save")}
                    </Button>
                </div>
            </CardBody>
        </Card>
    );
}

const FIELD = { name: () => tx("Name"), phone: () => tx("Phone"), email: () => tx("Email"), address: () => tx("Address"), notes: () => tx("Notes"), investment: () => tx("Investment"), share: () => tx("Share"), joinedAt: () => tx("Partner since") };

function AuditTrail({ className }) {
    const fmt = useFormat();
    const monthLabel = useMonthLabel();
    const [page, setPage] = useState(1);
    const { data } = useApiQuery(`/partnerships/events${qs({ page, limit: 15 })}`, { staleMs: 5_000 });
    const describe = (e) => {
        const d = e.details ?? {};
        if (e.kind === "shares.changed") return (d.changes ?? []).map((c) => `${c.name}: ${c.from}% → ${c.to}%`).join(" · ");
        if (e.kind === "partner.updated") return Object.entries(d).map(([k, c]) => `${FIELD[k]?.() ?? k}: ${c.from || "—"} → ${c.to || "—"}`).join(" · ");
        if (e.kind === "partner.created") return `${d.name} · ${d.share}%`;
        if (e.kind === "distribution.finalized") return `${monthLabel(e.period)} · ${tx("Distributable profit")} ${d.distributable}`;
        if (e.kind === "payment.recorded") return `${d.number} · ${d.amount} · ${monthLabel(e.period)}`;
        if (e.kind.endsWith("voided") || e.kind === "partner.deactivated") return [d.number, d.reason].filter(Boolean).join(" · ");
        if (e.kind === "settings.changed") return `${tx("Shop percentage")}: ${d.after?.reservePercent}%${d.after?.autoFinalize ? ` · ${tx("automatic")}` : ""}`;
        if (e.kind.startsWith("capital.")) return `${d.name}: ${d.before} → ${d.after} · ${d.reason}${d.shares?.length ? ` · ${d.shares.join(" · ")}` : ""}`;
        if (e.kind === "partner.login") return d.email ?? "";
        return "";
    };
    return (
        <Card className={className}>
            <CardHeader title={tx("Audit trail")} description={tx("Every calculation, change and payment, with who did it")} icon={History} />
            {!data ? (
                <Skeleton className="m-5 h-40" />
            ) : (
                <>
                    <Table
                        rows={data.items}
                        empty={tx("Nothing yet")}
                        columns={[
                            { key: "at", header: tx("Date"), render: (e) => <span className="whitespace-nowrap text-fg-muted">{fmt.dateTime(e.at)}</span> },
                            { key: "kind", header: tx("Activity"), render: (e) => <span className="font-medium">{EVENT_LABEL[e.kind]?.() ?? e.kind}</span> },
                            { key: "details", header: tx("Details"), render: (e) => <span className="text-xs text-fg-muted">{describe(e)}</span> },
                            { key: "by", header: tx("By"), hideBelow: "sm", render: (e) => translateServer(e.by) },
                        ]}
                    />
                    <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={tx("entries")} />
                </>
            )}
        </Card>
    );
}

