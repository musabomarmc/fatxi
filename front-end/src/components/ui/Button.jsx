import { forwardRef } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { cn } from "../../lib/utils.js";

const VARIANTS = {
    primary:
        "sheen bg-accent bg-[linear-gradient(135deg,oklch(from_var(--accent)_calc(l+0.06)_c_calc(h-12)),var(--accent)_55%,var(--accent-hover))] text-accent-fg shadow-[inset_0_1px_0_rgb(255_255_255/0.22),0_2px_6px_-2px_oklch(from_var(--accent)_l_c_h/0.5)] hover:-translate-y-px hover:shadow-glow",
    secondary: "bg-surface text-fg border border-line shadow-xs hover:-translate-y-px hover:border-accent/40 hover:bg-accent-soft/40 hover:text-accent-ink hover:shadow-card",
    ghost: "text-fg-muted hover:text-fg hover:bg-surface-2",
    soft: "bg-accent-soft text-accent-ink hover:brightness-[0.97] dark:hover:brightness-110",
    danger: "sheen bg-danger bg-[linear-gradient(135deg,oklch(from_var(--danger)_calc(l+0.06)_c_h),var(--danger))] text-white shadow-xs hover:-translate-y-px hover:brightness-110 hover:shadow-[0_8px_20px_-8px_var(--danger)]",
    "danger-soft": "bg-danger-soft text-danger hover:brightness-[0.97] dark:hover:brightness-110",
    link: "text-accent-ink hover:underline underline-offset-4 px-0! h-auto!",
};

const SIZES = {
    xs: "h-7 px-2.5 text-xs gap-1.5 rounded-lg",
    sm: "h-8 px-3 text-sm gap-1.5 rounded-lg",
    md: "h-10 px-4 text-sm gap-2 rounded-xl",
    lg: "h-12 px-5 text-base gap-2 rounded-xl",
};

const base =
    "relative inline-flex items-center justify-center font-medium whitespace-nowrap select-none transition-[background-color,border-color,color,box-shadow,transform,filter] duration-200 ease-out active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Button. Pass `to` for an in-app link, `href` for an external link.
 * `loading` keeps the width stable and disables the button.
 */
export const Button = forwardRef(function Button(
    { variant = "primary", size = "md", loading = false, leftIcon: Left, rightIcon: Right, className, children, to, href, disabled, type = "button", fullWidth, ...props },
    ref
) {
    const classes = cn(base, VARIANTS[variant], SIZES[size], fullWidth && "w-full", className);
    const content = (
        <>
            {loading && <Loader2 className="absolute size-4 animate-spin" aria-hidden />}
            <span className={cn("inline-flex items-center gap-[inherit]", loading && "invisible")}>
                {Left && <Left className="size-4 shrink-0" aria-hidden />}
                {children}
                {Right && <Right className="size-4 shrink-0" aria-hidden />}
            </span>
        </>
    );
    if (to) {
        return (
            <Link ref={ref} to={to} className={classes} {...props}>
                {content}
            </Link>
        );
    }
    if (href) {
        return (
            <a ref={ref} href={href} className={classes} target="_blank" rel="noopener noreferrer" {...props}>
                {content}
            </a>
        );
    }
    return (
        <button ref={ref} type={type} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
            {content}
        </button>
    );
});

/** Square icon-only button. `label` is required: it becomes the accessible name. */
export const IconButton = forwardRef(function IconButton({ icon: Icon, label, size = "md", variant = "ghost", className, badge, ...props }, ref) {
    const dims = { sm: "size-8 rounded-lg", md: "size-9 rounded-xl", lg: "size-10 rounded-xl" }[size];
    return (
        <button
            ref={ref}
            type="button"
            aria-label={label}
            title={label}
            className={cn(
                "relative inline-flex shrink-0 items-center justify-center transition-[background-color,color,transform] duration-200 active:scale-90 disabled:opacity-50",
                variant === "ghost" && "text-fg-muted hover:bg-surface-2 hover:text-fg",
                variant === "secondary" && "border border-line bg-surface text-fg-muted shadow-xs hover:text-fg hover:bg-surface-2",
                variant === "danger" && "text-fg-muted hover:bg-danger-soft hover:text-danger",
                dims,
                className
            )}
            {...props}
        >
            <Icon className={size === "sm" ? "size-4" : "size-[18px]"} aria-hidden />
            {badge}
        </button>
    );
});
