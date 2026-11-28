import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { cn } from "../lib/utils.js";
import { tx } from "../i18n/tx.js";

/**
 * In-app toasts (transient feedback inside the page). These are NOT operating-system
 * notifications — device notifications go through Web Push (lib/push.js + public/sw.js).
 */
const ToastContext = createContext(null);

const ICONS = { success: CheckCircle2, error: XCircle, warning: AlertTriangle, info: Info };
const TONES = {
    success: "text-success",
    error: "text-danger",
    warning: "text-warning",
    info: "text-accent-ink",
};

let counter = 0;

export function ToastProvider({ children }) {
    const [toasts, setToasts] = useState([]);
    const timers = useRef(new Map());

    const dismiss = useCallback((id) => {
        clearTimeout(timers.current.get(id));
        timers.current.delete(id);
        setToasts((list) => list.filter((t) => t.id !== id));
    }, []);

    const schedule = useCallback(
        (id, ms) => {
            clearTimeout(timers.current.get(id));
            if (ms > 0) timers.current.set(id, setTimeout(() => dismiss(id), ms));
        },
        [dismiss]
    );

    const show = useCallback(
        ({ title, description, variant = "info", action, duration, dedupeKey }) => {
            const id = dedupeKey || `t${++counter}`;
            const ms = duration ?? (variant === "error" ? 7000 : 4500);
            setToasts((list) => [{ id, title, description, variant, action, ms }, ...list.filter((t) => t.id !== id)].slice(0, 4));
            schedule(id, ms);
            return id;
        },
        [schedule]
    );

    const toast = useMemo(
        () =>
            ({
                show,
                success: (title, description, opts) => show({ title, description, variant: "success", ...opts }),
                error: (title, description, opts) => show({ title, description, variant: "error", ...opts }),
                warning: (title, description, opts) => show({ title, description, variant: "warning", ...opts }),
                info: (title, description, opts) => show({ title, description, variant: "info", ...opts }),
                /** Show an ApiError (or any Error) safely — its message is already user-facing. */
                fromError: (err, title = "Something went wrong") => show({ title, description: err?.message, variant: "error" }),
                dismiss,
            }),
        [show, dismiss]
    );

    return (
        <ToastContext.Provider value={toast}>
            {children}
            <div
                aria-live="polite"
                aria-relevant="additions"
                className="pointer-events-none fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[100] flex flex-col-reverse items-center gap-2 px-4 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:flex-col sm:items-end"
            >
                <AnimatePresence initial={false}>
                    {toasts.map((t) => {
                        const Icon = ICONS[t.variant] ?? Info;
                        return (
                            <motion.div
                                layout
                                key={t.id}
                                role={t.variant === "error" ? "alert" : "status"}
                                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, x: 40, scale: 0.96, transition: { duration: 0.18 } }}
                                transition={{ type: "spring", stiffness: 420, damping: 32 }}
                                onMouseEnter={() => schedule(t.id, 0)}
                                onMouseLeave={() => schedule(t.id, 2500)}
                                onFocus={() => schedule(t.id, 0)}
                                onBlur={() => schedule(t.id, 2500)}
                                className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border border-line bg-elevated/95 p-3.5 pr-2 shadow-pop backdrop-blur-xl"
                            >
                                <Icon className={cn("mt-0.5 size-5 shrink-0", TONES[t.variant])} aria-hidden />
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm font-semibold text-fg">{t.title}</p>
                                    {t.description && <p className="mt-0.5 text-sm text-fg-muted break-words">{t.description}</p>}
                                    {t.action && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                t.action.onClick();
                                                dismiss(t.id);
                                            }}
                                            className="mt-2 text-sm font-semibold text-accent-ink hover:underline"
                                        >
                                            {t.action.label}
                                        </button>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => dismiss(t.id)}
                                    className="rounded-md p-1 text-fg-subtle transition hover:bg-surface-2 hover:text-fg"
                                    aria-label={tx("Dismiss notification")}
                                >
                                    <X className="size-4" />
                                </button>
                            </motion.div>
                        );
                    })}
                </AnimatePresence>
            </div>
        </ToastContext.Provider>
    );
}

export function useToast() {
    const ctx = useContext(ToastContext);
    if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
    return ctx;
}
