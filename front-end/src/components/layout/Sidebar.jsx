import { useEffect, useRef } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useNavigation } from "../../hooks/useNavigation.js";
import { useNotifications } from "../../providers/NotificationsProvider.jsx";
import { cn } from "../../lib/utils.js";
import { StatusDot, Tooltip } from "../ui/index.js";
import { Logo } from "./Logo.jsx";
import { tx } from "../../i18n/tx.js";

/** Navigation list shared by the desktop sidebar and the mobile drawer. */
export function NavList({ collapsed = false, onNavigate, layoutId = "nav-active" }) {
    const { sections } = useNavigation();
    const { unread } = useNotifications();

    const renderItem = (item) => {
        const label = item.label;
        const count = item.badge === "unread" ? unread : 0;
        const link = (
            <NavLink
                to={item.to}
                end={item.end}
                onClick={onNavigate}
                aria-label={collapsed ? label : undefined}
                data-no-underline
                className={({ isActive }) =>
                    cn(
                        "group relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm font-medium transition-[color,background-color,transform] duration-200",
                        collapsed && "justify-center px-0",
                        isActive ? "font-semibold text-white" : "text-fg-muted hover:translate-x-0.5 hover:bg-white/[0.07] hover:text-fg"
                    )
                }
            >
                {({ isActive }) => (
                    <>
                        {isActive && (
                            <motion.span
                                layoutId={layoutId}
                                className="side-active absolute inset-0 rounded-lg bg-[linear-gradient(100deg,var(--brand-blue),var(--brand-violet)_70%,var(--brand-magenta))] shadow-[0_0_22px_-4px_rgb(47_91_255/0.85),0_8px_20px_-8px_rgb(142_45_245/0.9)] ring-1 ring-white/30 before:absolute before:inset-y-2 before:left-1 before:w-[3px] before:rounded-full before:bg-(--brand-cyan) before:shadow-[0_0_8px_var(--brand-cyan)]"
                                transition={{ type: "spring", stiffness: 500, damping: 40 }}
                            />
                        )}
                        <item.icon className={cn("relative size-[18px] shrink-0 transition-transform duration-200 group-hover:scale-110", isActive ? "text-white drop-shadow-[0_0_6px_rgb(31_200_255/0.8)]" : "group-hover:text-(--brand-cyan)")} aria-hidden />
                        {!collapsed && <span className="relative flex-1 truncate">{label}</span>}
                        {/* "You are here": a small pulsing dot on the selected page */}
                        {isActive && !collapsed && count === 0 && (
                            <span className="relative flex size-2 shrink-0" aria-hidden>
                                <span className="absolute inline-flex size-full animate-ping-soft rounded-full bg-(--brand-cyan)" />
                                <span className="relative inline-flex size-2 rounded-full bg-white shadow-[0_0_6px_var(--brand-cyan)]" />
                            </span>
                        )}
                        {count > 0 &&
                            (collapsed ? (
                                <span className="absolute top-1.5 right-2.5 size-2 rounded-full bg-danger ring-2 ring-canvas" aria-label={tx("{{v0}} unread", { v0: count })} />
                            ) : (
                                <motion.span
                                    key={count}
                                    initial={{ scale: 0.6 }}
                                    animate={{ scale: 1 }}
                                    className="relative rounded-full bg-accent px-1.5 text-[11px] leading-[18px] font-semibold text-accent-fg tabular"
                                >
                                    {count > 99 ? "99+" : count}
                                    <span className="sr-only"> {tx("unread")}</span>
                                </motion.span>
                            ))}
                    </>
                )}
            </NavLink>
        );
        return (
            <li key={item.to}>
                {collapsed ? (
                    <Tooltip content={label} side="right">
                        {link}
                    </Tooltip>
                ) : (
                    link
                )}
            </li>
        );
    };

    return (
        <div className="space-y-6">
            {sections.map((section) => (
                <div key={section.id}>
                    {!collapsed ? (
                        <p className="mb-1.5 flex items-center gap-2 px-2.5 text-[11px] font-semibold tracking-wider text-(--brand-cyan)/80 uppercase">
                            {section.label}
                            <span className="h-px flex-1 bg-[linear-gradient(90deg,oklch(from_var(--brand-cyan)_l_c_h/0.35),transparent)]" aria-hidden />
                        </p>
                    ) : (
                        <div className="mx-auto mb-2 h-px w-6 bg-line" aria-hidden />
                    )}
                    <ul className={cn("space-y-0.5", collapsed && "flex flex-col items-stretch")}>{section.items.map(renderItem)}</ul>
                </div>
            ))}
        </div>
    );
}

/**
 * Motion graphics behind the sidebar, in the logo's colours: drifting cyan / blue / violet glows, a faint
 * moving grid, a slow light beam travelling down, and a few twinkling points. Decorative only.
 */
export function SidebarBackdrop() {
    return (
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
            <div className="side-grid absolute inset-0" />
            <div className="tech-orb absolute -top-24 -left-20 size-64 rounded-full bg-(--brand-blue) opacity-35" />
            <div className="tech-orb-slow absolute top-[45%] -right-28 size-64 rounded-full bg-(--brand-violet) opacity-30" />
            <div className="tech-orb absolute -bottom-24 -left-10 size-56 rounded-full bg-(--brand-cyan) opacity-20" />
            <div className="side-beam absolute inset-x-0 top-0 h-40" />
            {[
                ["18%", "22%", "0s"],
                ["74%", "34%", "1.2s"],
                ["40%", "58%", "2.1s"],
                ["82%", "71%", "0.6s"],
                ["12%", "86%", "1.7s"],
            ].map(([left, top, delay]) => (
                <span key={left + top} className="side-star absolute size-1 rounded-full bg-white" style={{ left, top, animationDelay: delay }} />
            ))}
        </div>
    );
}

export function ConnectionStatus({ collapsed }) {
    const { connection } = useNotifications();
    const map = {
        live: { tone: "success", label: tx("Live updates on"), pulse: true },
        connecting: { tone: "neutral", label: tx("Connecting…") },
        reconnecting: { tone: "warning", label: tx("Reconnecting…") },
        idle: { tone: "neutral", label: tx("Offline") },
    };
    const s = map[connection] ?? map.idle;
    return (
        <div className={cn("flex items-center gap-2 text-xs text-fg-subtle", collapsed && "justify-center")} role="status" title={s.label}>
            <StatusDot tone={s.tone} pulse={s.pulse} />
            {collapsed ? <span className="sr-only">{s.label}</span> : s.label}
        </div>
    );
}

export function Sidebar({ collapsed, onToggle }) {
    const { t } = useTranslation();
    const navRef = useRef(null);
    const { pathname } = useLocation();
    // Keep the selected page visible in a long menu.
    useEffect(() => {
        navRef.current?.querySelector("[aria-current=\"page\"]")?.scrollIntoView({ block: "nearest" });
    }, [pathname, collapsed]);
    return (
        <motion.aside
            initial={false}
            animate={{ width: collapsed ? 76 : 264 }}
            transition={{ type: "spring", stiffness: 400, damping: 40 }}
            className="brand-panel sticky top-0 hidden h-dvh shrink-0 flex-col overflow-hidden bg-[linear-gradient(180deg,var(--brand-deeper),var(--brand-night)_70%)] lg:flex print:hidden"
            aria-label={tx("Sidebar")}
        >
            <SidebarBackdrop />
            <div className={cn("relative flex h-[88px] items-center border-b border-white/10", collapsed ? "justify-center" : "px-5")}>
                <Logo collapsed={collapsed} artwork />
            </div>
            <nav ref={navRef} className={cn("scrollbar-thin relative flex-1 overflow-y-auto py-4", collapsed ? "px-3" : "px-3")} aria-label={tx("Main navigation")}>
                <NavList collapsed={collapsed} />
            </nav>
            <div className={cn("relative flex items-center gap-2 border-t border-white/10 p-3", collapsed ? "flex-col" : "justify-between pl-5")}>
                <ConnectionStatus collapsed={collapsed} />
                <button
                    type="button"
                    onClick={onToggle}
                    className="rounded-lg p-2 text-fg-subtle transition hover:bg-surface-2 hover:text-fg"
                    aria-label={collapsed ? t("nav.expand") : t("nav.collapse")}
                    title={collapsed ? t("nav.expand") : t("nav.collapse")}
                >
                    {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
                </button>
            </div>
        </motion.aside>
    );
}
