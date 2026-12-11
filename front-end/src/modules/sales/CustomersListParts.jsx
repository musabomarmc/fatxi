import { motion } from "motion/react";
import { ArrowRight, CalendarClock, Coins, FileText, Phone, Users, Wallet } from "lucide-react";
import { Badge, CountUp, ProgressRing, Skeleton, TechBackdrop } from "../../components/ui/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { cn } from "../../lib/utils.js";
import { AccountBadge } from "./CustomerManage.jsx";
import { StatusBadge } from "./components.jsx";
import { useMoney, useT } from "./shared.js";
import { initials } from "../../lib/format.js";

/**
 * Customers page parts: the debt hero (night-navy brand panel with motion graphics) and the customer
 * cards. Figures come from GET /customers/summary and the customer list — nothing is computed here
 * beyond shares of those figures.
 */

/** Avatar colours: the brand's categorical steps, picked by name so a customer keeps their colour. */
const AVATAR = [
    "linear-gradient(135deg,#3d4dff,#8e2df5)",
    "linear-gradient(135deg,#0ea5d9,#3d4dff)",
    "linear-gradient(135deg,#d33cf0,#8e2df5)",
    "linear-gradient(135deg,#eb6834,#d33cf0)",
    "linear-gradient(135deg,#1baf7a,#0ea5d9)",
    "linear-gradient(135deg,#eda100,#eb6834)",
];
const hash = (s) => [...(s ?? "")].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);

export function Avatar({ name, className }) {
    return (
        <span className={cn("grid size-11 shrink-0 place-items-center rounded-2xl text-sm font-bold text-white shadow-[0_8px_18px_-10px_rgb(61_77_255/0.9)] ring-2 ring-white/60 dark:ring-white/10", className)} style={{ background: AVATAR[hash(name) % AVATAR.length] }} aria-hidden>
            {initials(name)}
        </span>
    );
}

/* ─── Hero ───────────────────────────────────────────────────────────────────────────────────── */

export function CustomersHero({ sum }) {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    if (!sum) return <Skeleton className="mb-6 h-56 rounded-3xl" />;
    const debtFree = sum.customers > 0 ? Math.round(((sum.customers - sum.customersWithDebt) / sum.customers) * 100) : 100;
    const overdue = Math.min(sum.overdueAmount, sum.totalOutstanding);
    const overduePct = sum.totalOutstanding > 0 ? (overdue / sum.totalOutstanding) * 100 : 0;
    const chips = [
        { icon: Users, label: t("customers.heroCustomers"), value: fmt.number(sum.customers) },
        { icon: Coins, label: t("customers.heroCollectedToday"), value: money(sum.collectedToday) },
        { icon: Wallet, label: t("customers.kpiCredit"), value: money(sum.totalStoreCredit) },
    ];
    return (
        <section className="brand-panel tone-brand relative mb-6 animate-rise overflow-hidden rounded-3xl bg-[linear-gradient(120deg,var(--brand-night),var(--brand-deeper)_50%,#1b1468)] p-5 shadow-card sm:p-7">
            <TechBackdrop variant="shop" />
            <span className="absolute inset-x-0 top-0 h-[3px] animate-[brand-flow_6s_linear_infinite] bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue),var(--brand-violet),var(--brand-magenta),var(--brand-cyan))] bg-[length:200%_100%]" aria-hidden />
            <div className="relative grid items-center gap-6 lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,17rem)]">
                <ProgressRing value={debtFree} size={140} stroke={10}>
                    <div>
                        <p className="text-3xl font-bold text-fg tabular">{debtFree}%</p>
                        <p className="text-[11px] font-semibold tracking-wide text-fg-muted uppercase">{t("customers.debtFree")}</p>
                    </div>
                </ProgressRing>
                <div className="min-w-0">
                    <p className="flex items-center gap-2 text-xs font-semibold tracking-wider text-(--brand-cyan) uppercase">
                        <span className="relative flex size-2" aria-hidden>
                            <span className="absolute inline-flex size-full animate-ping-soft rounded-full bg-(--brand-cyan)" />
                            <span className="relative inline-flex size-2 rounded-full bg-(--brand-cyan)" />
                        </span>
                        {t("customers.kpiOutstanding")}
                    </p>
                    <p className="mt-1 text-4xl font-bold tracking-tight [overflow-wrap:anywhere] text-fg tabular sm:text-5xl">
                        <CountUp value={sum.totalOutstanding} format={money} duration={1.2} />
                    </p>
                    <p className="mt-1 text-sm text-fg-muted">{t("customers.heroOwedBy", { count: sum.customersWithDebt })}</p>
                    <div className="mt-4 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-white/10">
                        <motion.div className="h-full rounded-l-full bg-[linear-gradient(90deg,#ff6b8b,#ff3d6e)]" initial={{ width: 0 }} animate={{ width: `${overduePct}%` }} transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }} />
                        <motion.div className="h-full flex-1 rounded-r-full bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue))]" initial={{ opacity: 0 }} animate={{ opacity: sum.totalOutstanding > 0 ? 1 : 0.25 }} transition={{ duration: 0.8, delay: 0.3 }} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap justify-between gap-2 text-xs font-medium tabular">
                        <span className="text-[#ff9db1]">
                            {t("customers.kpiOverdue")} {money(overdue)} · {t("customers.overdueInvoices", { count: sum.overdueInvoices })}
                        </span>
                        <span className="text-(--brand-cyan)">
                            {t("customers.notDueYet")} {money(sum.totalOutstanding - overdue)}
                        </span>
                    </div>
                </div>
                <ul className="grid gap-2 sm:grid-cols-3 lg:grid-cols-1">
                    {chips.map(({ icon: Icon, label, value }, i) => (
                        <motion.li key={label} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + i * 0.08, duration: 0.45 }} className="flex items-center gap-3 rounded-2xl bg-white/[0.06] px-3 py-2.5 ring-1 ring-white/10 backdrop-blur-sm">
                            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--brand-cyan),var(--brand-violet))] text-white">
                                <Icon className="size-4" aria-hidden />
                            </span>
                            <span className="min-w-0">
                                <span className="block truncate text-[11px] text-fg-muted">{label}</span>
                                <span className="block truncate font-semibold text-fg tabular">{value}</span>
                            </span>
                        </motion.li>
                    ))}
                </ul>
            </div>
        </section>
    );
}

/* ─── Customer card ──────────────────────────────────────────────────────────────────────────── */

const STRIP = {
    debt: "bg-[linear-gradient(90deg,#ff3d6e,#eb6834)]",
    wallet: "bg-[linear-gradient(90deg,var(--brand-violet),var(--brand-magenta))]",
    paid: "bg-[linear-gradient(90deg,#1baf7a,var(--brand-cyan))]",
    new: "bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue))]",
};

export function CustomerCard({ c, debts, onOpen, index = 0 }) {
    const t = useT();
    const money = useMoney();
    const fmt = useFormat();
    const state = c.debt > 0 ? "debt" : c.wallet > 0 ? "wallet" : c.salesCount > 0 ? "paid" : "new";
    const paidShare = c.totalPurchases > 0 ? Math.min(100, Math.round((c.totalPaid / c.totalPurchases) * 100)) : null;
    return (
        <motion.button
            type="button"
            onClick={onOpen}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: Math.min(index * 0.03, 0.4), ease: [0.16, 1, 0.3, 1] }}
            className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-surface text-left shadow-card transition duration-300 hover:-translate-y-1 hover:border-accent/40 hover:shadow-[0_18px_40px_-22px_rgb(61_77_255/0.7)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
            <span className={cn("h-1 w-full", debts ? STRIP[state] : STRIP.new)} aria-hidden />
            <span className="pointer-events-none absolute -top-12 -right-12 size-32 rounded-full bg-accent opacity-0 blur-2xl transition-opacity duration-500 group-hover:opacity-15" aria-hidden />
            <div className="flex flex-1 flex-col p-4">
                {/* The badge drops under the name when both don't fit (Somali labels are long). */}
                <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                    <div className="flex min-w-0 grow basis-44 items-start gap-3">
                        <Avatar name={c.name} className="transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-3" />
                        <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-1.5 font-semibold [overflow-wrap:anywhere] text-fg">
                                {c.name}
                                {c.isSystem && <Badge tone="info">{t("common.systemRecord")}</Badge>}
                            </p>
                            <p className="mt-0.5 flex items-center gap-1 text-sm text-fg-muted">
                                <Phone className="size-3.5 shrink-0" aria-hidden />
                                {c.phone || "—"}
                            </p>
                        </div>
                    </div>
                    <span className="flex max-w-full flex-wrap gap-1">
                        <AccountBadge customer={c} />
                        {debts && <StatusBadge status={c.status} />}
                    </span>
                </div>

                {debts && (
                    <div className="mt-4 rounded-xl bg-surface-2/70 p-3">
                        <div className="flex items-baseline justify-between gap-2">
                            <span className="text-xs text-fg-muted">{state === "wallet" ? t("customers.storeCredit") : t("customers.currentDebt")}</span>
                            <span className={cn("text-lg font-bold tabular", state === "debt" ? "text-danger" : state === "wallet" ? "text-special" : "text-fg")}>{state === "wallet" ? `+${money(c.wallet)}` : money(c.debt)}</span>
                        </div>
                        {paidShare !== null && (
                            <>
                                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3">
                                    <motion.div className={cn("h-full rounded-full", paidShare >= 100 ? "bg-[linear-gradient(90deg,#1baf7a,var(--brand-cyan))]" : "bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue))]")} initial={{ width: 0 }} animate={{ width: `${paidShare}%` }} transition={{ duration: 0.9, delay: 0.15 + Math.min(index * 0.03, 0.4) }} />
                                </div>
                                <p className="mt-1 text-[11px] text-fg-subtle tabular">{t("customers.paidOf", { pct: paidShare, total: money(c.totalPurchases) })}</p>
                            </>
                        )}
                    </div>
                )}

                <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs text-fg-muted">
                    <span className="flex items-center gap-3">
                        {debts && (
                            <span className="flex items-center gap-1">
                                <FileText className="size-3.5" aria-hidden />
                                {t("customers.invoicesCount", { count: c.salesCount ?? 0 })}
                            </span>
                        )}
                        <span className="flex items-center gap-1" title={c.lastPurchaseAt ? fmt.dateTime(c.lastPurchaseAt) : undefined}>
                            <CalendarClock className="size-3.5" aria-hidden />
                            {c.lastPurchaseAt ? fmt.relative(c.lastPurchaseAt) : t("customers.never")}
                        </span>
                    </span>
                    <ArrowRight className="size-4 text-fg-subtle transition-transform group-hover:translate-x-1 group-hover:text-accent-ink" aria-hidden />
                </div>
            </div>
        </motion.button>
    );
}
