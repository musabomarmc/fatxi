import { Link } from "react-router-dom";
import { useEffect, useRef } from "react";
import { AnimatePresence, useAnimate } from "motion/react";
import { Bell, BellOff, CheckCheck, Settings2 } from "lucide-react";
import { useNotifications } from "../../providers/NotificationsProvider.jsx";
import { CountBadge, EmptyState, IconButton, Popover, SkeletonList } from "../ui/index.js";
import { NotificationItem } from "./NotificationItem.jsx";
import { tx } from "../../i18n/tx.js";

/** Bell icon that rings whenever the unread count goes up. */
function BellIcon(props) {
    const { unread } = useNotifications();
    const [scope, animate] = useAnimate();
    const prev = useRef(unread);
    useEffect(() => {
        if (unread > prev.current && scope.current) animate(scope.current, { rotate: [0, -16, 13, -9, 5, 0] }, { duration: 0.7 });
        prev.current = unread;
    }, [unread, animate, scope]);
    return (
        <span ref={scope} className="inline-flex origin-top">
            <Bell {...props} />
        </span>
    );
}

/** Bell with animated unread badge and a quick notification center. */
export function NotificationBell() {
    const { unread, recent, loaded, markAllRead } = useNotifications();
    return (
        <Popover
            label={tx("Notifications")}
            className="sm:w-[400px]"
            trigger={(props) => <IconButton {...props} icon={BellIcon} label={unread ? tx("Notifications, {{v0}} unread", { v0: unread }) : tx("Notifications")} badge={<CountBadge count={unread} />} />}
        >
            {({ close }) => (
                <div className="flex max-h-[min(560px,75dvh)] flex-col">
                    <div className="flex items-center justify-between border-b border-line px-4 py-3">
                        <div>
                            <h2 className="text-sm font-semibold text-fg">{tx("Notifications")}</h2>
                            <p className="text-xs text-fg-subtle">{unread ? tx("{{v0}} unread", { v0: unread }) : tx("You're all caught up")}</p>
                        </div>
                        <div className="flex gap-1">
                            <IconButton icon={CheckCheck} size="sm" label={tx("Mark all as read")} disabled={!unread} onClick={markAllRead} />
                            <Link to="/settings/notifications" onClick={close} className="grid size-8 place-items-center rounded-lg text-fg-muted transition hover:bg-surface-2 hover:text-fg" aria-label={tx("Notification settings")} title={tx("Notification settings")}>
                                <Settings2 className="size-4" />
                            </Link>
                        </div>
                    </div>
                    <div className="scrollbar-thin flex-1 overflow-y-auto p-1.5">
                        {!loaded ? (
                            <SkeletonList rows={3} className="p-3" />
                        ) : recent.length === 0 ? (
                            <EmptyState compact icon={BellOff} title={tx("No notifications yet")} description={tx("Security alerts and account updates will show up here.")} />
                        ) : (
                            <ul className="space-y-0.5">
                                <AnimatePresence initial={false}>
                                    {recent.map((n) => (
                                        <NotificationItem key={n.id} n={n} compact onOpen={close} />
                                    ))}
                                </AnimatePresence>
                            </ul>
                        )}
                    </div>
                    <Link to="/notifications" onClick={close} className="border-t border-line py-2.5 text-center text-sm font-medium text-accent-ink transition hover:bg-surface-2">
                        {tx("View all notifications")}
                    </Link>
                </div>
            )}
        </Popover>
    );
}
