import { Check, Clock, X } from "lucide-react";
import { Card, TechBackdrop } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { useT } from "./shared.js";

/**
 * Customer-side building blocks: a hero with the shopping motion graphics (icons floating up,
 * pulsing rings) and the order tracker. Decorative motion stops with reduced motion.
 */

export function PortalHero({ tone = "accent", icon: Icon, eyebrow, title, subtitle, actions, children, className }) {
    return (
        <Card className={cn(`tone-${tone} relative mb-6 animate-rise overflow-hidden`, className)}>
            <span className="absolute inset-x-0 top-0 z-10 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
            <TechBackdrop variant="shop" />
            <div className="relative space-y-5 p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-4">
                        {Icon && (
                            <span className="tone-tile grid size-14 shrink-0 place-items-center rounded-2xl">
                                <Icon className="size-7" aria-hidden />
                            </span>
                        )}
                        <div className="min-w-0">
                            {eyebrow && (
                                <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                                    <span className="relative flex size-2" aria-hidden>
                                        <span className="absolute inline-flex size-full animate-ping-soft rounded-full bg-[var(--tone)]" />
                                        <span className="relative inline-flex size-2 rounded-full bg-[var(--tone-2)]" />
                                    </span>
                                    {eyebrow}
                                </p>
                            )}
                            <p className="text-2xl leading-tight font-bold tracking-tight [overflow-wrap:anywhere] text-fg sm:text-3xl">{title}</p>
                            {subtitle && <p className="mt-0.5 text-sm text-fg-muted">{subtitle}</p>}
                        </div>
                    </div>
                    {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
                </div>
                {children}
            </div>
        </Card>
    );
}

/** A glassy figure inside a hero. */
export function HeroStat({ label, value, hint, tone }) {
    return (
        <div className="min-w-0 rounded-2xl border border-line/70 bg-elevated/80 p-3.5 backdrop-blur-sm">
            <p className="text-xs font-semibold tracking-wide text-fg-muted uppercase">{label}</p>
            <p className={cn("mt-1 text-xl font-bold tracking-tight [overflow-wrap:anywhere] tabular sm:text-2xl", tone ?? "text-fg")}>{value}</p>
            {hint && <p className="mt-0.5 text-xs text-fg-subtle">{hint}</p>}
        </div>
    );
}

/**
 * Where an order request is: Sent → The store checks it → Invoice ready.
 * Rejected and cancelled stop at the middle step (red / grey).
 */
export function OrderTracker({ order: o }) {
    const t = useT();
    const steps = [
        { key: "sent", label: t("orders.track.sent"), state: "done" },
        {
            key: "review",
            label: o.status === "rejected" ? t("orders.status.rejected") : o.status === "cancelled" ? t("orders.status.cancelled") : t("orders.track.review"),
            state: o.status === "pending" ? "current" : o.status === "approved" ? "done" : o.status === "rejected" ? "failed" : "stopped",
        },
        { key: "invoice", label: t("orders.track.invoice"), state: o.status === "approved" ? "done" : "todo" },
    ];
    const reached = steps.filter((s) => s.state === "done").length;
    const fill = o.status === "approved" ? 100 : 50;
    return (
        <div className="relative">
            {/* Track behind the dots */}
            <div className="absolute inset-x-4 top-3 h-1 rounded-full bg-surface-2" aria-hidden />
            <div className={cn("tech-step absolute start-4 top-3 h-1 rounded-full", o.status === "rejected" ? "bg-danger" : o.status === "cancelled" ? "bg-fg-subtle" : "bg-[linear-gradient(90deg,var(--color-success),oklch(0.62_0.15_170))]")} style={{ width: `calc((100% - 2rem) * ${fill / 100})` }} aria-hidden />
            <ol className="relative grid grid-cols-3 text-center" aria-label={t("orders.track.label", { done: reached, total: steps.length })}>
                {steps.map((s, i) => (
                    <li key={s.key} className={cn("flex flex-col items-center gap-1.5", i === 0 && "items-start text-start", i === 2 && "items-end text-end")}>
                        <span
                            className={cn(
                                "relative grid size-7 place-items-center rounded-full border-2 text-white",
                                s.state === "done" && "border-success bg-success",
                                s.state === "current" && "border-warning bg-warning",
                                s.state === "failed" && "border-danger bg-danger",
                                s.state === "stopped" && "border-fg-subtle bg-fg-subtle",
                                s.state === "todo" && "border-line bg-elevated text-fg-subtle"
                            )}
                        >
                            {s.state === "current" && <span className="absolute inset-0 animate-ping-soft rounded-full bg-warning" aria-hidden />}
                            {s.state === "done" ? <Check className="relative size-3.5" /> : s.state === "current" ? <Clock className="relative size-3.5" /> : s.state === "todo" ? <span className="size-1.5 rounded-full bg-fg-subtle" /> : <X className="relative size-3.5" />}
                        </span>
                        <span className={cn("text-[11px] leading-tight font-semibold", s.state === "todo" ? "text-fg-subtle" : s.state === "failed" ? "text-danger" : s.state === "current" ? "text-warning" : "text-fg")}>{s.label}</span>
                    </li>
                ))}
            </ol>
        </div>
    );
}
