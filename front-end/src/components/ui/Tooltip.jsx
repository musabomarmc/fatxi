import { cloneElement, useId, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "../../lib/utils.js";

/**
 * Hover/focus tooltip for supplementary text. Never put essential information only in a tooltip.
 * The child must be focusable; it receives aria-describedby while the tooltip is visible.
 */
export function Tooltip({ content, children, side = "top", disabled }) {
    const [open, setOpen] = useState(false);
    const id = useId();
    const timer = useRef(null);
    if (disabled || !content) return children;
    const show = () => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setOpen(true), 350);
    };
    const hide = () => {
        clearTimeout(timer.current);
        setOpen(false);
    };
    const pos = {
        top: "bottom-full left-1/2 -translate-x-1/2 mb-2",
        bottom: "top-full left-1/2 -translate-x-1/2 mt-2",
        right: "left-full top-1/2 -translate-y-1/2 ml-2",
    }[side];
    return (
        <span className="relative inline-flex" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} onKeyDown={(e) => e.key === "Escape" && hide()}>
            {cloneElement(children, { "aria-describedby": open ? id : undefined })}
            <AnimatePresence>
                {open && (
                    <motion.span
                        id={id}
                        role="tooltip"
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.08 } }}
                        transition={{ duration: 0.12 }}
                        className={cn("pointer-events-none absolute z-[60] w-max max-w-56 rounded-lg bg-fg px-2.5 py-1.5 text-xs font-medium text-canvas shadow-pop", pos)}
                    >
                        {content}
                    </motion.span>
                )}
            </AnimatePresence>
        </span>
    );
}
