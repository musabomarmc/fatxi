import { useState } from "react";
import { Banknote, Calendar, CalendarClock, MapPin, Phone, ReceiptText, ShoppingBag, StickyNote, UserRound } from "lucide-react";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { Badge, Button, Card, TechBackdrop } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { StatusBadge } from "./components.jsx";
import { useMoney, useT } from "./shared.js";

/**
 * Supplier profile building blocks: the animated hero, purchase boxes and payment boxes.
 * Motion (grid, beam, glow, data line) is decorative and switches off with reduced motion.
 */

const initials = (name = "") =>
    name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() ?? "")
        .join("") || "?";

/* ─── Hero ──────────────────────────────────────────────────────────────────── */

export function SupplierHero({ supplier: s, debts }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const tone = !debts ? "accent" : s.owed > 0 ? "danger" : s.advance > 0 ? "info" : "success";
    const paidShare = s.totalPurchases > 0 ? Math.min(100, Math.round((s.totalPaid / s.totalPurchases) * 100)) : 0;
    return (
        <Card className={cn(`tone-${tone} relative mb-6 overflow-hidden animate-rise`)}>
            <span className="absolute inset-x-0 top-0 z-10 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
            <TechBackdrop />
            <div className="relative grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                {/* Who */}
                <div className="flex min-w-0 gap-4">
                    <div className="relative shrink-0">
                        <span className="tone-tile grid size-16 place-items-center rounded-2xl text-xl font-bold tracking-tight">{initials(s.name)}</span>
                        <span className="absolute -right-1 -bottom-1 flex size-4" aria-hidden>
                            <span className="absolute inline-flex size-full animate-ping-soft rounded-full bg-[var(--tone)]" />
                            <span className="relative inline-flex size-4 rounded-full border-2 border-elevated bg-[var(--tone-2)]" />
                        </span>
                    </div>
                    <div className="min-w-0 space-y-2">
                        <p className="text-xl leading-tight font-bold [overflow-wrap:anywhere] text-fg">{s.name}</p>
                        <ul className="space-y-1.5 text-sm text-fg-muted">
                            {s.phone && (
                                <li className="flex items-center gap-2">
                                    <Phone className="size-4 shrink-0 text-[var(--tone-2)]" aria-hidden />
                                    <a href={`tel:${s.phone}`} className="font-medium text-fg tabular hover:underline">
                                        {s.phone}
                                    </a>
                                </li>
                            )}
                            {s.address && (
                                <li className="flex items-start gap-2">
                                    <MapPin className="mt-0.5 size-4 shrink-0 text-[var(--tone-2)]" aria-hidden />
                                    <span className="[overflow-wrap:anywhere]">{s.address}</span>
                                </li>
                            )}
                            <li className="flex items-center gap-2">
                                <UserRound className="size-4 shrink-0 text-[var(--tone-2)]" aria-hidden />
                                <span>
                                    {t("profile.createdBy", { name: s.createdBy.name })} · {fmt.date(s.createdAt)}
                                </span>
                            </li>
                        </ul>
                        {s.notes && (
                            <p className="flex items-start gap-2 rounded-xl border border-line/70 bg-elevated/70 px-3 py-2 text-sm whitespace-pre-wrap text-fg-muted backdrop-blur-sm">
                                <StickyNote className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                                <span className="min-w-0">{s.notes}</span>
                            </p>
                        )}
                    </div>
                </div>

                {/* Balance */}
                {debts && (
                    <div className="rounded-2xl border border-line/70 bg-elevated/80 p-4 backdrop-blur-sm">
                        <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                            <span className="tech-blink size-2 rounded-full bg-[var(--tone-2)]" aria-hidden />
                            {s.advance > 0 ? t("suppliers.advance") : t("suppliers.weOwe")}
                        </p>
                        <p className={cn("mt-1 text-3xl font-bold tracking-tight tabular sm:text-4xl", s.owed > 0 ? "text-danger" : s.advance > 0 ? "text-info" : "text-success")}>{money(s.advance > 0 ? s.advance : s.owed)}</p>
                        {s.owed <= 0 && s.advance <= 0 && <p className="text-sm font-medium text-success">{t("profile.settled")}</p>}
                        <div className="mt-4">
                            <div className="mb-1.5 flex justify-between text-xs text-fg-muted">
                                <span>{t("profile.paidOfBought")}</span>
                                <span className="font-semibold text-fg tabular">{paidShare}%</span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-surface-2">
                                <div className="tech-bar h-full rounded-full bg-[linear-gradient(90deg,var(--color-success),oklch(0.62_0.15_170))]" style={{ width: `${paidShare}%` }} />
                            </div>
                            <div className="mt-1.5 flex justify-between text-xs tabular">
                                <span className="text-success">{money(s.totalPaid)}</span>
                                <span className="text-fg-muted">{money(s.totalPurchases)}</span>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </Card>
    );
}

/* ─── Purchase as a box ─────────────────────────────────────────────────────── */

const PURCHASE_TONE = { overdue: "danger", unpaid: "warning", partial: "info", paid: "success", returned: "neutral" };

export function PurchaseCard({ purchase: p, onOpen }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const [now] = useState(() => Date.now());
    const status = p.overdue ? "overdue" : p.status;
    const tone = PURCHASE_TONE[status] ?? "accent";
    const total = p.netTotal ?? p.total;
    const share = total > 0 ? Math.min(100, Math.round((p.amountPaid / total) * 100)) : 100;
    const shown = p.items.slice(0, 2);
    const more = p.items.length - shown.length;
    return (
        <div className="group relative h-full">
            <Card className={cn(`tone-${tone} tech-card pointer-events-none flex h-full flex-col p-4`)}>
                <span className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-[11rem] flex-1 items-center gap-2.5">
                        <span className="tone-tile grid size-10 shrink-0 place-items-center rounded-xl transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110">
                            <ShoppingBag className="size-[18px]" aria-hidden />
                        </span>
                        <div className="min-w-0">
                            <p className="font-mono text-sm font-bold tracking-tight text-fg">{p.purchaseNumber}</p>
                            <p className="flex items-center gap-1 text-xs text-fg-muted">
                                <Calendar className="size-3 shrink-0" aria-hidden />
                                <span className="whitespace-nowrap">{fmt.dateTime(p.createdAt)}</span>
                            </p>
                        </div>
                    </div>
                    <StatusBadge status={status} />
                </div>

                <ul className="mb-3 space-y-1 text-sm">
                    {shown.map((i, k) => (
                        <li key={k} className="flex items-baseline justify-between gap-2">
                            <span className="min-w-0 truncate text-fg">{i.productName}</span>
                            <span className="shrink-0 text-xs text-fg-muted tabular">
                                {i.quantity} {i.levelName}
                            </span>
                        </li>
                    ))}
                    {more > 0 && <li className="text-xs font-medium text-[var(--tone-2)]">{t("profile.moreItems", { count: more })}</li>}
                    {p.supplierInvoice && (
                        <li className="flex items-center gap-1 text-xs text-fg-subtle">
                            <ReceiptText className="size-3" aria-hidden />
                            <span className="font-mono">{p.supplierInvoice}</span>
                        </li>
                    )}
                </ul>

                <div className="mt-auto rounded-xl border border-line/60 bg-surface/70 p-3">
                    <div className="grid grid-cols-3 gap-2">
                        <div>
                            <span className="block text-[11px] leading-tight font-semibold text-fg-muted">{t("common.total")}</span>
                            <span className="text-sm font-bold text-fg tabular">{money(total)}</span>
                        </div>
                        <div>
                            <span className="block text-[11px] leading-tight font-semibold text-success">{t("common.paid")}</span>
                            <span className="text-sm font-bold text-success tabular">{money(p.amountPaid)}</span>
                        </div>
                        <div className="text-end">
                            <span className={cn("block text-[11px] leading-tight font-semibold", p.balanceDue > 0 ? "text-danger" : "text-fg-muted")}>{t("common.due")}</span>
                            <span className={cn("text-sm font-bold tabular", p.balanceDue > 0 ? "text-danger" : "text-fg-muted")}>{money(p.balanceDue)}</span>
                        </div>
                    </div>
                    <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={t("profile.paidShare", { pct: share })}>
                        <div className="tech-bar h-full rounded-full bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" style={{ width: `${share}%` }} />
                    </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    {p.balanceDue > 0 && p.dueDate ? (
                        <span className={cn("flex items-center gap-1", p.overdue ? "font-semibold text-danger" : "text-fg-muted")}>
                            {p.overdue && <span className="tech-blink size-1.5 rounded-full bg-danger" aria-hidden />}
                            <CalendarClock className="size-3.5" aria-hidden />
                            {fmt.date(p.dueDate)}
                            {p.overdue && <span>· {t("profile.daysLate", { count: Math.max(1, Math.floor((now - new Date(p.dueDate)) / 86_400_000)) })}</span>}
                        </span>
                    ) : (
                        <span />
                    )}
                    <span className="font-semibold text-fg-muted tabular">{t("profile.paidShare", { pct: share })}</span>
                </div>
            </Card>
            <button type="button" onClick={onOpen} aria-label={p.purchaseNumber} className="absolute inset-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" />
        </div>
    );
}

/* ─── Payment as a box ──────────────────────────────────────────────────────── */

export function SupplierPaymentCard({ payment: p, onOpen, onReverse }) {
    const t = useT();
    const fmt = useFormat();
    const money = useMoney();
    const tone = p.reversed ? "neutral" : "success";
    return (
        <div className="group relative h-full">
            <Card className={cn(`tone-${tone} tech-card pointer-events-none flex h-full flex-col p-4`, p.reversed && "opacity-75")}>
                <span className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-[11rem] flex-1 items-center gap-2.5">
                        <span className="tone-tile grid size-10 shrink-0 place-items-center rounded-xl transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110">
                            <Banknote className="size-[18px]" aria-hidden />
                        </span>
                        <div className="min-w-0">
                            <p className="font-mono text-sm font-bold tracking-tight text-fg">{p.paymentNumber}</p>
                            <p className="flex items-center gap-1 text-xs text-fg-muted">
                                <Calendar className="size-3 shrink-0" aria-hidden />
                                <span className="whitespace-nowrap">{fmt.dateTime(p.paidAt)}</span>
                            </p>
                        </div>
                    </div>
                    {p.reversed ? <Badge>{t("pay.reversed")}</Badge> : <Badge tone="info">{t(`methods.${p.method}`)}</Badge>}
                </div>

                <p className={cn("text-2xl font-bold tracking-tight tabular", p.reversed ? "text-fg-subtle line-through" : "text-success")}>{money(p.amount)}</p>

                <div className="mt-3 space-y-1.5 text-xs">
                    <p className="text-fg-muted">{t("pay.appliedTo")}</p>
                    <div className="flex flex-wrap gap-1.5">
                        {p.allocations.map((a) => (
                            <span key={a.purchase} className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] text-fg">
                                {a.purchaseNumber} · {money(a.amount)}
                            </span>
                        ))}
                        {p.advanceAdded > 0 && <span className="rounded-md bg-info-soft px-1.5 py-0.5 text-[11px] font-medium text-info">{`${t("suppliers.advance")} · ${money(p.advanceAdded)}`}</span>}
                        {!p.allocations.length && !(p.advanceAdded > 0) && <span className="text-fg-subtle">—</span>}
                    </div>
                </div>

                <div className={cn("mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line/60 pt-2.5 text-xs text-fg-muted", onReverse && !p.reversed && "pe-20")}>
                    <span className="flex items-center gap-1">
                        <UserRound className="size-3.5" aria-hidden />
                        {p.paidBy.name}
                    </span>
                    {p.reference && <span className="font-mono">{p.reference}</span>}
                </div>
            </Card>
            <button type="button" onClick={onOpen} aria-label={p.paymentNumber} className="absolute inset-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" />
            {onReverse && !p.reversed && (
                <div className="absolute end-3 bottom-2.5 z-10">
                    <Button size="xs" variant="ghost" onClick={onReverse}>
                        {t("pay.reverse")}
                    </Button>
                </div>
            )}
        </div>
    );
}

/** Grid of boxes that rise in one after another. */
export function BoxGrid({ children, className }) {
    return <div className={cn("fit-cards stagger gap-3.5 p-4", className)}>{children}</div>;
}
