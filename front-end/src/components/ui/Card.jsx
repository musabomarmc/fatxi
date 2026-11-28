import { motion } from "motion/react";
import { cn } from "../../lib/utils.js";

export function Card({ className, children, as: Tag = "div", interactive, ...props }) {
    return (
        <Tag
            className={cn("card", interactive && "transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-1 hover:border-accent/35 hover:shadow-pop", className)}
            {...props}
        >
            {children}
        </Tag>
    );
}

export function CardHeader({ title, description, action, icon: Icon, className, titleAs: H = "h2" }) {
    return (
        <div className={cn("flex items-start justify-between gap-4 border-b border-line px-5 py-4", className)}>
            <div className="flex min-w-0 items-start gap-3">
                {Icon && (
                    <span className="tone-accent tone-tile mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg">
                        <Icon className="size-4" aria-hidden />
                    </span>
                )}
                <div className="min-w-0">
                    <H className="text-[15px] font-semibold text-fg">{title}</H>
                    {description && <p className="mt-0.5 text-sm text-fg-muted">{description}</p>}
                </div>
            </div>
            {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </div>
    );
}

export const CardBody = ({ className, children }) => <div className={cn("p-5", className)}>{children}</div>;

export const CardFooter = ({ className, children }) => (
    <div className={cn("flex flex-wrap items-center justify-end gap-2 rounded-b-[inherit] border-t border-line bg-surface-2/50 px-5 py-3", className)}>{children}</div>
);

/** Stagger container: children using <Reveal> animate in sequence on mount. */
export const Stagger = ({ children, className, as = "div", delay = 0 }) => {
    const Comp = motion[as] ?? motion.div;
    return (
        <Comp className={className} initial="hidden" animate="show" variants={{ hidden: {}, show: { transition: { staggerChildren: 0.05, delayChildren: delay } } }}>
            {children}
        </Comp>
    );
};

export const Reveal = ({ children, className, as = "div", ...props }) => {
    const Comp = motion[as] ?? motion.div;
    return (
        <Comp
            className={className}
            variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.16, 1, 0.3, 1] } } }}
            {...props}
        >
            {children}
        </Comp>
    );
};
