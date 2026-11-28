import { useId, useRef } from "react";
import { motion } from "motion/react";
import { cn } from "../../lib/utils.js";

/**
 * Tabs (WAI-ARIA tabs pattern) with an animated indicator.
 * Controlled: <Tabs value onChange items=[{value,label,icon,count}] />. Render panels with <TabPanel>.
 */
export function Tabs({ items, value, onChange, className, idBase, variant = "underline", label }) {
    const auto = useId();
    const base = idBase || auto;
    const refs = useRef([]);
    const onKey = (e, i) => {
        let next = null;
        if (e.key === "ArrowRight") next = (i + 1) % items.length;
        if (e.key === "ArrowLeft") next = (i - 1 + items.length) % items.length;
        if (e.key === "Home") next = 0;
        if (e.key === "End") next = items.length - 1;
        if (next === null) return;
        e.preventDefault();
        refs.current[next]?.focus();
        onChange(items[next].value);
    };
    const pill = variant === "pill";
    return (
        <div
            role="tablist"
            aria-label={label}
            className={cn(
                "flex flex-wrap", // wraps instead of hiding tabs off-screen (long Somali labels on phones)
                pill ? "gap-1 rounded-xl border border-line bg-surface-2 p-1" : "gap-1 border-b border-line",
                className
            )}
        >
            {items.map((item, i) => {
                const active = item.value === value;
                const Icon = item.icon;
                return (
                    <button
                        key={item.value}
                        ref={(el) => (refs.current[i] = el)}
                        id={`${base}-tab-${item.value}`}
                        role="tab"
                        type="button"
                        aria-selected={active}
                        aria-controls={`${base}-panel-${item.value}`}
                        tabIndex={active ? 0 : -1}
                        onClick={() => onChange(item.value)}
                        onKeyDown={(e) => onKey(e, i)}
                        className={cn(
                            "relative flex shrink-0 items-center gap-2 px-3 text-sm font-medium whitespace-nowrap transition-colors",
                            pill ? "h-8 rounded-lg" : "h-10",
                            active ? "text-fg" : "text-fg-muted hover:text-fg"
                        )}
                    >
                        {active && (
                            <motion.span
                                layoutId={`${base}-indicator`}
                                className={cn("absolute", pill ? "inset-0 rounded-lg bg-surface shadow-xs ring-1 ring-line" : "inset-x-2 -bottom-px h-0.5 rounded-full bg-accent")}
                                transition={{ type: "spring", stiffness: 500, damping: 38 }}
                            />
                        )}
                        <span className="relative flex items-center gap-2">
                            {Icon && <Icon className="size-4" aria-hidden />}
                            {item.label}
                            {item.count > 0 && <span className="rounded-full bg-accent-soft px-1.5 text-[11px] font-semibold text-accent-ink tabular">{item.count}</span>}
                        </span>
                    </button>
                );
            })}
        </div>
    );
}

export function TabPanel({ idBase, value, children, className }) {
    return (
        <motion.div
            key={value}
            role="tabpanel"
            id={`${idBase}-panel-${value}`}
            aria-labelledby={`${idBase}-tab-${value}`}
            tabIndex={0}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className={cn("outline-none", className)}
        >
            {children}
        </motion.div>
    );
}

/** Segmented control for 2–5 mutually exclusive options (radio group semantics). */
export function Segmented({ options, value, onChange, label, className, size = "md" }) {
    const id = useId();
    return (
        <div role="radiogroup" aria-label={label} className={cn("inline-flex max-w-full flex-wrap rounded-xl border border-line bg-surface-2 p-1", className)}>
            {options.map((o) => {
                const active = o.value === value;
                const Icon = o.icon;
                return (
                    <button
                        key={o.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => onChange(o.value)}
                        className={cn(
                            "relative flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 font-medium whitespace-nowrap transition-colors",
                            size === "sm" ? "h-7 text-xs" : "h-8 text-sm",
                            active ? "text-fg" : "text-fg-muted hover:text-fg"
                        )}
                    >
                        {active && <motion.span layoutId={`${id}-seg`} className="absolute inset-0 rounded-lg bg-surface shadow-xs ring-1 ring-line" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                        <span className="relative flex items-center gap-1.5">
                            {Icon && <Icon className="size-3.5" aria-hidden />}
                            {o.label}
                        </span>
                    </button>
                );
            })}
        </div>
    );
}
