import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Laptop, LogIn, LogOut, Monitor, Smartphone, Tablet, XCircle } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Pagination, Segmented, SkeletonList } from "../../components/ui/index.js";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";

const DEVICE_ICON = { mobile: Smartphone, tablet: Tablet, desktop: Laptop };

/** Active device sessions with "sign out" per device and "sign out everywhere else". */
export function SessionsList({ limit }) {
    const fmt = useFormat();
    const toast = useToast();
    const { signedOut } = useAuth();
    const { data, error, loading, reload } = useApiQuery("/me/sessions", { staleMs: 10_000 });
    const [confirmAll, setConfirmAll] = useState(false);

    const revoke = useAction(async (s) => {
        await api.del(`/me/sessions/${s.id}`);
        if (s.current) {
            signedOut();
            return;
        }
        toast.success(tx("Device signed out"), tx("{{v0}} no longer has access.", { v0: translateServer(s.device?.label) ?? tx("That device") }));
        invalidate("/me");
    });
    const revokeOthers = useAction(async () => {
        const d = await api.del("/me/sessions");
        toast.success(tx("Signed out other devices"), tx("{{v0}} session{{v1}} ended.", { v0: d.revoked, v1: d.revoked === 1 ? "" : "s" }));
        setConfirmAll(false);
        invalidate("/me");
    });

    if (loading) return <SkeletonList rows={2} />;
    if (error) return <ErrorState compact error={error} onRetry={reload} />;
    const sessions = limit ? data.sessions.slice(0, limit) : data.sessions;
    const others = data.sessions.filter((s) => !s.current).length;

    return (
        <div>
            <ul className="divide-y divide-line">
                <AnimatePresence initial={false}>
                    {sessions.map((s) => {
                        const Icon = DEVICE_ICON[s.device?.type] ?? Monitor;
                        return (
                            <motion.li layout key={s.id} exit={{ opacity: 0, height: 0 }} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                                <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", s.current ? "bg-accent-soft text-accent-ink" : "bg-surface-2 text-fg-muted")}>
                                    <Icon className="size-5" aria-hidden />
                                </span>
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
                                        {translateServer(s.device?.label) ?? tx("Unknown device")}
                                        {s.current && <Badge tone="success">{tx("This device")}</Badge>}
                                        {s.method === "google" && <Badge>{tx("Google")}</Badge>}
                                    </p>
                                    <p className="mt-0.5 truncate text-xs text-fg-subtle">
                                        {s.ip ?? tx("Unknown IP")} {tx("· Active")} {fmt.relative(s.lastUsedAt)} {tx("· Signed in")} {fmt.date(s.createdAt)}
                                    </p>
                                </div>
                                <Button variant="ghost" size="sm" leftIcon={LogOut} onClick={() => revoke.run(s)} loading={revoke.loading} aria-label={tx("Sign out {{v0}}", { v0: translateServer(s.device?.label) ?? "device" })}>
                                    <span className="hidden sm:inline">{tx("Sign out")}</span>
                                </Button>
                            </motion.li>
                        );
                    })}
                </AnimatePresence>
            </ul>
            {!limit && others > 0 && (
                <div className="mt-4 flex justify-end border-t border-line pt-4">
                    <Button variant="danger-soft" size="sm" leftIcon={LogOut} onClick={() => setConfirmAll(true)}>
                        {tx("Sign out all other devices")}
                    </Button>
                </div>
            )}
            <ConfirmDialog
                open={confirmAll}
                onClose={() => setConfirmAll(false)}
                onConfirm={() => revokeOthers.run()}
                loading={revokeOthers.loading}
                title={tx("Sign out all other devices?")}
                description={tx("{{v0}} other session{{v1}} will be signed out immediately. You'll stay signed in here.", { v0: others, v1: others === 1 ? "" : "s" })}
                confirmLabel={tx("Sign out others")}
            />
        </div>
    );
}

/** Paginated account activity from the audit log. */
export function ActivityLog({ defaultType = "all", showFilter = true, pageSize = 10 }) {
    const fmt = useFormat();
    const [type, setType] = useState(defaultType);
    const [page, setPage] = useState(1);
    const { data, error, loading, fetching, reload } = useApiQuery(`/me/activity${qs({ type, page, limit: pageSize })}`);

    return (
        <div>
            {showFilter && (
                <div className="border-b border-line px-5 py-3">
                    <Segmented
                        size="sm"
                        label={tx("Activity type")}
                        value={type}
                        onChange={(v) => {
                            setType(v);
                            setPage(1);
                        }}
                        options={[
                            { value: "all", label: tx("All") },
                            { value: "logins", label: tx("Sign-ins") },
                            { value: "security", label: tx("Security") },
                        ]}
                    />
                </div>
            )}
            {loading ? (
                <SkeletonList rows={5} className="p-5" />
            ) : error ? (
                <ErrorState error={error} onRetry={reload} />
            ) : !data.items.length ? (
                <EmptyState compact icon={LogIn} title={tx("No activity found")} />
            ) : (
                <ul className={cn("divide-y divide-line transition-opacity", fetching && "opacity-60")}>
                    {data.items.map((a) => (
                        <li key={a.id} className="flex items-center gap-3 px-5 py-3">
                            {a.success ? <LogIn className="size-4 shrink-0 text-fg-subtle" aria-hidden /> : <XCircle className="size-4 shrink-0 text-danger" aria-hidden />}
                            <div className="min-w-0 flex-1">
                                <p className={cn("text-sm", a.success ? "text-fg" : "font-medium text-danger")}>{translateServer(a.label)}</p>
                                <p className="truncate text-xs text-fg-subtle">{[translateServer(a.device), a.ip].filter(Boolean).join(" · ")}</p>
                            </div>
                            <time dateTime={a.createdAt} className="shrink-0 text-right text-xs text-fg-subtle" title={fmt.dateTime(a.createdAt)}>
                                {fmt.dateTime(a.createdAt)}
                            </time>
                        </li>
                    ))}
                </ul>
            )}
            {data && <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={tx("events")} />}
        </div>
    );
}
