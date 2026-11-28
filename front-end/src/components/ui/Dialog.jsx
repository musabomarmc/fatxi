import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, X } from "lucide-react";
import { cn } from "../../lib/utils.js";
import { Button } from "./Button.jsx";
import { Field, Input } from "./Field.jsx";
import { tx } from "../../i18n/tx.js";

/**
 * Modal dialog built on the native <dialog> element: the browser provides the focus trap,
 * inert background, top-layer stacking and Escape handling. Focus returns to the trigger on close.
 * On small screens it becomes a bottom sheet.
 */
export function Dialog({ open, onClose, ...rest }) {
    return <AnimatePresence>{open && <DialogInner key="dialog" onClose={onClose} {...rest} />}</AnimatePresence>;
}

function DialogInner({ onClose, title, description, children, footer, size = "md", icon: Icon, tone = "accent", dismissible = true, className }) {
    const ref = useRef(null);
    const titleId = useId();
    const descId = useId();

    useEffect(() => {
        const el = ref.current;
        const previouslyFocused = document.activeElement;
        if (!el.open) el.showModal();
        document.documentElement.style.overflow = "hidden";
        return () => {
            document.documentElement.style.overflow = "";
            if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus({ preventScroll: true });
        };
    }, []);

    const onCancel = (e) => {
        e.preventDefault(); // keep it mounted so the exit animation runs
        if (dismissible) onClose?.();
    };

    const widths = { sm: "sm:max-w-sm", md: "sm:max-w-lg", lg: "sm:max-w-2xl", xl: "sm:max-w-4xl" };
    const toneCls = { accent: "tone-accent tone-tile", danger: "tone-danger tone-tile", warning: "tone-warning tone-tile", success: "tone-success tone-tile", info: "tone-info tone-tile", purple: "tone-purple tone-tile" };

    return (
        <motion.dialog
            ref={ref}
            onCancel={onCancel}
            aria-labelledby={titleId}
            aria-describedby={description ? descId : undefined}
            className="fixed inset-0 m-0 flex h-dvh max-h-none w-full max-w-none items-end overflow-hidden bg-transparent p-0 sm:items-center sm:justify-center sm:p-6"
        >
            <motion.div
                className="absolute inset-0 bg-black/45 backdrop-blur-[3px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                onClick={() => dismissible && onClose?.()}
                aria-hidden
            />
            <motion.div
                initial={{ opacity: 0, y: 32, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 24, scale: 0.98, transition: { duration: 0.16 } }}
                transition={{ type: "spring", stiffness: 380, damping: 32 }}
                className={cn(
                    "relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-line bg-elevated shadow-pop sm:rounded-2xl",
                    widths[size],
                    className
                )}
            >
                <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line-strong sm:hidden" aria-hidden />
                <div className="flex items-start gap-3.5 px-5 pt-4 pb-2 sm:px-6 sm:pt-6">
                    {Icon && (
                        <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", toneCls[tone])}>
                            <Icon className="size-5" aria-hidden />
                        </span>
                    )}
                    <div className="min-w-0 flex-1">
                        <h2 id={titleId} className="text-lg font-semibold tracking-tight text-fg">
                            {title}
                        </h2>
                        {description && (
                            <p id={descId} className="mt-1 text-sm text-fg-muted">
                                {description}
                            </p>
                        )}
                    </div>
                    {dismissible && (
                        <button type="button" onClick={onClose} className="-mt-1 -mr-2 rounded-lg p-2 text-fg-subtle transition hover:bg-surface-2 hover:text-fg" aria-label={tx("Close dialog")}>
                            <X className="size-4" />
                        </button>
                    )}
                </div>
                {children && <div className="scrollbar-thin overflow-y-auto px-5 py-3 sm:px-6">{children}</div>}
                {footer && (
                    <div className="flex flex-col-reverse gap-2 border-t border-line bg-surface-2/40 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end sm:px-6">
                        {footer}
                    </div>
                )}
            </motion.div>
        </motion.dialog>
    );
}

/**
 * Confirmation for destructive / important actions.
 * `confirmText` (e.g. "DELETE") requires the user to type it before confirming.
 */
export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel = "Confirm", tone = "danger", loading, confirmText, irreversible = false, children }) {
    const [typed, setTyped] = useState("");
    const blocked = confirmText && typed.trim() !== confirmText;
    const close = () => {
        setTyped("");
        onClose();
    };
    return (
        <Dialog
            open={open}
            onClose={close}
            title={title}
            description={description}
            icon={AlertTriangle}
            tone={tone}
            size="sm"
            footer={
                <>
                    <Button variant="secondary" onClick={close} disabled={loading}>
                        {tx("Cancel")}
                    </Button>
                    <Button variant={tone === "danger" ? "danger" : "primary"} loading={loading} disabled={blocked} onClick={async () => (await onConfirm()) !== false && setTyped("")}>
                        {confirmLabel}
                    </Button>
                </>
            }
        >
            {irreversible && (
                <div className="mb-3 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm font-medium text-danger">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    {tx("This can't be undone.")}
                </div>
            )}
            {children}
            {confirmText && (
                <Field
                    label={
                        <span>
                            {tx("To confirm, type")} <code className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[13px] font-bold text-danger select-all">{confirmText}</code>
                        </span>
                    }
                    className="mt-1"
                >
                    <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} placeholder={confirmText} className={cn("font-mono", !blocked && "border-success! ring-2 ring-success/20")} aria-invalid={typed.length > 0 && blocked} />
                </Field>
            )}
        </Dialog>
    );
}
