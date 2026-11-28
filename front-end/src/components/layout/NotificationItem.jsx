import { createElement } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "motion/react";
import { Bell, Check, Mail, MailOpen, Server, ShieldAlert, Trash2, UserRound } from "lucide-react";
import { MODULES } from "../../modules/index.js";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useNotifications } from "../../providers/NotificationsProvider.jsx";
import { cn } from "../../lib/utils.js";
import { useNow } from "../../hooks/index.js";
import { tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";

/** Icons for core categories plus those contributed by modules (`notificationIcons`); unknown ones get a bell. */
export const CATEGORY_ICONS = Object.assign({ security: ShieldAlert, account: UserRound, system: Server }, ...MODULES.map((m) => m.notificationIcons ?? {}));
export const categoryIcon = (id) => CATEGORY_ICONS[id] ?? Bell;
/** Static wrapper so the icon choice isn't a component created during render. */
export const CategoryIcon = ({ id, ...props }) => createElement(categoryIcon(id), props);

const LEVEL = {
    info: "bg-accent-soft text-accent-ink",
    success: "bg-success-soft text-success",
    warning: "bg-warning-soft text-warning",
    danger: "bg-danger-soft text-danger",
};

/** One notification row with read/unread, delete and deep-link actions. */
export function NotificationItem({ n, onOpen, compact, onChanged, onRemoved }) {
    useNow(60_000);
    const fmt = useFormat();
    const navigate = useNavigate();
    const { markRead, remove, categories } = useNotifications();
    const categoryLabel = translateServer(categories.find((c) => c.id === n.category)?.label ?? n.category);
    const title = translateServer(n.title);

    const open = () => {
        if (!n.read) markRead(n, true).then(() => onChanged?.({ ...n, read: true }));
        if (n.link) {
            onOpen?.();
            navigate(n.link);
        }
    };

    return (
        <motion.li
            layout
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, x: 24, height: 0, transition: { duration: 0.2 } }}
            className="group relative"
        >
            <div className={cn("flex gap-3 rounded-xl transition-colors", compact ? "px-3 py-2.5" : "px-4 py-3.5", !n.read && "bg-accent-soft/35", "hover:bg-surface-2/80")}>
                <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg", LEVEL[n.level] ?? LEVEL.info)}>
                    <CategoryIcon id={n.category} className="size-4" aria-hidden />
                </span>
                <button type="button" onClick={open} className="min-w-0 flex-1 text-left after:absolute after:inset-0 after:content-['']" aria-label={`${n.read ? "" : tx("Unread:") + " "}${title}`}>
                    <span className="flex items-start gap-2">
                        <span className={cn("line-clamp-2 flex-1 text-sm", n.read ? "text-fg-muted" : "font-semibold text-fg")}>{title}</span>
                        {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-hidden />}
                    </span>
                    {n.body && <span className={cn("mt-0.5 block text-sm text-fg-muted", compact && "line-clamp-2")}>{translateServer(n.body)}</span>}
                    <span className="mt-1 flex items-center gap-2 text-xs text-fg-subtle">
                        <time dateTime={n.createdAt} title={fmt.dateTime(n.createdAt)}>
                            {fmt.relative(n.createdAt)}
                        </time>
                        <span aria-hidden>·</span>
                        {categoryLabel}
                    </span>
                </button>
                <div className="relative z-10 flex shrink-0 items-start gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                    <button
                        type="button"
                        onClick={() => markRead(n, !n.read).then(() => onChanged?.({ ...n, read: !n.read }))}
                        className="rounded-lg p-1.5 text-fg-subtle transition hover:bg-surface-3 hover:text-fg"
                        aria-label={n.read ? tx("Mark \"{{v0}}\" as unread", { v0: title }) : tx("Mark \"{{v0}}\" as read", { v0: title })}
                        title={n.read ? tx("Mark as unread") : tx("Mark as read")}
                    >
                        {n.read ? <Mail className="size-4" /> : compact ? <Check className="size-4" /> : <MailOpen className="size-4" />}
                    </button>
                    <button
                        type="button"
                        onClick={() => remove(n).then((ok) => ok && onRemoved?.(n))}
                        className="rounded-lg p-1.5 text-fg-subtle transition hover:bg-danger-soft hover:text-danger"
                        aria-label={tx("Delete \"{{v0}}\"", { v0: title })}
                        title={tx("Delete")}
                    >
                        <Trash2 className="size-4" />
                    </button>
                </div>
            </div>
        </motion.li>
    );
}
