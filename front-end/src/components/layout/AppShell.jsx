import { Suspense, useEffect, useRef, useState } from "react";
import { ReauthGate } from "../security/ReauthGate.jsx";
import { Link, useLocation, useOutlet } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { Menu as MenuIcon, Moon, Sun, X } from "lucide-react";
import { usePreferences } from "../../providers/PreferencesProvider.jsx";
import { useHotkey } from "../../hooks/index.js";
import { Breadcrumbs, ErrorBoundary, IconButton, Spinner } from "../ui/index.js";
import { useConfig } from "../../providers/ConfigProvider.jsx";
import { APP } from "../../config/app.js";
import { CommandPalette } from "./CommandPalette.jsx";
import { Logo } from "./Logo.jsx";
import { NotificationBell } from "./NotificationBell.jsx";
import { ConnectionStatus, NavList, Sidebar, SidebarBackdrop } from "./Sidebar.jsx";
import { UserMenu } from "./UserMenu.jsx";
import { tx } from "../../i18n/tx.js";

export function PageFallback() {
    return (
        <div className="grid min-h-[50vh] place-items-center">
            <Spinner className="size-6" />
        </div>
    );
}

/** Mobile navigation drawer (native <dialog> for focus trapping). */
function MobileDrawer({ open, onClose }) {
    const { t } = useTranslation();
    const ref = useRef(null);
    useEffect(() => {
        if (open) ref.current?.showModal();
    }, [open]);
    return (
        <AnimatePresence onExitComplete={() => ref.current?.open && ref.current.close()}>
            {open && (
                <motion.dialog
                    ref={ref}
                    onCancel={(e) => {
                        e.preventDefault();
                        onClose();
                    }}
                    aria-label={tx("Navigation")}
                    className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none bg-transparent p-0 lg:hidden"
                >
                    <motion.div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} aria-hidden />
                    <motion.div
                        className="brand-panel relative flex h-full w-[min(300px,85vw)] flex-col overflow-hidden bg-[linear-gradient(180deg,var(--brand-deeper),var(--brand-night)_70%)] shadow-pop"
                        initial={{ x: "-100%" }}
                        animate={{ x: 0 }}
                        exit={{ x: "-100%" }}
                        transition={{ type: "spring", stiffness: 420, damping: 40 }}
                    >
                        <SidebarBackdrop />
                        <div className="relative flex h-[88px] items-center justify-between border-b border-white/10 px-5">
                            <Logo artwork />
                            <IconButton icon={X} label={t("nav.closeMenu")} onClick={onClose} />
                        </div>
                        <nav className="scrollbar-thin relative flex-1 overflow-y-auto px-3 py-4" aria-label={tx("Main navigation")}>
                            <NavList onNavigate={onClose} layoutId="drawer-active" />
                        </nav>
                        <div className="relative border-t border-white/10 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                            <ConnectionStatus />
                        </div>
                    </motion.div>
                </motion.dialog>
            )}
        </AnimatePresence>
    );
}

/** Authenticated application layout: sidebar, top bar, page transitions. */
export function AppShell() {
    return (
        <>
            <AppShellInner />
            <ReauthGate />
        </>
    );
}

function AppShellInner() {
    const { t } = useTranslation();
    const { prefs, update, resolvedTheme } = usePreferences();
    const { feature } = useConfig();
    const [drawer, setDrawer] = useState(false);
    const [palette, setPalette] = useState(false);
    const location = useLocation();
    const outlet = useOutlet();

    useHotkey("mod+k", () => setPalette((o) => !o));
    useHotkey("/", () => setPalette(true));

    // Scroll to top on navigation.
    useEffect(() => {
        window.scrollTo({ top: 0 });
    }, [location.pathname]);



    return (
        <div className="flex min-h-dvh">
            <a href="#main" className="fixed top-2 left-2 z-[200] -translate-y-20 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-accent-fg transition focus:translate-y-0">
                {t("nav.skip")}
            </a>
            <Sidebar collapsed={prefs.sidebarCollapsed} onToggle={() => update({ sidebarCollapsed: !prefs.sidebarCollapsed }, { silent: true })} />
            <MobileDrawer open={drawer} onClose={() => setDrawer(false)} />
            <CommandPalette open={palette} onClose={() => setPalette(false)} />

            <div className="relative flex min-w-0 flex-1 flex-col">
                {/* A very faint aurora in the logo colours drifting behind every page. */}
                <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden print:hidden" aria-hidden>
                    <div className="tech-orb absolute top-[8%] right-[6%] size-[420px] rounded-full bg-(--brand-blue) opacity-[0.07]" />
                    <div className="tech-orb-slow absolute top-[45%] left-[22%] size-[460px] rounded-full bg-(--brand-violet) opacity-[0.06]" />
                    <div className="tech-orb absolute -bottom-24 right-[30%] size-[380px] rounded-full bg-(--brand-cyan) opacity-[0.07]" />
                </div>
                <header className="sticky top-0 z-40 flex h-16 print:hidden items-center gap-2 border-b border-line bg-canvas/80 px-4 backdrop-blur-xl supports-[backdrop-filter]:bg-canvas/70 sm:px-6">
                    <span className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue),var(--brand-violet),var(--brand-magenta))] bg-[length:200%_100%] animate-[brand-flow_8s_linear_infinite]" aria-hidden />
                    <IconButton icon={MenuIcon} label={t("nav.openMenu")} className="lg:hidden" onClick={() => setDrawer(true)} />
                    <Logo collapsed className="sm:hidden" />
                    <Logo className="hidden sm:flex lg:hidden" />
                    {/* Navigation lives in the sidebar; Ctrl/⌘+K still opens quick search for power users. */}
                    <div className="ml-auto flex items-center gap-1">
                        <IconButton
                            icon={resolvedTheme === "dark" ? Sun : Moon}
                            label={resolvedTheme === "dark" ? tx("Switch to light theme") : tx("Switch to dark theme")}
                            onClick={() => update({ theme: resolvedTheme === "dark" ? "light" : "dark" }, { silent: true })}
                        />
                        {feature("notifications") && <NotificationBell />}
                        <div className="mx-1 h-6 w-px bg-line" aria-hidden />
                        <UserMenu />
                    </div>
                </header>

                <main id="main" tabIndex={-1} className="flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8 lg:py-8 print:p-0">
                    <div className="mx-auto w-full max-w-7xl">
                        <motion.div key={location.pathname} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}>
                            <ErrorBoundary key={location.pathname}>
                                <Suspense fallback={<PageFallback />}>{outlet}</Suspense>
                            </ErrorBoundary>
                        </motion.div>
                    </div>
                </main>
                <footer className="border-t border-line px-4 py-4 text-xs text-fg-subtle sm:px-6 lg:px-8 print:hidden">
                    <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
                        <span>
                            © {new Date().getFullYear()} {APP.legal.company}
                        </span>
                        <nav aria-label={tx("Legal")} className="flex gap-4">
                            <Link to="/privacy-policy" className="hover:text-fg">
                                {tx("Privacy")}
                            </Link>
                            <Link to="/terms-of-use" className="hover:text-fg">
                                {tx("Terms")}
                            </Link>
                        </nav>
                    </div>
                </footer>
            </div>
        </div>
    );
}

/** Standard page heading with optional actions. */
export function PageHeader({ title, description, actions, eyebrow }) {
    return (
        <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0">
                <Breadcrumbs className="mb-2" />
                {eyebrow && (
                    <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-accent-ink uppercase ring-1 ring-accent/15">
                        <span className="relative flex size-1.5" aria-hidden>
                            <span className="absolute inline-flex size-full animate-ping-soft rounded-full bg-(--brand-cyan)" />
                            <span className="relative size-1.5 rounded-full bg-gradient-to-br from-(--brand-cyan) to-(--brand-violet)" />
                        </span>
                        {eyebrow}
                    </p>
                )}
                <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-[30px]">{title}</h1>
                <span className="mt-2 block h-1 w-16 rounded-full bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue),var(--brand-violet),var(--brand-cyan))] bg-[length:200%_100%] animate-[brand-flow_4s_linear_infinite]" aria-hidden />
                {description && <p className="mt-1.5 max-w-2xl text-sm text-fg-muted sm:text-[15px]">{description}</p>}
            </div>
            {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
    );
}
