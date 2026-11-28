import { forwardRef, useState } from "react";
import { motion } from "motion/react";
import { cn } from "../../lib/utils.js";

/**
 * One-time-code input rendered as boxes. It is a single real <input> underneath, so paste,
 * SMS/email autofill (autocomplete="one-time-code"), screen readers and mobile keypads all work.
 */
export const CodeInput = forwardRef(function CodeInput({ value, onChange, length = 6, onComplete, autoFocus, disabled, invalid, id, ...props }, ref) {
    const [focused, setFocused] = useState(false);
    const chars = value.split("");
    return (
        <div className="relative w-full max-w-xs">
            <input
                ref={ref}
                id={id}
                value={value}
                onChange={(e) => {
                    const next = e.target.value.replace(/\D/g, "").slice(0, length);
                    onChange(next);
                    if (next.length === length) onComplete?.(next);
                }}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d*"
                maxLength={length}
                autoFocus={autoFocus}
                disabled={disabled}
                aria-invalid={invalid || undefined}
                className="absolute inset-0 z-10 h-full w-full cursor-text opacity-0"
                {...props}
            />
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }} aria-hidden>
                {Array.from({ length }, (_, i) => {
                    const active = focused && (i === chars.length || (i === length - 1 && chars.length === length));
                    return (
                        <div
                            key={i}
                            className={cn(
                                "relative grid aspect-[4/5] place-items-center rounded-xl border bg-surface text-xl font-semibold text-fg shadow-xs transition-all duration-150 tabular",
                                active ? "border-accent ring-4 ring-ring/30" : invalid ? "border-danger" : "border-line"
                            )}
                        >
                            {chars[i] ? (
                                <motion.span initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
                                    {chars[i]}
                                </motion.span>
                            ) : (
                                active && <span className="h-6 w-0.5 animate-pulse rounded bg-accent" />
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
});
