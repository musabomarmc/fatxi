import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BellOff, CheckCheck, Inbox, SendHorizonal, Settings2, Trash2 } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { dayBucket } from "../../lib/format.js";
import { useAction, useDocumentTitle } from "../../hooks/index.js";
import { useNotifications } from "../../providers/NotificationsProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { NotificationItem, categoryIcon } from "../../components/layout/NotificationItem.jsx";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Segmented, SkeletonList, Tabs } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";


export default function NotificationsPage() {
    useDocumentTitle(tx("Notifications"));
    const fmt = useFormat();
    const toast = useToast();
    const { unread, recent, markAllRead, sendTest, reload: reloadBell, categories } = useNotifications();
    const categoryTabs = [{ value: "all", label: tx("All categories") }, ...categories.map((c) => ({ value: c.id, label: c.label, icon: categoryIcon(c.id) }))];
    const [filter, setFilter] = useState("all");
    const [category, setCategory] = useState("all");
    const [version, setVersion] = useState(0);
    const key = `${filter}|${category}|${version}`;
    // One state object per loaded list; while `page.key` lags behind `key`, the list is loading.
    const [page, setPage] = useState({ key: null, items: [], cursor: null, error: null, loadedAt: 0 });
    const [loadingMore, setLoadingMore] = useState(false);
    const [confirmClear, setConfirmClear] = useState(false);
    const refresh = () => setVersion((v) => v + 1);
    const setItems = (fn) => setPage((p) => ({ ...p, items: fn(p.items) }));

    useEffect(() => {
        let cancelled = false;
        api.get(`/notifications${qs({ filter, category, limit: 20 })}`)
            .then((d) => !cancelled && setPage({ key, items: d.items, cursor: d.nextCursor, error: null, loadedAt: Date.now() }))
            .catch((error) => !cancelled && setPage({ key, items: [], cursor: null, error, loadedAt: Date.now() }));
        return () => {
            cancelled = true;
        };
    }, [key, filter, category]);

    const status = page.key !== key ? "loading" : page.error ? "error" : "ready";

    // Merge live changes from the real-time stream: read state from the bell, and new arrivals.
    const items = useMemo(() => {
        const byId = new Map(recent.map((n) => [n.id, n]));
        const ids = new Set(page.items.map((n) => n.id));
        const merged = page.items.map((n) => byId.get(n.id) ?? n);
        const fresh = recent.filter(
            (n) => !ids.has(n.id) && new Date(n.createdAt).getTime() > page.loadedAt - 1000 && (category === "all" || n.category === category) && (filter === "all" || !n.read)
        );
        return [...fresh, ...merged];
    }, [recent, page, category, filter]);

    const more = async () => {
        setLoadingMore(true);
        try {
            const d = await api.get(`/notifications${qs({ filter, category, limit: 20, before: page.cursor })}`);
            setPage((p) => ({ ...p, items: [...p.items, ...d.items.filter((n) => !p.items.some((x) => x.id === n.id))], cursor: d.nextCursor }));
        } catch (err) {
            toast.fromError(err, "Couldn't load more");
        } finally {
            setLoadingMore(false);
        }
    };

    const clearRead = useAction(async () => {
        const d = await api.del("/notifications?scope=read");
        toast.success(tx("Deleted {{v0}} read notification{{v1}}", { v0: d.deleted, v1: d.deleted === 1 ? "" : "s" }));
        setConfirmClear(false);
        reloadBell();
        refresh();
    });

    const test = useAction(async () => {
        if (await sendTest()) toast.info(tx("Test sent"), tx("It should arrive in a moment — on this page and on devices with push enabled."));
    });

    // Group by day
    const groups = [];
    for (const n of items) {
        const key = dayBucket(n.createdAt, fmt);
        if (groups.at(-1)?.key !== key) groups.push({ key, items: [] });
        groups.at(-1).items.push(n);
    }

    return (
        <div>
            <PageHeader
                title={tx("Notifications")}
                description={tx("Security alerts, account updates and activity, in one place. Notifications are kept for 90 days.")}
                actions={
                    <>
                        <Button variant="secondary" size="sm" leftIcon={SendHorizonal} onClick={() => test.run()} loading={test.loading}>
                            {tx("Send test")}
                        </Button>
                        <Button variant="secondary" size="sm" leftIcon={Settings2} to="/settings/notifications">
                            {tx("Preferences")}
                        </Button>
                    </>
                }
            />
            <Card>
                <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
                    <Segmented
                        label={tx("Show")}
                        value={filter}
                        onChange={setFilter}
                        options={[
                            { value: "all", label: tx("All") },
                            { value: "unread", label: tx("Unread{{v0}}", { v0: unread ? ` (${unread})` : "" }) },
                        ]}
                    />
                    <div className="flex flex-wrap gap-2">
                        <Button variant="ghost" size="sm" leftIcon={CheckCheck} disabled={!unread} onClick={async () => (await markAllRead(), refresh())}>
                            {tx("Mark all read")}
                        </Button>
                        <Button variant="ghost" size="sm" leftIcon={Trash2} onClick={() => setConfirmClear(true)}>
                            {tx("Clear read")}
                        </Button>
                    </div>
                </div>
                <Tabs items={categoryTabs} value={category} onChange={setCategory} label={tx("Category")} className="px-2" />

                <div className="p-2 sm:p-3">
                    {status === "loading" ? (
                        <SkeletonList rows={5} className="p-3" />
                    ) : status === "error" ? (
                        <ErrorState error={page.error} onRetry={refresh} />
                    ) : items.length === 0 ? (
                        <EmptyState
                            icon={filter === "unread" ? Inbox : BellOff}
                            title={filter === "unread" ? tx("No unread notifications") : tx("Nothing here yet")}
                            description={filter === "unread" ? tx("You're all caught up.") : tx("When something important happens, you'll see it here.")}
                        />
                    ) : (
                        <div className="space-y-4">
                            {groups.map((g) => (
                                <section key={g.key} aria-labelledby={`g-${g.key}`}>
                                    <h2 id={`g-${g.key}`} className="sticky top-16 z-10 bg-surface/90 px-3 py-2 text-xs font-semibold tracking-wider text-fg-subtle uppercase backdrop-blur">
                                        {g.key}
                                    </h2>
                                    <ul className="space-y-0.5">
                                        <AnimatePresence initial={false}>
                                            {g.items.map((n) => (
                                                <NotificationItem key={n.id} n={n} onChanged={(u) => setItems((l) => l.map((x) => (x.id === u.id ? u : x)))} onRemoved={(gone) => setItems((l) => l.filter((x) => x.id !== gone.id))} />
                                            ))}
                                        </AnimatePresence>
                                    </ul>
                                </section>
                            ))}
                            {page.cursor && (
                                <motion.div layout className="flex justify-center pt-2 pb-3">
                                    <Button variant="secondary" size="sm" onClick={more} loading={loadingMore}>
                                        {tx("Load older notifications")}
                                    </Button>
                                </motion.div>
                            )}
                        </div>
                    )}
                </div>
            </Card>
            <p className={cn("mt-4 text-center text-xs text-fg-subtle")}>{tx("Security notifications are always delivered in-app so you never miss an account alert.")}</p>

            <ConfirmDialog
                open={confirmClear}
                onClose={() => setConfirmClear(false)}
                onConfirm={() => clearRead.run()}
                loading={clearRead.loading}
                title={tx("Delete read notifications?")}
                description={tx("All notifications you've already read will be permanently removed. Unread ones are kept.")}
                confirmLabel={tx("Delete read")}
            />
        </div>
    );
}
