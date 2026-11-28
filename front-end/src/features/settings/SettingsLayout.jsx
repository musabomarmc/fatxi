import { Suspense } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { motion } from "motion/react";
import { useNavigation } from "../../hooks/useNavigation.js";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Card, CardHeader } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";

export default function SettingsLayout() {
    const { pathname } = useLocation();
    const { settings } = useNavigation();
    return (
        <div>
            <PageHeader title={tx("Settings")} description={tx("Manage your preferences, account and security. Changes save automatically unless a form says otherwise.")} />
            <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-8">
                <nav aria-label={tx("Settings sections")} className="-mx-4 lg:mx-0">
                    <ul className="no-scrollbar flex gap-1 overflow-x-auto px-4 pb-1 lg:sticky lg:top-24 lg:flex-col lg:overflow-visible lg:px-0">
                        {settings.map((s) => (
                            <li key={s.to} className="shrink-0">
                                <NavLink
                                    to={s.to}
                                    data-no-underline
                                    className={({ isActive }) =>
                                        cn(
                                            "relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors",
                                            isActive ? "text-fg" : "text-fg-muted hover:bg-surface-2/70 hover:text-fg"
                                        )
                                    }
                                >
                                    {({ isActive }) => (
                                        <>
                                            {isActive && <motion.span layoutId="settings-active" className="absolute inset-0 rounded-lg bg-surface shadow-xs ring-1 ring-line" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                                            <s.icon className={cn("relative size-4", isActive && "text-accent-ink")} aria-hidden />
                                            <span className="relative">{s.label}</span>
                                        </>
                                    )}
                                </NavLink>
                            </li>
                        ))}
                    </ul>
                </nav>
                <motion.div key={pathname} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }} className="min-w-0 space-y-6">
                    <Suspense fallback={<div className="skeleton h-64 rounded-2xl" />}>
                        <Outlet />
                    </Suspense>
                </motion.div>
            </div>
        </div>
    );
}

/** A titled settings card whose children are separated rows. */
export function SettingsCard({ title, description, icon, action, children, footer, className }) {
    return (
        <Card className={className}>
            <CardHeader title={title} description={description} icon={icon} action={action} />
            <div className="divide-y divide-line px-5 py-4">{children}</div>
            {footer}
        </Card>
    );
}
