import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "../../lib/utils.js";

/** Close on outside pointer-down and Escape; returns focus to the trigger on Escape. */
export function useDismiss(open, setOpen, triggerRef, panelRef) {
    useEffect(() => {
        if (!open) return;
        const onDown = (e) => {
            if (!triggerRef.current?.contains(e.target) && !panelRef.current?.contains(e.target)) setOpen(false);
        };
        const onKey = (e) => {
            if (e.key === "Escape") {
                e.stopPropagation();
                setOpen(false);
                triggerRef.current?.focus();
            }
        };
        document.addEventListener("pointerdown", onDown);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", onDown);
            document.removeEventListener("keydown", onKey);
        };
    }, [open, setOpen, triggerRef, panelRef]);
}

const panelMotion = {
    initial: { opacity: 0, scale: 0.96, y: -6 },
    animate: { opacity: 1, scale: 1, y: 0 },
    exit: { opacity: 0, scale: 0.97, y: -4, transition: { duration: 0.12 } },
    transition: { type: "spring", stiffness: 500, damping: 34 },
};

const MenuContext = createContext(null);

/**
 * Accessible dropdown menu (WAI-ARIA menu button pattern): arrow keys, Home/End,
 * type-ahead, Escape and Tab to close.
 *   <Menu trigger={(props) => <button {...props}>…</button>}> <MenuItem …/> </Menu>
 */
export function Menu({ trigger, children, align = "end", className, width = "w-60" }) {
    const [open, setOpen] = useState(false);
    const triggerRef = useRef(null);
    const menuRef = useRef(null);
    const id = useId();
    useDismiss(open, setOpen, triggerRef, menuRef);

    const items = () => [...(menuRef.current?.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
    const focusAt = (i) => {
        const list = items();
        if (list.length) list[(i + list.length) % list.length].focus();
    };

    useEffect(() => {
        if (!open) return;
        const raf = requestAnimationFrame(() => menuRef.current?.querySelector('[role="menuitem"]:not([aria-disabled="true"])')?.focus());
        return () => cancelAnimationFrame(raf);
    }, [open]);

    const onMenuKey = (e) => {
        const list = items();
        const idx = list.indexOf(document.activeElement);
        if (e.key === "ArrowDown") (e.preventDefault(), focusAt(idx + 1));
        else if (e.key === "ArrowUp") (e.preventDefault(), focusAt(idx - 1));
        else if (e.key === "Home") (e.preventDefault(), focusAt(0));
        else if (e.key === "End") (e.preventDefault(), focusAt(list.length - 1));
        else if (e.key === "Tab") setOpen(false);
        else if (e.key.length === 1 && /\S/.test(e.key)) {
            const next = list.findIndex((el, i) => i > idx && el.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase()));
            const found = next >= 0 ? next : list.findIndex((el) => el.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase()));
            if (found >= 0) focusAt(found);
        }
    };

    const close = useCallback(() => {
        setOpen(false);
        triggerRef.current?.focus();
    }, []);

    return (
        <div className="relative">
            {trigger({
                ref: triggerRef,
                "aria-haspopup": "menu",
                "aria-expanded": open,
                "aria-controls": open ? id : undefined,
                onClick: () => setOpen((o) => !o),
                onKeyDown: (e) => {
                    if (e.key === "ArrowDown" && !open) {
                        e.preventDefault();
                        setOpen(true);
                    }
                },
            })}
            <AnimatePresence>
                {open && (
                    <motion.div
                        ref={menuRef}
                        id={id}
                        role="menu"
                        tabIndex={-1}
                        onKeyDown={onMenuKey}
                        {...panelMotion}
                        style={{ transformOrigin: align === "end" ? "top right" : "top left" }}
                        className={cn(
                            "absolute top-full z-50 mt-2 overflow-hidden rounded-xl border border-line bg-elevated/95 p-1.5 shadow-pop backdrop-blur-xl",
                            align === "end" ? "right-0" : "left-0",
                            width,
                            className
                        )}
                    >
                        <MenuContext.Provider value={{ close }}>{children}</MenuContext.Provider>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

export function MenuItem({ icon: Icon, children, onSelect, to, tone, shortcut, disabled }) {
    const { close } = useContext(MenuContext);
    const cls = cn(
        "group flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm outline-none transition-colors",
        tone === "danger" ? "text-danger focus:bg-danger-soft hover:bg-danger-soft" : "text-fg focus:bg-surface-2 hover:bg-surface-2",
        disabled && "pointer-events-none opacity-50"
    );
    const inner = (
        <>
            {Icon && <Icon className={cn("size-4 shrink-0 transition-transform group-hover:scale-110", tone === "danger" ? "" : "text-fg-muted")} aria-hidden />}
            <span className="flex-1 truncate">{children}</span>
            {shortcut && <span className="text-xs text-fg-subtle">{shortcut}</span>}
        </>
    );
    if (to) {
        return (
            <Link role="menuitem" tabIndex={-1} to={to} className={cls} onClick={() => close()}>
                {inner}
            </Link>
        );
    }
    return (
        <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-disabled={disabled || undefined}
            className={cls}
            onClick={() => {
                close();
                onSelect?.();
            }}
        >
            {inner}
        </button>
    );
}

export const MenuSeparator = () => <div role="separator" className="-mx-1.5 my-1.5 h-px bg-line" />;
export const MenuLabel = ({ children }) => <div className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-fg-subtle">{children}</div>;

/** Non-modal popover panel (e.g. notification center). */
export function Popover({ trigger, children, align = "end", className, label }) {
    const [open, setOpen] = useState(false);
    const triggerRef = useRef(null);
    const panelRef = useRef(null);
    const id = useId();
    useDismiss(open, setOpen, triggerRef, panelRef);
    return (
        <div className="relative">
            {trigger({ ref: triggerRef, "aria-expanded": open, "aria-controls": open ? id : undefined, "aria-haspopup": "dialog", onClick: () => setOpen((o) => !o) })}
            <AnimatePresence>
                {open && (
                    <motion.div
                        ref={panelRef}
                        id={id}
                        role="dialog"
                        aria-label={label}
                        {...panelMotion}
                        style={{ transformOrigin: align === "end" ? "top right" : "top left" }}
                        className={cn(
                            "fixed inset-x-3 top-16 z-50 overflow-hidden rounded-2xl border border-line bg-elevated/95 shadow-pop backdrop-blur-xl sm:absolute sm:inset-x-auto sm:top-full sm:mt-2",
                            align === "end" ? "sm:right-0" : "sm:left-0",
                            className
                        )}
                    >
                        {typeof children === "function" ? children({ close: () => setOpen(false) }) : children}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
