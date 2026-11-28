import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { CheckCheck, CornerDownLeft, LogOut, Moon, Search, SendHorizonal, Sun } from "lucide-react";
import { useDebounce } from "../../hooks/index.js";
import { useNavigation } from "../../hooks/useNavigation.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useConfig } from "../../providers/ConfigProvider.jsx";
import { useNotifications } from "../../providers/NotificationsProvider.jsx";
import { usePreferences } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { cn } from "../../lib/utils.js";
import { Kbd } from "../ui/index.js";
import { tx } from "../../i18n/tx.js";

/**
 * ⌘K / Ctrl+K command palette: jump to any page or settings section and run common actions.
 * Implements the ARIA combobox + listbox pattern (arrow keys, Enter, Escape).
 */
export function CommandPalette({ open, onClose }) {
    return <AnimatePresence>{open && <Palette onClose={onClose} />}</AnimatePresence>;
}

function Palette({ onClose }) {
    const navigate = useNavigate();
    const { logout } = useAuth();
    const { feature } = useConfig();
    const { items, settings, searchProviders } = useNavigation();
    const { markAllRead, sendTest } = useNotifications();
    const { update, resolvedTheme } = usePreferences();
    const toast = useToast();
    const [query, setQuery] = useState("");
    const [active, setActive] = useState(0);
    const dialogRef = useRef(null);
    const listRef = useRef(null);
    const listId = useId();

    useEffect(() => {
        const prev = document.activeElement;
        dialogRef.current?.showModal();
        return () => prev instanceof HTMLElement && prev.focus();
    }, []);

    const debounced = useDebounce(query.trim(), 200);
    const [external, setExternal] = useState({ query: "", items: [] });

    // Extensible search: each enabled module may provide async results (see modules/index.js).
    useEffect(() => {
        if (!debounced || !searchProviders.length) return;
        let cancelled = false;
        Promise.allSettled(searchProviders.map((p) => p(debounced))).then((settled) => {
            if (cancelled) return;
            const items = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
            setExternal({ query: debounced, items: items.map((i) => ({ ...i, group: i.group ?? "Results", run: () => navigate(i.to) })) });
        });
        return () => {
            cancelled = true;
        };
    }, [debounced, searchProviders, navigate]);

    const commands = useMemo(() => {
        const pages = items.map((i) => ({ id: i.to, group: "Pages", label: i.label, icon: i.icon, run: () => navigate(i.to) }));
        const settingsCmds = settings.map((s) => ({ id: s.to, group: "Settings", label: s.label, hint: s.description, icon: s.icon, run: () => navigate(s.to) }));
        const notificationsOn = feature("notifications");
        const actions = [
            {
                id: "theme",
                group: "Actions",
                label: resolvedTheme === "dark" ? tx("Switch to light theme") : tx("Switch to dark theme"),
                icon: resolvedTheme === "dark" ? Sun : Moon,
                run: () => update({ theme: resolvedTheme === "dark" ? "light" : "dark" }, { silent: true }),
            },
            notificationsOn && { id: "read-all", group: "Actions", label: tx("Mark all notifications as read"), icon: CheckCheck, run: () => markAllRead() },
            notificationsOn && { id: "test", group: "Actions", label: tx("Send a test notification"), icon: SendHorizonal, run: () => sendTest() },
            {
                id: "logout",
                group: "Actions",
                label: tx("Sign out"),
                icon: LogOut,
                run: async () => {
                    await logout();
                    toast.success(tx("Signed out"));
                    navigate("/sign-in", { replace: true });
                },
            },
        ].filter(Boolean);
        return [...pages, ...settingsCmds, ...actions];
    }, [items, settings, feature, navigate, resolvedTheme, update, markAllRead, sendTest, logout, toast]);

    const results = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return commands;
        const local = commands
            .map((c) => {
                const hay = `${c.label} ${c.hint ?? ""} ${c.group}`.toLowerCase();
                const score = c.label.toLowerCase().startsWith(q) ? 3 : hay.includes(q) ? 2 : q.split(/\s+/).every((w) => hay.includes(w)) ? 1 : 0;
                return { c, score };
            })
            .filter((r) => r.score > 0)
            .sort((a, b) => b.score - a.score)
            .map((r) => r.c);
        return external.query === query.trim() ? [...local, ...external.items] : local;
    }, [query, commands, external]);

    useEffect(() => {
        listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
    }, [active]);

    const run = (cmd) => {
        onClose();
        cmd.run();
    };

    const onKeyDown = (e) => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(results.length - 1, i + 1));
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
        } else if (e.key === "Enter" && results[active]) {
            e.preventDefault();
            run(results[active]);
        }
    };

    return (
        <motion.dialog
            ref={dialogRef}
            onCancel={(e) => {
                e.preventDefault();
                onClose();
            }}
            aria-label={tx("Command palette")}
            className="fixed inset-0 m-0 flex h-dvh max-h-none w-full max-w-none items-start justify-center bg-transparent p-3 pt-[12vh]"
        >
            <motion.div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} aria-hidden />
            <motion.div
                initial={{ opacity: 0, scale: 0.97, y: -8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
                transition={{ type: "spring", stiffness: 500, damping: 36 }}
                className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-elevated shadow-pop"
            >
                <div className="flex items-center gap-3 border-b border-line px-4">
                    <Search className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                    <input
                        autoFocus
                        value={query}
                        onChange={(e) => {
                            setQuery(e.target.value);
                            setActive(0);
                        }}
                        onKeyDown={onKeyDown}
                        placeholder={tx("Search pages, settings and actions…")}
                        className="h-14 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-fg-subtle"
                        role="combobox"
                        aria-expanded="true"
                        aria-controls={listId}
                        aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
                        aria-autocomplete="list"
                    />
                    <Kbd>{tx("Esc")}</Kbd>
                </div>
                <ul ref={listRef} id={listId} role="listbox" aria-label={tx("Results")} className="scrollbar-thin max-h-[min(420px,60dvh)] overflow-y-auto p-2">
                    {results.length === 0 && <li className="px-3 py-10 text-center text-sm text-fg-muted">{tx("No results for “")}{query}”</li>}
                    {results.map((cmd, i) => {
                        const header = cmd.group !== results[i - 1]?.group ? tx(cmd.group) : null;
                        const Icon = cmd.icon;
                        return (
                            <li key={cmd.id} role="presentation">
                                {header && <p className="px-3 pt-2.5 pb-1 text-[11px] font-semibold tracking-wider text-fg-subtle uppercase">{header}</p>}
                                <div
                                    id={`${listId}-${i}`}
                                    role="option"
                                    aria-selected={i === active}
                                    data-index={i}
                                    onMouseMove={() => setActive(i)}
                                    onClick={() => run(cmd)}
                                    className={cn("flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors", i === active ? "bg-accent-soft text-fg" : "text-fg-muted")}
                                >
                                    <Icon className={cn("size-4 shrink-0", i === active && "text-accent-ink")} aria-hidden />
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate font-medium text-fg">{cmd.label}</span>
                                        {cmd.hint && <span className="block truncate text-xs text-fg-subtle">{cmd.hint}</span>}
                                    </span>
                                    {i === active && <CornerDownLeft className="size-3.5 text-fg-subtle" aria-hidden />}
                                </div>
                            </li>
                        );
                    })}
                </ul>
                <div className="hidden items-center gap-4 border-t border-line px-4 py-2.5 text-xs text-fg-subtle sm:flex">
                    <span className="flex items-center gap-1.5">
                        <Kbd>↑</Kbd>
                        <Kbd>↓</Kbd> {tx("navigate")}
                    </span>
                    <span className="flex items-center gap-1.5">
                        <Kbd>↵</Kbd> {tx("open")}
                    </span>
                </div>
            </motion.div>
        </motion.dialog>
    );
}
