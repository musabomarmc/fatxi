import { ArrowRight, Calendar, CalendarClock, HandCoins, KeyRound, MapPin, MessageCircle, MessageSquareText, Phone, ShieldAlert, ShieldCheck, StickyNote, UserRound } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useApiQuery } from "../../hooks/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { Badge, Button, Card, ProgressRing, Skeleton, TechBackdrop } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { AccountBadge } from "./CustomerManage.jsx";
import { InvoiceCard, InvoiceGrid } from "./components.jsx";
import { useMoney, useT } from "./shared.js";

/**
 * Customer profile building blocks: the animated hero (who, how to reach them, credit and payment
 * health), receipt boxes and the recent-invoices strip. Motion is decorative and switches off with
 * reduced motion.
 */

const initials = (name = "") =>
    name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() ?? "")
        .join("") || "?";

/** International number for WhatsApp: local Somali numbers (0…) get the 252 country code. */
const waNumber = (phone = "") => {
    const d = phone.replace(/\D/g, "");
    if (!d) return null;
    if (d.startsWith("252")) return d;
    return d.startsWith("0") ? `252${d.slice(1)}` : d;
};

/** good · watch · risk, from what is overdue and how much of what they bought they have paid. */
export function paymentHealth(c, overview) {
    if (!c.salesCount) return null;
    if (overview?.overdue > 0) return "risk";
    const share = c.totalPurchases > 0 ? c.totalPaid / c.totalPurchases : 1;
    return share >= 0.8 ? "good" : "watch";
}
const HEALTH = { good: { tone: "success", icon: ShieldCheck }, watch: { tone: "warning", icon: ShieldAlert }, risk: { tone: "danger", icon: ShieldAlert } };

/* ─── Hero ──────────────────────────────────────────────────────────────────── */

export function CustomerHero({ customer: c, debts, agreement, onPay }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const { data } = useApiQuery(debts ? `/customers/${c.id}/overview` : null, { staleMs: 3_000 });
    const o = data?.overview;
    const status = c.accountStatus ?? "active";
    const tone = status !== "active" ? "neutral" : !debts ? "accent" : c.debt > 0 ? (o?.overdue > 0 ? "danger" : "warning") : c.storeCredit > 0 ? "purple" : "success";
    const health = debts ? paymentHealth(c, o) : null;
    const wa = waNumber(c.phone);
    // The ring: share of the debt limit in use, or (no limit) share of everything bought that is paid.
    const limit = c.debtLimit;
    const ring = limit ? Math.round(Math.min(100, (c.debt / Math.max(limit, 0.01)) * 100)) : c.totalPurchases > 0 ? Math.round(Math.min(100, (c.totalPaid / c.totalPurchases) * 100)) : 0;
    return (
        <Card className={`tone-${tone} relative mb-6 animate-rise overflow-hidden`}>
            <span className="absolute inset-x-0 top-0 z-10 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
            <TechBackdrop />
            <div className="relative grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
                {/* Who and how to reach them */}
                <div className="min-w-0 space-y-4">
                    <div className="flex min-w-0 gap-4">
                        <div className="relative shrink-0">
                            <span className="tone-tile grid size-16 place-items-center rounded-2xl text-xl font-bold tracking-tight">{initials(c.name)}</span>
                            <span className="absolute -right-1 -bottom-1 flex size-4" aria-hidden>
                                <span className="absolute inline-flex size-full animate-ping-soft rounded-full bg-[var(--tone)]" />
                                <span className="relative inline-flex size-4 rounded-full border-2 border-elevated bg-[var(--tone-2)]" />
                            </span>
                        </div>
                        <div className="min-w-0 space-y-1.5">
                            <p className="text-xl leading-tight font-bold [overflow-wrap:anywhere] text-fg">{c.name}</p>
                            <div className="flex flex-wrap gap-1.5">
                                {c.isSystem && <Badge tone="info">{t("common.systemRecord")}</Badge>}
                                <AccountBadge customer={c} always />
                                {c.creditAllowed ? <Badge tone="info">{t("account.creditAllowed")}</Badge> : <Badge tone="danger">{t("account.creditDenied")}</Badge>}
                                {c.blockWhenOverdue && <Badge tone="warning">{t("account.blockOverdueShort")}</Badge>}
                                {health && (
                                    <Badge tone={HEALTH[health].tone} icon={HEALTH[health].icon}>
                                        {t(`cprofile.health.${health}`)}
                                    </Badge>
                                )}
                            </div>
                        </div>
                    </div>

                    <ul className="grid gap-x-6 gap-y-1.5 text-sm text-fg-muted sm:grid-cols-2">
                        {c.phone && (
                            <li className="flex items-center gap-2">
                                <Phone className="size-4 shrink-0 text-[var(--tone-2)]" aria-hidden />
                                <span className="font-medium text-fg tabular">{c.phone}</span>
                            </li>
                        )}
                        {c.address && (
                            <li className="flex items-start gap-2">
                                <MapPin className="mt-0.5 size-4 shrink-0 text-[var(--tone-2)]" aria-hidden />
                                <span className="[overflow-wrap:anywhere]">{c.address}</span>
                            </li>
                        )}
                        <li className="flex items-center gap-2">
                            <UserRound className="size-4 shrink-0 text-[var(--tone-2)]" aria-hidden />
                            <span>{t("cprofile.since", { date: fmt.date(c.createdAt), name: c.createdBy.name })}</span>
                        </li>
                        <li className="flex items-center gap-2">
                            <KeyRound className="size-4 shrink-0 text-[var(--tone-2)]" aria-hidden />
                            <span>{c.login?.enabled ? t("login.canSignIn") : t("login.cannotSignIn")}</span>
                        </li>
                    </ul>

                    {c.phone && (
                        <div className="flex flex-wrap gap-2">
                            <Button size="sm" variant="secondary" leftIcon={Phone} href={`tel:${c.phone}`}>
                                {t("cprofile.call")}
                            </Button>
                            {wa && (
                                <Button size="sm" variant="secondary" leftIcon={MessageCircle} href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer">
                                    WhatsApp
                                </Button>
                            )}
                            <Button size="sm" variant="secondary" leftIcon={MessageSquareText} href={`sms:${c.phone}`}>
                                {t("cprofile.sms")}
                            </Button>
                        </div>
                    )}

                    {c.notes && (
                        <p className="flex items-start gap-2 rounded-xl border border-line/70 bg-elevated/70 px-3 py-2 text-sm whitespace-pre-wrap text-fg-muted backdrop-blur-sm">
                            <StickyNote className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                            <span className="min-w-0">{c.notes}</span>
                        </p>
                    )}
                </div>

                {/* Money */}
                {debts && (
                    <div className="flex flex-wrap items-center gap-5 rounded-2xl border border-line/70 bg-elevated/80 p-4 backdrop-blur-sm">
                        <ProgressRing value={ring} size={120} stroke={9}>
                            <div>
                                <p className="text-xl font-bold text-fg tabular">{ring}%</p>
                                <p className="px-2 text-[10px] leading-tight font-semibold tracking-wide text-fg-muted uppercase">{limit ? t("cprofile.limitUsed") : t("cprofile.paid")}</p>
                            </div>
                        </ProgressRing>
                        <div className="min-w-0 flex-1 basis-40">
                            <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                                <span className="tech-blink size-2 rounded-full bg-[var(--tone-2)]" aria-hidden />
                                {c.storeCredit > 0 ? t("customers.storeCredit") : t("customers.currentDebt")}
                            </p>
                            <p className={cn("mt-1 text-3xl font-bold tracking-tight [overflow-wrap:anywhere] tabular", c.debt > 0 ? "text-danger" : c.storeCredit > 0 ? "text-special" : "text-success")}>{money(c.storeCredit > 0 ? c.storeCredit : c.debt)}</p>
                            {c.debt <= 0 && c.storeCredit <= 0 && <p className="text-sm font-medium text-success">{t("cprofile.settled")}</p>}
                            <dl className="mt-2 space-y-1 text-xs">
                                {o?.overdue > 0 && (
                                    <div className="flex justify-between gap-2 font-semibold text-danger">
                                        <dt>{t("account.overdueDebt")}</dt>
                                        <dd className="tabular">{money(o.overdue)}</dd>
                                    </div>
                                )}
                                <div className="flex justify-between gap-2 text-fg-muted">
                                    <dt>{t("account.debtLimit")}</dt>
                                    <dd className="text-fg tabular">{limit ? money(limit) : t("account.noLimit")}</dd>
                                </div>
                                {agreement?.dueDate && (
                                    <div className={cn("flex justify-between gap-2", agreement.state === "overdue" ? "font-semibold text-danger" : "text-fg-muted")}>
                                        <dt className="flex items-center gap-1">
                                            <CalendarClock className="size-3.5" aria-hidden />
                                            {t("debt.nextPayment")}
                                        </dt>
                                        <dd className="text-fg tabular">{fmt.date(`${agreement.dueDate}T12:00:00`)}</dd>
                                    </div>
                                )}
                            </dl>
                            {onPay && c.debt > 0 && (
                                <Button size="sm" className="mt-3" leftIcon={HandCoins} onClick={onPay}>
                                    {t("debt.registerPayment")}
                                </Button>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </Card>
    );
}

/* ─── Recent invoices on the overview ───────────────────────────────────────── */

export function RecentInvoices({ customerId, onSeeAll }) {
    const t = useT();
    const navigate = useNavigate();
    const { data } = useApiQuery(`/customers/${customerId}/invoices?status=all&page=1&limit=5`, { staleMs: 3_000 });
    if (!data) return <Skeleton className="mb-6 h-48" />;
    if (!data.items.length) return null;
    return (
        <Card className="mb-6 overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
                <p className="text-sm font-semibold text-fg">{t("cprofile.recent")}</p>
                <Button size="sm" variant="ghost" rightIcon={ArrowRight} onClick={onSeeAll}>
                    {t("cprofile.seeAll")}
                </Button>
            </div>
            <InvoiceGrid>
                {data.items.slice(0, 3).map((s) => (
                    <InvoiceCard key={s.id} sale={s} showCustomer={false} onOpen={() => navigate(`/sales/${s.id}`)} />
                ))}
            </InvoiceGrid>
        </Card>
    );
}

/* ─── Receipt as a box ──────────────────────────────────────────────────────── */

export function CustomerPaymentCard({ payment: p, onOpen, onReverse }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const tone = p.reversed ? "neutral" : "success";
    return (
        <div className={`tone-${tone} tech-lift group relative h-full`}>
            <Card className={cn("pointer-events-none relative flex h-full flex-col overflow-hidden p-4 transition-[border-color,box-shadow] duration-300 group-hover:border-[color:oklch(from_var(--tone)_l_c_h/0.5)] group-hover:shadow-[0_14px_30px_-14px_oklch(from_var(--tone-2)_l_c_h/0.45)]", p.reversed && "opacity-75")}>
                <span className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
                <span className="tech-sheen" aria-hidden />
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-[11rem] flex-1 items-center gap-2.5">
                        <span className="tone-tile grid size-10 shrink-0 place-items-center rounded-xl transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110">
                            <HandCoins className="size-[18px]" aria-hidden />
                        </span>
                        <div className="min-w-0">
                            <p className="font-mono text-sm font-bold tracking-tight text-fg">{p.receiptNumber}</p>
                            <p className="flex items-center gap-1 text-xs text-fg-muted">
                                <Calendar className="size-3 shrink-0" aria-hidden />
                                <span className="whitespace-nowrap">{fmt.dateTime(p.paidAt)}</span>
                            </p>
                        </div>
                    </div>
                    {p.reversed ? <Badge>{t("payment.reversed")}</Badge> : <Badge tone="info">{t(`methods.${p.method}`)}</Badge>}
                </div>

                <p className={cn("text-2xl font-bold tracking-tight tabular", p.reversed ? "text-fg-subtle line-through" : "text-success")}>{money(p.amount)}</p>

                <div className="mt-3 space-y-1.5 text-xs">
                    <p className="text-fg-muted">{t("receipt.appliedTo")}</p>
                    <div className="flex flex-wrap gap-1.5">
                        {p.allocations.map((a) => (
                            <span key={a.invoiceNumber} className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] text-fg">
                                {a.invoiceNumber} · {money(a.amount)}
                            </span>
                        ))}
                        {p.creditAdded > 0 && <span className="rounded-md bg-special-soft px-1.5 py-0.5 text-[11px] font-medium text-special">{`${t("customers.storeCredit")} · ${money(p.creditAdded)}`}</span>}
                        {!p.allocations.length && !(p.creditAdded > 0) && <span className="text-fg-subtle">—</span>}
                    </div>
                    {p.notes && <p className="text-fg-subtle">“{p.notes}”</p>}
                </div>

                <dl className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-line/60 bg-surface/70 p-2.5 text-xs">
                    <div>
                        <dt className="text-fg-muted">{t("debt.debtAfter")}</dt>
                        <dd className={cn("font-semibold tabular", p.balanceAfter > 0 ? "text-danger" : "text-success")}>{p.balanceAfter === null ? "—" : p.balanceAfter < 0 ? `+${money(-p.balanceAfter)}` : money(p.balanceAfter)}</dd>
                    </div>
                    <div className="text-end">
                        <dt className="text-fg-muted">{t("debt.nextPayment")}</dt>
                        <dd className="font-semibold text-fg">{p.nextPaymentDate ? fmt.date(p.nextPaymentDate) : "—"}</dd>
                    </div>
                </dl>

                <div className={cn("mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line/60 pt-2.5 text-xs text-fg-muted", onReverse && !p.reversed && "pe-20")}>
                    <span className="flex items-center gap-1">
                        <UserRound className="size-3.5" aria-hidden />
                        {p.receivedBy.name}
                    </span>
                </div>
            </Card>
            <button type="button" onClick={onOpen} aria-label={p.receiptNumber} className="absolute inset-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" />
            {onReverse && !p.reversed && (
                <div className="absolute end-3 bottom-2.5 z-10">
                    <Button size="xs" variant="ghost" onClick={onReverse}>
                        {t("payment.reverse")}
                    </Button>
                </div>
            )}
        </div>
    );
}
