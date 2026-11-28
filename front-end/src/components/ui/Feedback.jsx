import { useId, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, CheckCircle2, ChevronDown, Info, Loader2, RefreshCw, XCircle } from "lucide-react";
import { cn } from "../../lib/utils.js";
import { Button } from "./Button.jsx";
import { tx } from "../../i18n/tx.js";

export const Spinner = ({ className, label = "Loading" }) => (
    <span role="status" className="inline-flex">
        <Loader2 className={cn("size-5 animate-spin text-fg-subtle", className)} aria-hidden />
        <span className="sr-only">{label}</span>
    </span>
);

export const Skeleton = ({ className, ...props }) => <div className={cn("skeleton", className)} aria-hidden {...props} />;

/** Skeleton block for a list of rows; announces loading to screen readers once. */
export function SkeletonList({ rows = 4, className }) {
    return (
        <div className={cn("space-y-3", className)} role="status" aria-label={tx("Loading")}>
            {Array.from({ length: rows }, (_, i) => (
                <div key={i} className="flex items-center gap-3">
                    <Skeleton className="size-9 shrink-0 rounded-full" />
                    <div className="flex-1 space-y-2">
                        <Skeleton className="h-3.5" style={{ width: `${70 - i * 8}%` }} />
                        <Skeleton className="h-3 w-1/3" />
                    </div>
                </div>
            ))}
        </div>
    );
}

/** Empty state with a gently floating illustration. */
export function EmptyState({ icon: Icon, title, description, action, className, compact }) {
    return (
        <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className={cn("flex flex-col items-center justify-center text-center", compact ? "px-4 py-8" : "px-6 py-14", className)}
        >
            {Icon && (
                <div className="relative mb-4 animate-float">
                    <div className="absolute inset-0 -m-2 rounded-3xl bg-[radial-gradient(closest-side,oklch(from_var(--accent)_l_c_h/0.18),transparent)]" aria-hidden />
                    <div className="relative grid size-12 place-items-center rounded-2xl border border-accent/20 bg-gradient-to-br from-accent-soft to-surface-2 shadow-card">
                        <Icon className="size-5 text-accent-ink" aria-hidden />
                    </div>
                </div>
            )}
            <p className="text-[15px] font-semibold text-fg">{title}</p>
            {description && <p className="mt-1 max-w-sm text-sm text-fg-muted">{description}</p>}
            {action && <div className="mt-5">{action}</div>}
        </motion.div>
    );
}

export function ErrorState({ error, onRetry, title = "Couldn't load this", compact }) {
    return (
        <div role="alert" className={cn("flex flex-col items-center text-center", compact ? "py-6" : "py-12")}>
            <span className="mb-3 grid size-11 place-items-center rounded-xl bg-danger-soft text-danger">
                <AlertTriangle className="size-5" aria-hidden />
            </span>
            <p className="text-sm font-semibold text-fg">{title}</p>
            <p className="mt-1 max-w-sm text-sm text-fg-muted">{error?.message || tx("Please try again.")}</p>
            {onRetry && (
                <Button variant="secondary" size="sm" className="mt-4" leftIcon={RefreshCw} onClick={onRetry}>
                    {tx("Try again")}
                </Button>
            )}
        </div>
    );
}

const ALERT = {
    info: { icon: Info, cls: "border-accent/25 bg-accent-soft/60 text-fg", iconCls: "text-accent-ink" },
    success: { icon: CheckCircle2, cls: "border-success/25 bg-success-soft/70 text-fg", iconCls: "text-success" },
    warning: { icon: AlertTriangle, cls: "border-warning/30 bg-warning-soft/70 text-fg", iconCls: "text-warning" },
    danger: { icon: XCircle, cls: "border-danger/25 bg-danger-soft/70 text-fg", iconCls: "text-danger" },
};

export function Alert({ tone = "info", title, children, action, className }) {
    const { icon: Icon, cls, iconCls } = ALERT[tone];
    return (
        <div role={tone === "danger" ? "alert" : "status"} className={cn("flex gap-3 rounded-xl border p-3.5 text-sm", cls, className)}>
            <Icon className={cn("mt-0.5 size-4 shrink-0", iconCls)} aria-hidden />
            <div className="min-w-0 flex-1">
                {title && <p className="font-semibold">{title}</p>}
                {children && <div className={cn("text-fg-muted", title && "mt-0.5")}>{children}</div>}
            </div>
            {action && <div className="shrink-0 self-center">{action}</div>}
        </div>
    );
}

/** Animated expand/collapse section (accordion item). */
export function Collapsible({ title, children, defaultOpen = false, className }) {
    const [open, setOpen] = useState(defaultOpen);
    const id = useId();
    return (
        <div className={cn("border-b border-line last:border-0", className)}>
            <h3>
                <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={id}
                    onClick={() => setOpen((o) => !o)}
                    className="flex w-full items-center justify-between gap-4 py-4 text-left text-sm font-medium text-fg transition-colors hover:text-accent-ink"
                >
                    {title}
                    <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ duration: 0.25 }}>
                        <ChevronDown className="size-4 text-fg-subtle" aria-hidden />
                    </motion.span>
                </button>
            </h3>
            <AnimatePresence initial={false}>
                {open && (
                    <motion.div
                        id={id}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                        className="overflow-hidden"
                    >
                        <div className="pb-4 text-sm leading-relaxed text-fg-muted">{children}</div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

/** Top-of-page loading bar for in-flight background work. */
export function ProgressBar({ active }) {
    return (
        <AnimatePresence>
            {active && (
                <motion.div className="fixed inset-x-0 top-0 z-[90] h-0.5 overflow-hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { delay: 0.15 } }}>
                    <motion.div
                        className="h-full w-1/3 bg-gradient-to-r from-transparent via-accent to-transparent"
                        animate={{ x: ["-100%", "300%"] }}
                        transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
                    />
                </motion.div>
            )}
        </AnimatePresence>
    );
}
