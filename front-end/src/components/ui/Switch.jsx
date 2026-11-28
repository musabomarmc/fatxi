import { useId } from "react";
import { motion } from "motion/react";
import { cn } from "../../lib/utils.js";

/** Accessible toggle (role="switch"). */
export function Switch({ checked, onChange, disabled, label, size = "md", id: idProp, ...props }) {
    const autoId = useId();
    const id = idProp || autoId;
    const dims = size === "sm" ? { track: "h-5 w-9", thumb: "size-4", x: 16 } : { track: "h-6 w-11", thumb: "size-5", x: 20 };
    return (
        <button
            id={id}
            type="button"
            role="switch"
            aria-checked={Boolean(checked)}
            aria-label={label}
            disabled={disabled}
            onClick={() => onChange?.(!checked)}
            className={cn(
                "relative inline-flex shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50",
                dims.track,
                checked ? "bg-accent" : "bg-surface-3 ring-1 ring-line-strong ring-inset"
            )}
            {...props}
        >
            <motion.span
                className={cn("block rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.25)]", dims.thumb)}
                animate={{ x: checked ? dims.x : 0 }}
                transition={{ type: "spring", stiffness: 600, damping: 34 }}
            />
        </button>
    );
}

/** A settings row: title + description on the left, a control on the right. */
export function SettingRow({ title, description, children, htmlFor, className, stacked }) {
    return (
        <div className={cn("flex gap-4 py-4 first:pt-0 last:pb-0", stacked ? "flex-col" : "flex-col sm:flex-row sm:items-center sm:justify-between", className)}>
            <div className="min-w-0 flex-1">
                {htmlFor ? (
                    <label htmlFor={htmlFor} className="text-sm font-medium text-fg">
                        {title}
                    </label>
                ) : (
                    <p className="text-sm font-medium text-fg">{title}</p>
                )}
                {description && <p className="mt-0.5 text-sm text-fg-muted">{description}</p>}
            </div>
            <div className={cn("shrink-0", stacked && "w-full")}>{children}</div>
        </div>
    );
}
