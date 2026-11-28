import { motion } from "motion/react";
import {
    Activity,
    AlertTriangle,
    CheckCircle2,
    Clock,
    Database,
    Fingerprint,
    KeyRound,
    LaptopMinimal,
    Lock,
    LogIn,
    MonitorSmartphone,
    RefreshCw,
    ShieldAlert,
    ShieldCheck,
    ShieldX,
    Trash2,
    UserCog,
    Users,
    XCircle,
} from "lucide-react";
import { api } from "../../lib/api.js";
import { useApiQuery, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Badge, Button, Card, CardHeader, CountUp, EmptyState, ErrorState, ProgressRing, Skeleton, TechBackdrop } from "../../components/ui/index.js";
import { BarChart } from "../home/dashboard/Viz.jsx";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";

/**
 * Security dashboard (administrators with audit:view): accounts, sessions, sign-ins, lockouts, new
 * devices, permission changes, sensitive actions, suspicious patterns, backups and a configuration
 * checklist — all from GET /api/admin/security. Ending a session needs users:manage and a fresh password.
 */

const ALERT_TEXT = {
    failedFromIp: (p) => tx("{{v0}} failed sign-ins from {{v1}} in the last 24 hours ({{v2}} accounts).", { v0: p.count, v1: p.ip, v2: p.accounts }),
    tokenReuse: (p) => tx("A stolen or replayed session token was detected for {{v0}} — that session was signed out.", { v0: p.user }),
    locked: (p) => tx("{{v0}} is locked after repeated failed attempts.", { v0: p.user }),
    no2fa: (p) => tx("{{v0}} ({{v1}}) has no two-step verification.", { v0: p.user, v1: p.role === "super_admin" ? tx("super admin") : tx("admin") }),
    failedReauth: (p) => tx("{{v0}} wrong passwords on sensitive actions in the last 7 days.", { v0: p.count }),
    backupOld: (p) => (p.hours === null ? tx("No backup has been made yet.") : tx("The last backup is {{v0}} hours old.", { v0: p.hours })),
};

const CHECK_TEXT = {
    production: [tx("Production mode"), tx("NODE_ENV=production hides debug details and turns on secure cookies and HSTS.")],
    https: [tx("HTTPS address"), tx("APP_URL starts with https:// (a valid TLS certificate on the server).")],
    secureCookies: [tx("Secure cookies"), tx("Sign-in cookies are sent only over HTTPS (on automatically in production).")],
    jwtSecret: [tx("Strong signing secret"), tx("JWT_SECRET is long and random, not a sample value.")],
    encryptionKey: [tx("Separate encryption key"), tx("ENCRYPTION_KEY (protects 2FA secrets) is set and differs from JWT_SECRET.")],
    database: [tx("Persistent database"), tx("A real MongoDB server, not the temporary in-memory one.")],
    email: [tx("Email delivery"), tx("SMTP is configured, so sign-in codes and security alerts reach people.")],
    superAdmin2fa: [tx("Super admins need 2FA"), tx("Super admin accounts can't be used without two-step verification.")],
    adminsHave2fa: [tx("All administrators use 2FA"), tx("Every active admin and super admin has two-step verification on.")],
    newDeviceCheck: [tx("New-device confirmation"), tx("Sign-ins from unknown devices need an emailed code.")],
    idleTimeout: [tx("Inactivity sign-out"), tx("Sessions end after a period without activity.")],
    autoBackups: [tx("Automatic backups"), tx("A backup is made every 24 hours.")],
    recentBackup: [tx("Recent backup"), tx("The newest backup is less than 2 days old.")],
    registrationClosed: [tx("Public sign-up closed"), tx("Only staff can create accounts (optional for shops with a customer portal).")],
};

export function SecurityDashboard() {
    useDocumentTitle(tx("Security"));
    const { can } = useAuth();
    const { data: d, error, reload, fetching } = useApiQuery("/admin/security", { staleMs: 15_000 });
    return (
        <div>
            <PageHeader
                eyebrow={tx("Administration")}
                title={tx("Security")}
                description={tx("Who is signed in, failed and suspicious sign-ins, sensitive actions and how well the system is configured.")}
                actions={
                    <Button variant="secondary" leftIcon={RefreshCw} onClick={reload} loading={fetching}>
                        {tx("Refresh")}
                    </Button>
                }
            />
            {error && !d ? (
                <Card>
                    <ErrorState error={error} onRetry={reload} />
                </Card>
            ) : !d ? (
                <div className="space-y-4">
                    <Skeleton className="h-48 rounded-3xl" />
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        {Array.from({ length: 4 }, (_, i) => (
                            <Skeleton key={i} className="h-28 rounded-2xl" />
                        ))}
                    </div>
                </div>
            ) : (
                <div className="space-y-6">
                    <Hero d={d} />
                    <Tiles d={d} />
                    <div className="grid gap-4 xl:grid-cols-5">
                        <div className="xl:col-span-3">
                            <SignInChart d={d} />
                        </div>
                        <div className="xl:col-span-2">
                            <Alerts d={d} />
                        </div>
                    </div>
                    <Sessions d={d} canRevoke={can("users:manage")} onChanged={reload} />
                    <div className="grid gap-4 lg:grid-cols-2">
                        <EventList icon={MonitorSmartphone} title={tx("New device sign-ins")} items={d.newDevices} empty={tx("No new devices in the last 14 days.")} />
                        <EventList icon={XCircle} title={tx("Recent failed sign-ins")} items={d.failedSignIns} empty={tx("No failed sign-ins in the last 7 days.")} tone="danger" />
                        <EventList icon={UserCog} title={tx("Permission and role changes")} items={d.permissionChanges} empty={tx("No permission changes yet.")} />
                        <EventList icon={Trash2} title={tx("Sensitive actions")} items={d.sensitiveActions} empty={tx("No sensitive actions yet.")} tone="warning" />
                    </div>
                    <Checklist d={d} />
                </div>
            )}
        </div>
    );
}

function Hero({ d }) {
    const fmt = useFormat();
    const danger = d.alerts.filter((a) => a.severity === "danger").length;
    const tone = danger ? "danger" : d.score >= 80 ? "success" : "warning";
    const label = danger ? tx("Needs attention") : d.score >= 80 ? tx("Well protected") : tx("Could be stronger");
    return (
        <section className={cn("brand-panel relative overflow-hidden rounded-3xl bg-[linear-gradient(120deg,var(--brand-night),var(--brand-deeper)_50%,#1b1468)] p-6 shadow-card sm:p-7", `tone-${tone}`)}>
            <TechBackdrop />
            <div className="relative flex flex-wrap items-center gap-6">
                <ProgressRing value={d.score} size={140} stroke={10}>
                    <div>
                        <p className="text-3xl font-bold text-fg tabular">{d.score}</p>
                        <p className="text-[11px] font-semibold tracking-wide text-fg-muted uppercase">{tx("Security score")}</p>
                    </div>
                </ProgressRing>
                <div className="min-w-0 flex-1 basis-72">
                    <p className="flex items-center gap-2 text-xs font-semibold tracking-wider text-(--brand-cyan) uppercase">
                        {danger ? <ShieldAlert className="size-4" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />}
                        {label}
                    </p>
                    <p className="mt-1 text-2xl font-semibold tracking-tight text-fg sm:text-3xl">{d.alerts.length === 1 ? tx("1 thing to look at") : d.alerts.length ? tx("{{v0}} things to look at", { v0: d.alerts.length }) : tx("No security alerts")}</p>
                    <p className="mt-1 text-sm text-fg-muted">{tx("{{v0}} of {{v1}} configuration checks pass · updated {{v2}}", { v0: d.checks.filter((c) => c.ok).length, v1: d.checks.length, v2: fmt.relative(d.generatedAt) })}</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                        {[
                            [Users, d.users.total === 1 ? tx("1 account") : tx("{{v0}} accounts", { v0: d.users.total })],
                            [LaptopMinimal, tx("{{v0}} active sessions", { v0: d.sessions.active })],
                            [Database, d.backup.last ? tx("Backup {{v0}}", { v0: fmt.relative(d.backup.last.createdAt) }) : tx("No backup yet")],
                        ].map(([Icon, text]) => (
                            <span key={text} className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1 text-xs text-fg ring-1 ring-white/10">
                                <Icon className="size-3.5 text-(--brand-cyan)" aria-hidden />
                                {text}
                            </span>
                        ))}
                    </div>
                </div>
            </div>
        </section>
    );
}

function Tiles({ d }) {
    const tiles = [
        { icon: LogIn, tone: "success", label: tx("Successful sign-ins (24 h)"), value: d.logins.success24h },
        { icon: XCircle, tone: d.logins.failed24h ? "danger" : "neutral", label: tx("Failed sign-ins (24 h)"), value: d.logins.failed24h },
        { icon: Lock, tone: d.locked.length ? "danger" : "neutral", label: tx("Locked accounts"), value: d.locked.length, hint: tx("{{v0}} lockouts in 7 days", { v0: d.logins.lockouts7d }) },
        { icon: Fingerprint, tone: d.users.staffWithout2fa.length ? "warning" : "success", label: tx("Admins without 2FA"), value: d.users.staffWithout2fa.length },
    ];
    return (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {tiles.map((t, i) => {
                const Icon = t.icon;
                return (
                    <motion.div key={t.label} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className={cn(`tone-${t.tone}`, "relative overflow-hidden rounded-2xl border border-line bg-surface p-4 shadow-card")}>
                        <span className="absolute inset-x-0 top-0 h-[3px] bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" aria-hidden />
                        <span className="grid size-10 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white">
                            <Icon className="size-5" aria-hidden />
                        </span>
                        <p className="mt-3 text-sm text-fg-muted">{t.label}</p>
                        <p className="text-2xl font-bold text-fg tabular">
                            <CountUp value={t.value} format={(v) => Math.round(v)} />
                        </p>
                        {t.hint && <p className="text-xs text-fg-subtle">{t.hint}</p>}
                    </motion.div>
                );
            })}
        </div>
    );
}

function SignInChart({ d }) {
    const fmt = useFormat();
    const day = new Intl.DateTimeFormat(fmt.locale, { month: "short", day: "numeric" });
    return (
        <Card className="h-full">
            <CardHeader icon={Activity} title={tx("Sign-ins, last 14 days")} description={tx("Successful and failed sign-in attempts per day.")} />
            <div className="p-5">
                <BarChart
                    data={d.logins.perDay}
                    x="day"
                    series={[
                        { key: "success", label: tx("Successful"), color: "var(--viz-3)" },
                        { key: "failed", label: tx("Failed"), color: "var(--viz-2)" },
                    ]}
                    format={(v) => String(v)}
                    formatX={(v) => day.format(new Date(`${v}T12:00:00`))}
                    height={230}
                    caption={tx("Sign-ins, last 14 days")}
                />
            </div>
        </Card>
    );
}

function Alerts({ d }) {
    const fmt = useFormat();
    return (
        <Card className="h-full">
            <CardHeader icon={ShieldAlert} title={tx("Suspicious activity")} description={tx("Patterns worth checking, most serious first.")} />
            {!d.alerts.length ? (
                <EmptyState compact icon={ShieldCheck} title={tx("Nothing suspicious")} description={tx("No repeated failures, token reuse, lockouts or missing 2FA.")} />
            ) : (
                <ul className="divide-y divide-line">
                    {d.alerts.map((a) => (
                        <li key={a.id} className={cn(`tone-${a.severity === "danger" ? "danger" : "warning"}`, "flex items-start gap-3 px-5 py-3")}>
                            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-[color-mix(in_oklch,var(--tone)_16%,transparent)] text-[var(--tone-2)]">
                                <AlertTriangle className="size-4" aria-hidden />
                            </span>
                            <div className="min-w-0 flex-1">
                                <p className="text-sm text-fg">{ALERT_TEXT[a.kind]?.(a.params) ?? a.kind}</p>
                                <p className="text-xs text-fg-subtle">{fmt.relative(a.at)}</p>
                            </div>
                            <Badge tone={a.severity === "danger" ? "danger" : "warning"}>{a.severity === "danger" ? tx("High") : tx("Medium")}</Badge>
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
}

function Sessions({ d, canRevoke, onChanged }) {
    const fmt = useFormat();
    const toast = useToast();
    const { user } = useAuth();
    const end = async (s) => {
        try {
            await api.post(`/admin/sessions/${s.id}/revoke`, {});
            toast.success(tx("Session ended"), `${s.user?.name ?? ""} · ${translateServer(s.device) ?? ""}`);
            onChanged();
        } catch (err) {
            toast.fromError(err, tx("That didn't work"));
        }
    };
    return (
        <Card>
            <CardHeader icon={LaptopMinimal} title={tx("Active sessions")} description={tx("{{v0}} signed-in devices right now. End any you don't recognise — you'll be asked for your password.", { v0: d.sessions.active })} />
            <div className="overflow-x-auto">
                <table className="w-full min-w-[42rem] text-sm">
                    <thead className="bg-surface-2 text-left text-[11px] tracking-wide text-fg-subtle uppercase">
                        <tr>
                            <th className="px-5 py-2 font-medium">{tx("Account")}</th>
                            <th className="px-3 py-2 font-medium">{tx("Device")}</th>
                            <th className="px-3 py-2 font-medium">{tx("IP address")}</th>
                            <th className="px-3 py-2 font-medium">{tx("Last active")}</th>
                            <th className="px-5 py-2" />
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                        {d.sessions.list.map((s) => (
                            <tr key={s.id}>
                                <td className="px-5 py-2.5">
                                    <span className="font-medium text-fg">{s.user?.name ?? "—"}</span>
                                    <span className="block text-xs text-fg-muted">{s.user?.email}</span>
                                </td>
                                <td className="px-3 py-2.5 text-fg">
                                    {translateServer(s.device) ?? "—"}
                                    {s.persistent && <span className="block text-xs text-fg-subtle">{tx("Remembered")}</span>}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-xs text-fg-muted">{s.ip ?? "—"}</td>
                                <td className="px-3 py-2.5 text-fg-muted" title={fmt.dateTime(s.lastUsedAt)}>
                                    {fmt.relative(s.lastUsedAt)}
                                </td>
                                <td className="px-5 py-2.5 text-right">
                                    {canRevoke && s.user?.id !== user?.id && s.user?.role !== "super_admin" && (
                                        <Button size="xs" variant="ghost" leftIcon={ShieldX} className="text-danger" onClick={() => end(s)}>
                                            {tx("End session")}
                                        </Button>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </Card>
    );
}

function EventList({ icon, title, items, empty, tone = "accent" }) {
    const fmt = useFormat();
    return (
        <Card className="h-full">
            <CardHeader icon={icon} title={title} />
            {!items.length ? (
                <EmptyState compact icon={icon} title={empty} />
            ) : (
                <ul className="divide-y divide-line">
                    {items.map((e) => (
                        <li key={e.id} className="flex items-start gap-3 px-5 py-2.5">
                            <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", !e.success ? "bg-danger" : tone === "warning" ? "bg-warning" : tone === "danger" ? "bg-danger" : "bg-accent")} aria-hidden />
                            <div className="min-w-0 flex-1">
                                <p className="text-sm text-fg">
                                    {translateServer(e.label)}
                                    {e.meta?.name && <span className="text-fg-muted"> · {e.meta.name}</span>}
                                    {e.meta?.employee && <span className="text-fg-muted"> · {e.meta.employee}</span>}
                                </p>
                                <p className="truncate text-xs text-fg-muted">{[e.actor?.name ?? e.user?.name ?? e.user?.email, translateServer(e.device), e.ip].filter(Boolean).join(" · ")}</p>
                            </div>
                            <span className="shrink-0 text-xs text-fg-subtle" title={fmt.dateTime(e.at)}>
                                {fmt.relative(e.at)}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
}

function Checklist({ d }) {
    return (
        <Card>
            <CardHeader icon={KeyRound} title={tx("Configuration checklist")} description={tx("Settings that protect the system when it runs on a public server. Red items matter most in production.")} />
            <ul className="grid gap-px bg-line sm:grid-cols-2">
                {d.checks.map((c) => {
                    const [name, help] = CHECK_TEXT[c.id] ?? [c.id, ""];
                    return (
                        <li key={c.id} className="flex items-start gap-3 bg-surface px-5 py-3">
                            {c.ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden /> : c.level === "danger" ? <ShieldX className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden /> : c.level === "warning" ? <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden /> : <Clock className="mt-0.5 size-5 shrink-0 text-fg-subtle" aria-hidden />}
                            <div className="min-w-0">
                                <p className={cn("text-sm font-medium", c.ok ? "text-fg" : c.level === "danger" ? "text-danger" : "text-fg")}>{name}</p>
                                <p className="text-xs text-fg-muted">{help}</p>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </Card>
    );
}
