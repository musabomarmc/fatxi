import { AnimatePresence, motion } from "motion/react";
import { initials } from "../../lib/format.js";
import { cn } from "../../lib/utils.js";

const TONES = {
    neutral: "bg-surface-2 text-fg-muted ring-line",
    accent: "bg-accent-soft text-accent-ink ring-accent/20",
    success: "bg-success-soft text-success ring-success/20",
    warning: "bg-warning-soft text-warning ring-warning/25",
    danger: "bg-danger-soft text-danger ring-danger/20",
    info: "bg-info-soft text-info ring-info/20",
    purple: "bg-special-soft text-special ring-special/20",
};

export function Badge({ tone = "neutral", icon: Icon, children, className }) {
    return (
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset transition-colors", TONES[tone], className)}>
            {Icon && <Icon className="size-3" aria-hidden />}
            {children}
        </span>
    );
}

/** Status dot with an optional "live" pulse. Always pair with a text label. */
export function StatusDot({ tone = "success", pulse = false, className }) {
    const color = { success: "bg-success", warning: "bg-warning", danger: "bg-danger", neutral: "bg-fg-subtle", accent: "bg-accent", info: "bg-info", purple: "bg-special" }[tone];
    return (
        <span className={cn("relative inline-flex size-2 shrink-0", className)} aria-hidden>
            {pulse && <span className={cn("absolute inset-0 rounded-full animate-ping-soft", color)} />}
            <span className={cn("relative size-2 rounded-full", color)} />
        </span>
    );
}

/** Animated unread counter that pops when the number changes. */
export function CountBadge({ count, className, max = 99 }) {
    return (
        <AnimatePresence>
            {count > 0 && (
                <motion.span
                    key="badge"
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    exit={{ scale: 0 }}
                    transition={{ type: "spring", stiffness: 600, damping: 25 }}
                    className={cn(
                        "pointer-events-none absolute -top-1 -right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white ring-2 ring-canvas tabular",
                        className
                    )}
                    aria-hidden
                >
                    <motion.span key={count} initial={{ y: -6, opacity: 0 }} animate={{ y: 0, opacity: 1 }}>
                        {count > max ? `${max}+` : count}
                    </motion.span>
                </motion.span>
            )}
        </AnimatePresence>
    );
}

const AVATAR_SIZES = { xs: "size-6 text-[10px]", sm: "size-8 text-xs", md: "size-10 text-sm", lg: "size-14 text-lg", xl: "size-24 text-3xl", "2xl": "size-28 text-4xl" };

export function Avatar({ src, name = "", size = "md", className, ring }) {
    return (
        <span
            className={cn(
                "relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-accent to-accent-hover font-semibold text-accent-fg select-none",
                ring && "ring-4 ring-surface",
                AVATAR_SIZES[size],
                className
            )}
        >
            {src ? <img src={src} alt="" className="size-full object-cover" loading="lazy" decoding="async" /> : <span aria-hidden>{initials(name)}</span>}
            <span className="sr-only">{name}</span>
        </span>
    );
}

export function Kbd({ children, className }) {
    return (
        <kbd className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-line bg-surface-2 px-1 font-sans text-[11px] font-medium text-fg-muted", className)}>
            {children}
        </kbd>
    );
}
