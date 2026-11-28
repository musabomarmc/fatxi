import { useState } from "react";
import { Activity, BadgeCheck, CheckCircle2, FileClock, MailWarning, Search, Send, ShieldCheck, UserPlus, Users, XCircle } from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useAction, useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Avatar, Badge, Button, Card, CardHeader, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, Input, Pagination, Segmented, Select, Skeleton, StatusDot, Table } from "../../components/ui/index.js";
import { translated, tx } from "../../i18n/tx.js";
import { translateServer } from "../../i18n/server.js";
import { BackupsCard } from "./Backups.jsx";

const ROLE_LABELS = translated({ super_admin: "Super admin", admin: "Admin", employee: "Employee", customer: "Customer" });
const roleLabel = (r) => ROLE_LABELS[r] ?? r[0].toUpperCase() + r.slice(1);
const ROLE_TONE = { super_admin: "danger", admin: "accent", employee: "success", customer: "neutral" };
const STATUS_TONE = { active: "success", suspended: "warning", disabled: "danger" };
const STATUS_LABEL = { active: "Active", suspended: "Suspended", disabled: "Disabled" };
const STATUS_VERB = { active: "Reactivate", suspended: "Suspend", disabled: "Disable" };

/** Verified / unverified / invitation-pending indicator. */
function EmailBadge({ u }) {
    if (u.emailVerified) {
        return (
            <Badge tone="success" icon={BadgeCheck}>
                {tx("Verified")}
            </Badge>
        );
    }
    if (u.invitationPending) {
        return (
            <Badge tone="accent" icon={Send}>
                {tx("Invited")}
            </Badge>
        );
    }
    return (
        <Badge tone="warning" icon={MailWarning}>
            {tx("Unverified")}
        </Badge>
    );
}

/* ─── Accounts ──────────────────────────────────────────────────────────────── */

export function AdminUsers() {
    useDocumentTitle(tx("Accounts"));
    const fmt = useFormat();
    const toast = useToast();
    const { user: me, can } = useAuth();
    const [search, setSearch] = useState("");
    const [role, setRole] = useState("all");
    const [status, setStatus] = useState("all");
    const [verified, setVerified] = useState("all");
    const [sort, setSort] = useState("-createdAt");
    const [page, setPage] = useState(1);
    const [inviting, setInviting] = useState(false);
    const q = useDebounce(search.trim(), 300);
    const path = `/admin/users${qs({ search: q, role, status, verified, sort, page, limit: 10 })}`;
    const { data, error, loading, fetching, reload } = useApiQuery(path, { staleMs: 5_000 });
    const [pending, setPending] = useState(null); // { user, changes, title, description }
    // Roles, and what THIS administrator may assign or invite, come from the server — which re-checks every change.
    const meta = useApiQuery("/admin/roles", { staleMs: 5 * 60_000 }).data;
    const roles = meta?.roles.map((r) => r.role) ?? [];
    const assignable = meta?.assignable ?? [];
    const invitable = meta?.invitable ?? [];

    const apply = useAction(async () => {
        await api.patch(`/admin/users/${pending.user.id}`, pending.changes);
        toast.success(tx("Account updated"), `${pending.user.fullName} — ${Object.entries(pending.changes).map(([k, v]) => `${k}: ${roleLabel(v)}`).join(", ")}`);
        setPending(null);
        invalidate("/admin/users");
        invalidate("/me/overview");
    });
    const resend = useAction(async (u) => {
        try {
            await api.post(`/admin/users/${u.id}/resend-verification`);
            toast.success(u.invitationPending ? tx("Invitation sent again") : tx("Verification link sent"), tx("A new link was emailed to {{v0}}. Earlier links no longer work.", { v0: u.email }));
        } catch (err) {
            toast.fromError(err, "Couldn't send the email");
        }
    });
    const filters = (setter) => (v) => {
        setter(v);
        setPage(1);
    };
    const statusChange = (u, next) =>
        setPending({
            user: u,
            changes: { status: next },
            title: `${STATUS_VERB[next]} ${u.fullName}?`,
            description:
                next === "active"
                    ? tx("They'll be able to sign in again (once their email is verified).")
                    : tx("They'll be signed out of every device immediately and can't sign in while {{v0}}. Their history is kept.", { v0: next }),
        });

    const columns = [
        {
            key: "user",
            header: tx("Account"),
            render: (u) => (
                <div className="flex min-w-0 items-center gap-3">
                    <Avatar src={u.avatarUrl} name={u.fullName} size="sm" />
                    <div className="min-w-0">
                        <p className="truncate font-medium text-fg">
                            {u.fullName} {u.id === me.id && <span className="text-xs font-normal text-fg-subtle">{tx("(you)")}</span>}
                        </p>
                        <p className="truncate text-xs text-fg-muted">{u.email}</p>
                    </div>
                </div>
            ),
        },
        {
            key: "role",
            header: tx("Role"),
            render: (u) =>
                u.manageable && assignable.length ? (
                    <Select
                        aria-label={tx("Role for {{v0}}", { v0: u.fullName })}
                        value={u.role}
                        onChange={(e) =>
                            setPending({
                                user: u,
                                changes: { role: e.target.value },
                                title: tx("Make {{v0}} {{v1}}?", { v0: u.fullName, v1: roleLabel(e.target.value).toLowerCase() }),
                                description: tx("They'll get the access of the {{v0}} role and be signed out so it takes effect.{{v1}}", { v0: roleLabel(e.target.value).toLowerCase(), v1: e.target.value !== "employee" ? " Individually granted permissions are removed." : "" }),
                            })
                        }
                        className="h-8 w-36 text-xs"
                        options={[...new Set([u.role, ...assignable])].map((r) => ({ value: r, label: roleLabel(r) }))}
                    />
                ) : (
                    <Badge tone={ROLE_TONE[u.role] ?? "neutral"}>{roleLabel(u.role)}</Badge>
                ),
        },
        {
            key: "status",
            header: tx("Status"),
            render: (u) => (
                <div className="flex flex-wrap gap-1">
                    <Badge tone={STATUS_TONE[u.status]}>{STATUS_LABEL[u.status] ?? u.status}</Badge>
                    <EmailBadge u={u} />
                    {u.twoFactorEnabled && (
                        <Badge icon={ShieldCheck} tone="accent">
                            {tx("2FA")}
                        </Badge>
                    )}
                </div>
            ),
        },
        { key: "lastLoginAt", header: tx("Last sign-in"), hideBelow: "md", render: (u) => <span className="text-fg-muted">{u.lastLoginAt ? fmt.relative(u.lastLoginAt) : tx("Never")}</span> },
        { key: "createdAt", header: tx("Created"), hideBelow: "lg", render: (u) => <span className="text-fg-muted">{fmt.date(u.createdAt)}</span> },
        {
            key: "actions",
            header: <span className="sr-only">{tx("Actions")}</span>,
            className: "text-right",
            render: (u) =>
                u.manageable && (
                    <div className="flex items-center justify-end gap-2">
                        {!u.emailVerified && u.status === "active" && (
                            <Button size="xs" variant="ghost" leftIcon={Send} onClick={() => resend.run(u)}>
                                {u.invitationPending ? tx("Resend invite") : tx("Resend link")}
                            </Button>
                        )}
                        <Select
                            aria-label={tx("Status for {{v0}}", { v0: u.fullName })}
                            value={u.status}
                            onChange={(e) => statusChange(u, e.target.value)}
                            className="h-8 w-32 text-xs"
                            options={(meta?.statuses ?? ["active", "suspended", "disabled"]).map((s) => ({ value: s, label: STATUS_LABEL[s] ?? s }))}
                        />
                    </div>
                ),
        },
    ];

    return (
        <div>
            <PageHeader
                title={tx("Accounts")}
                description={
                    can("users:manage-admins")
                        ? tx("Manage administrators, employees and customers. Every change is recorded in the audit log.")
                        : tx("Manage employees and customers. Every change is recorded in the audit log.")
                }
                actions={
                    invitable.length > 0 && (
                        <Button leftIcon={UserPlus} onClick={() => setInviting(true)}>
                            {tx("Invite")} {invitable.length === 1 ? roleLabel(invitable[0]).toLowerCase() : tx("staff")}
                        </Button>
                    )
                }
            />
            <Card>
                <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center">
                    <div className="flex-1">
                        <Input leftIcon={Search} value={search} onChange={(e) => filters(setSearch)(e.target.value)} placeholder={tx("Search by name, email or username")} aria-label={tx("Search accounts")} type="search" />
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Select aria-label={tx("Filter by role")} value={role} onChange={(e) => filters(setRole)(e.target.value)} className="w-36" options={[{ value: "all", label: tx("All roles") }, ...roles.map((r) => ({ value: r, label: roleLabel(r) }))]} />
                        <Select aria-label={tx("Filter by status")} value={status} onChange={(e) => filters(setStatus)(e.target.value)} className="w-36" options={[{ value: "all", label: tx("Any status") }, ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))]} />
                        <Select aria-label={tx("Filter by email verification")} value={verified} onChange={(e) => filters(setVerified)(e.target.value)} className="w-40" options={[{ value: "all", label: tx("Any email") }, { value: "true", label: tx("Verified") }, { value: "false", label: tx("Unverified") }]} />
                        <Select
                            aria-label={tx("Sort")}
                            value={sort}
                            onChange={(e) => filters(setSort)(e.target.value)}
                            className="w-44"
                            options={[
                                { value: "-createdAt", label: tx("Newest first") },
                                { value: "createdAt", label: tx("Oldest first") },
                                { value: "-lastLoginAt", label: tx("Recently active") },
                                { value: "email", label: tx("Email A–Z") },
                            ]}
                        />
                    </div>
                </div>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading ? (
                    <div className="space-y-2 p-5">
                        {Array.from({ length: 6 }, (_, i) => (
                            <div key={i} className="skeleton h-12" />
                        ))}
                    </div>
                ) : (
                    <>
                        <Table caption={tx("Accounts")} columns={columns} rows={data.items} loading={fetching} empty={<EmptyState compact icon={Users} title={tx("No accounts match")} description={tx("Try a different search or filter.")} />} />
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={tx("accounts")} />
                    </>
                )}
            </Card>
            <ConfirmDialog
                open={Boolean(pending)}
                onClose={() => {
                    setPending(null);
                    apply.reset();
                }}
                onConfirm={() => apply.run()}
                loading={apply.loading}
                tone={(pending?.changes.status && pending.changes.status !== "active") || pending?.changes.role === "admin" ? "danger" : "warning"}
                title={pending?.title}
                description={pending?.description}
                confirmLabel={tx("Confirm")}
            >
                {apply.error && <p className="mb-3 text-sm text-danger">{apply.error.message}</p>}
            </ConfirmDialog>
            <InviteDialog open={inviting} roles={invitable} onClose={() => setInviting(false)} />
        </div>
    );
}

/** Invite an employee (admins) or an admin/employee (super admin). The invitee sets their own password. */
function InviteDialog({ open, roles, onClose }) {
    const toast = useToast();
    const [v, setV] = useState({ firstName: "", lastName: "", email: "", role: "" });
    const role = v.role || roles[0] || "";
    const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
    const invite = useAction(async () => {
        await api.post("/admin/users", { ...v, role });
        if (role === "employee") toast.success(tx("Employee created"), tx("They sign in with their email and the starting password {{v0}}, then choose their own.", { v0: "Em12345678" }));
        else toast.success(tx("Invitation sent"), tx("{{v0}} must accept it — confirming their email and choosing a password — before signing in.", { v0: v.email }));
        setV({ firstName: "", lastName: "", email: "", role: "" });
        invalidate("/admin/users");
        onClose();
    });
    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={UserPlus}
            title={tx("Invite a staff member")}
            description={role === "employee" ? tx("They sign in with their email and the starting password {{v0}}. At the first sign-in they must choose their own password.", { v0: "Em12345678" }) : tx("They'll get an email to confirm their address and choose their own password. No password is ever sent by email.")}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button type="submit" form="invite-user" loading={invite.loading}>
                        {role === "employee" ? tx("Create employee") : tx("Send invitation")}
                    </Button>
                </>
            }
        >
            <form
                id="invite-user"
                noValidate
                onSubmit={(e) => {
                    e.preventDefault();
                    invite.run();
                }}
                className="grid gap-3 pb-2 sm:grid-cols-2"
            >
                {invite.error && !Object.keys(invite.fieldErrors).length && <p className="text-sm text-danger sm:col-span-2">{invite.error.message}</p>}
                <Field label={tx("First name")} error={invite.fieldErrors.firstName}>
                    <Input value={v.firstName} onChange={set("firstName")} autoComplete="off" />
                </Field>
                <Field label={tx("Last name")} error={invite.fieldErrors.lastName}>
                    <Input value={v.lastName} onChange={set("lastName")} autoComplete="off" />
                </Field>
                <Field label={tx("Email")} error={invite.fieldErrors.email} className="sm:col-span-2">
                    <Input type="email" value={v.email} onChange={set("email")} autoComplete="off" />
                </Field>
                <Field label={tx("Role")} className="sm:col-span-2" hint={role === "employee" ? tx("Choose their individual permissions under Employees & permissions after inviting.") : tx("Administrators manage employees and business operations.")}>
                    <Select value={role} onChange={set("role")} options={roles.map((r) => ({ value: r, label: roleLabel(r) }))} />
                </Field>
            </form>
        </Dialog>
    );
}

/* ─── Audit log ─────────────────────────────────────────────────────────────── */

const ACTION_FILTERS = translated([
    { value: "", label: "All actions" },
    { value: "auth.", label: "Authentication" },
    { value: "auth.login", label: "Sign-ins" },
    { value: "account.", label: "Account changes" },
    { value: "session.", label: "Sessions" },
    { value: "admin.", label: "Admin actions" },
]);

export function AdminAudit() {
    useDocumentTitle(tx("Audit log"));
    const fmt = useFormat();
    const [action, setAction] = useState("");
    const [success, setSuccess] = useState("all");
    const [page, setPage] = useState(1);
    const { data, error, loading, fetching, reload } = useApiQuery(`/admin/audit${qs({ action, success, page, limit: 20 })}`, { staleMs: 5_000 });

    const columns = [
        {
            key: "label",
            header: tx("Event"),
            render: (a) => (
                <div className="flex items-center gap-2.5">
                    {a.success ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-label={tx("Succeeded")} /> : <XCircle className="size-4 shrink-0 text-danger" aria-label={tx("Failed")} />}
                    <div className="min-w-0">
                        <p className="font-medium text-fg">{translateServer(a.label)}</p>
                        <p className="font-mono text-[11px] text-fg-subtle">{a.action}</p>
                    </div>
                </div>
            ),
        },
        { key: "user", header: tx("Account"), render: (a) => (a.user ? <span className="text-fg-muted">{a.user.email}</span> : <span className="text-fg-subtle">—</span>) },
        { key: "device", header: tx("Device / IP"), hideBelow: "md", render: (a) => <span className="text-fg-muted">{[a.device, a.ip].filter(Boolean).join(" · ") || "—"}</span> },
        { key: "createdAt", header: tx("When"), render: (a) => <time dateTime={a.createdAt} className="whitespace-nowrap text-fg-muted" title={fmt.dateTime(a.createdAt)}>{fmt.dateTime(a.createdAt)}</time> },
    ];

    return (
        <div>
            <PageHeader title={tx("Audit log")} description={tx("An append-only record of security-sensitive actions, kept for one year.")} />
            <Card>
                <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
                    <Select
                        aria-label={tx("Filter by action")}
                        value={action}
                        onChange={(e) => {
                            setAction(e.target.value);
                            setPage(1);
                        }}
                        className="sm:w-56"
                        options={ACTION_FILTERS}
                    />
                    <Segmented
                        label={tx("Result")}
                        value={success}
                        onChange={(v) => {
                            setSuccess(v);
                            setPage(1);
                        }}
                        options={[
                            { value: "all", label: tx("All") },
                            { value: "true", label: tx("Succeeded") },
                            { value: "false", label: tx("Failed") },
                        ]}
                    />
                </div>
                {error && !data ? (
                    <ErrorState error={error} onRetry={reload} />
                ) : loading ? (
                    <div className="space-y-2 p-5">
                        {Array.from({ length: 8 }, (_, i) => (
                            <div key={i} className="skeleton h-11" />
                        ))}
                    </div>
                ) : (
                    <>
                        <Table caption={tx("Audit log")} columns={columns} rows={data.items} loading={fetching} empty={<EmptyState compact icon={FileClock} title={tx("No events found")} />} />
                        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={setPage} label={tx("events")} />
                    </>
                )}
            </Card>
        </div>
    );
}

/* ─── System ────────────────────────────────────────────────────────────────── */

const SERVICE_LABELS = translated({ api: "API", database: "Database", email: "Email delivery", realtime: "Real-time updates", push: "Device push", storage: "File storage" });
const SERVICE_STATE = translated({
    operational: { tone: "success", label: "Operational" },
    development: { tone: "warning", label: "Development (console)" },
    not_configured: { tone: "neutral", label: "Not configured" },
    disabled: { tone: "neutral", label: "Disabled" },
});

export function AdminSystem() {
    useDocumentTitle(tx("System"));
    const { can } = useAuth();
    const fmt = useFormat();
    const { data, error, loading, reload } = useApiQuery("/health", { staleMs: 10_000 });
    const uptime = data ? `${Math.floor(data.uptimeSeconds / 86400)}d ${Math.floor((data.uptimeSeconds % 86400) / 3600)}h ${Math.floor((data.uptimeSeconds % 3600) / 60)}m` : "";
    return (
        <div>
            <PageHeader
                title={tx("System")}
                description={tx("Service health, configuration and enabled modules. Also available to uptime monitors at /api/health.")}
                actions={
                    <Button variant="secondary" size="sm" onClick={reload}>
                        {tx("Refresh")}
                    </Button>
                }
            />
            {error && !data ? (
                <Card>
                    <ErrorState error={error} onRetry={reload} />
                </Card>
            ) : (
                <div className="grid gap-6 lg:grid-cols-3">
                    <Card className="lg:col-span-2">
                        <CardHeader title={tx("Services")} icon={Activity} description={data && tx("Checked {{v0}} · uptime {{v1}}", { v0: fmt.relative(data.time), v1: uptime })} />
                        {loading ? (
                            <Skeleton className="m-5 h-48" />
                        ) : (
                            <ul className="divide-y divide-line">
                                {Object.entries(data.services).map(([k, v]) => {
                                    const st = k === "storage" ? { tone: "success", label: v } : SERVICE_STATE[v] ?? { tone: "danger", label: v };
                                    return (
                                        <li key={k} className="flex items-center justify-between px-5 py-3 text-sm">
                                            <span className="text-fg">{SERVICE_LABELS[k] ?? k}</span>
                                            <span className="flex items-center gap-2 text-fg-muted">
                                                <StatusDot tone={st.tone} pulse={st.tone === "success"} />
                                                {st.label}
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </Card>
                    <Card>
                        <CardHeader title={tx("Modules")} description={tx("Set with MODULES in .env")} />
                        <div className="flex flex-wrap gap-2 p-5">
                            {data?.modules.length ? data.modules.map((m) => <Badge key={m} tone="accent">{m}</Badge>) : <p className="text-sm text-fg-muted">{tx("Core only — no optional modules enabled.")}</p>}
                        </div>
                    </Card>
                    {can("system:backup") && <BackupsCard />}
                </div>
            )}
        </div>
    );
}
