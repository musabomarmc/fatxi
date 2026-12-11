import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { cn } from "../../lib/utils.js";
import { Card } from "./Card.jsx";
import { CountUp } from "./Charts.jsx";
import { Skeleton } from "./Feedback.jsx";

const TONES = ["neutral", "accent", "success", "warning", "danger", "info", "purple", "profit", "gold", "teal"];

/**
 * A colourful statistic card: gradient icon tile, a colour bar along the top, a soft glow, a lift on
 * hover and a counting animation for plain numbers. `tone` picks the colour family:
 * success (green) · danger (red) · warning (orange) · info (blue) · purple · accent (brand) · neutral.
 */
export function MetricCard({ label, value, hint, icon: Icon, tone = "neutral", to, attention = false, className }) {
    const t = TONES.includes(tone) ? tone : "neutral";
    const shown = typeof value === "number" ? <CountUp value={value} format={(v) => Math.round(v).toLocaleString()} /> : value;
    const body = (
        <Card
            interactive
            className={cn(
                `tone-${t} group relative flex h-full animate-rise flex-col gap-3 overflow-hidden p-4`,
                attention && "border-[color:oklch(from_var(--tone-2)_l_c_h/0.45)] shadow-[0_0_0_3px_oklch(from_var(--tone)_l_c_h/0.12)]",
                className
            )}
        >
            <span className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
            <span className="pointer-events-none absolute -top-10 -right-10 size-32 rounded-full bg-[var(--tone)] opacity-[0.09] blur-2xl transition-opacity duration-300 group-hover:opacity-20" aria-hidden />
            <div className="relative flex items-start justify-between gap-3">
                {Icon && (
                    <span className="tone-tile grid size-10 shrink-0 place-items-center rounded-xl transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110">
                        <Icon className="size-[18px]" aria-hidden />
                    </span>
                )}
                {to && <ArrowUpRight className="size-4 text-fg-subtle transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-fg" aria-hidden />}
            </div>
            <div className="relative min-w-0">
                <p className="text-sm font-medium text-fg-muted">{label}</p>
                {/* Long words (e.g. "No date agreed") wrap smaller instead of being cut off. */}
                <div className={cn("mt-0.5 font-bold tracking-tight [overflow-wrap:anywhere] text-fg tabular", typeof value === "string" && value.length > 11 ? "text-lg leading-snug" : "text-2xl")}>{shown ?? <Skeleton className="h-7 w-16" />}</div>
                {hint && <p className="mt-0.5 text-xs text-fg-subtle">{hint}</p>}
            </div>
        </Card>
    );
    return to ? (
        <Link to={to} data-no-underline className="block h-full rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            {body}
        </Link>
    ) : (
        body
    );
}
