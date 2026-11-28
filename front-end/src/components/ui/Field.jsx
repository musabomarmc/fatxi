import { cloneElement, forwardRef, isValidElement, useId, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, Check, ChevronDown, Eye, EyeOff } from "lucide-react";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";

const control =
    "w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-fg placeholder:text-fg-subtle shadow-xs transition-[border-color,box-shadow,background-color] duration-150 outline-none hover:border-line-strong focus:border-accent focus:bg-surface focus:ring-4 focus:ring-ring/30 disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-fg-subtle aria-invalid:border-danger aria-invalid:focus:ring-danger/20";

/**
 * Label + control + hint/error wiring. The child control receives id, aria-invalid and
 * aria-describedby automatically, so every form field is accessible by construction.
 */
export function Field({ label, hint, error, children, className, optional, labelAction, id: idProp }) {
    const autoId = useId();
    const id = idProp || children?.props?.id || autoId;
    const hintId = hint ? `${id}-hint` : undefined;
    const errorId = error ? `${id}-error` : undefined;
    const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
    const child = isValidElement(children)
        ? cloneElement(children, { id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy })
        : children;
    return (
        <div className={cn("space-y-1.5", className)}>
            {label && (
                <div className="flex items-center justify-between gap-2">
                    <label htmlFor={id} className="text-sm font-medium text-fg">
                        {label}
                        {optional && <span className="ml-1 font-normal text-fg-subtle">{tx("(optional)")}</span>}
                    </label>
                    {labelAction}
                </div>
            )}
            {child}
            {hint && !error && (
                <p id={hintId} className="text-xs text-fg-subtle">
                    {hint}
                </p>
            )}
            <AnimatePresence initial={false}>
                {error && (
                    <motion.p
                        id={errorId}
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        className="flex items-center gap-1.5 text-xs font-medium text-danger"
                    >
                        <AlertCircle className="size-3.5 shrink-0" aria-hidden />
                        {error}
                    </motion.p>
                )}
            </AnimatePresence>
        </div>
    );
}

export const Input = forwardRef(function Input({ className, leftIcon: Left, right, ...props }, ref) {
    if (!Left && !right) return <input ref={ref} className={cn(control, "h-10", className)} {...props} />;
    return (
        <div className="relative">
            {Left && <Left className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden />}
            <input ref={ref} className={cn(control, "h-10", Left && "pl-9", right && "pr-10", className)} {...props} />
            {right && <div className="absolute inset-y-0 right-1 flex items-center">{right}</div>}
        </div>
    );
});

export const Textarea = forwardRef(function Textarea({ className, maxLength, value, ...props }, ref) {
    return (
        <div className="relative">
            <textarea ref={ref} value={value} maxLength={maxLength} className={cn(control, "min-h-24 resize-y py-2.5 leading-relaxed", className)} {...props} />
            {maxLength && typeof value === "string" && (
                <span className="pointer-events-none absolute right-3 bottom-2 text-[11px] text-fg-subtle tabular" aria-hidden>
                    {value.length}/{maxLength}
                </span>
            )}
        </div>
    );
});

/** Native select (best mobile + screen-reader support), styled to match. */
export const Select = forwardRef(function Select({ className, children, options, ...props }, ref) {
    return (
        <div className="relative">
            <select ref={ref} className={cn(control, "h-10 appearance-none pr-9", className)} {...props}>
                {options ? options.map((o) => (
                    <option key={o.value} value={o.value}>
                        {o.label}
                    </option>
                )) : children}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
        </div>
    );
});

export const PasswordInput = forwardRef(function PasswordInput(props, ref) {
    const [show, setShow] = useState(false);
    return (
        <Input
            ref={ref}
            type={show ? "text" : "password"}
            autoCapitalize="none"
            spellCheck={false}
            {...props}
            right={
                <button
                    type="button"
                    onClick={() => setShow((s) => !s)}
                    className="rounded-lg p-2 text-fg-subtle transition hover:bg-surface-2 hover:text-fg"
                    aria-label={show ? tx("Hide password") : tx("Show password")}
                    aria-pressed={show}
                >
                    {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
            }
        />
    );
});

export function Checkbox({ checked, onChange, label, description, id: idProp, className, ...props }) {
    const autoId = useId();
    const id = idProp || autoId;
    return (
        <div className={cn("flex items-start gap-3", className)}>
            <span className="relative mt-0.5 inline-flex">
                <input
                    id={id}
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => onChange?.(e.target.checked)}
                    className="peer size-[18px] cursor-pointer appearance-none rounded-[5px] border border-line-strong bg-surface transition checked:border-accent checked:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-invalid:border-danger"
                    {...props}
                />
                <Check className="pointer-events-none absolute inset-0 m-auto size-3.5 scale-50 text-accent-fg opacity-0 transition peer-checked:scale-100 peer-checked:opacity-100" strokeWidth={3} aria-hidden />
            </span>
            {(label || description) && (
                <label htmlFor={id} className="cursor-pointer text-sm">
                    <span className="text-fg">{label}</span>
                    {description && <span className="block text-fg-muted">{description}</span>}
                </label>
            )}
        </div>
    );
}
