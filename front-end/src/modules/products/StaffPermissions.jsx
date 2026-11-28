import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
    BarChart3,
    Boxes,
    Briefcase,
    ChevronDown,
    ClipboardList,
    History,
    KeyRound,
    Landmark,
    LifeBuoy,
    Package,
    PackageOpen,
    Receipt,
    Search,
    ShieldCheck,
    ShieldOff,
    ShoppingBag,
    ShoppingCart,
    Truck,
    UserCheck,
    UserPlus,
    Users,
    UserX,
} from "lucide-react";
import { api, qs } from "../../lib/api.js";
import { invalidate, useApiQuery, useDebounce, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { PageHeader } from "../../components/layout/AppShell.jsx";
import { Alert, Badge, Button, Card, CardHeader, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, Input, ProgressRing, SearchInput, Segmented, Select, SkeletonList, Switch, TechBackdrop } from "../../components/ui/index.js";
import { Avatar } from "../sales/CustomersListParts.jsx";
import { cn } from "../../lib/utils.js";
import { tx } from "../../i18n/tx.js";
import { ActivityTable } from "./tables.jsx";
import { ApplyTemplate, RoleTemplatesDialog, useRoleTemplates } from "./RoleTemplates.jsx";

/**
 * Employees & permissions (administrators). New employees start with every employee permission; each one
 * is then narrowed to what that person needs. Every permission is still checked on the server, and every
 * change is recorded (and asks for the administrator's password again).
 */

const GROUP_ICON = { products: Package, inventory: Boxes, partial: PackageOpen, whole: Package, selling: ShoppingCart, sales: ShoppingCart, customers: Users, suppliers: Truck, purchases: ShoppingBag, expenses: Receipt, reports: BarChart3, safekeeping: Landmark, orders: ClipboardList, support: LifeBuoy };
const GROUP_TONE = ["accent", "info", "purple", "success", "warning", "brand"];
const STARTING_PASSWORD = "Em12345678";

const statusOf = (e) => (e.status !== "active" ? "suspended" : e.invitationPending ? "invited" : !e.emailVerified ? "unverified" : e.mustChangePassword ? "new" : "active");
const STATUS = {
    active: { dot: "bg-success", label: () => tx("Active"), tone: "success" },
    new: { dot: "bg-info", label: () => tx("First sign-in pending"), tone: "info" },
    invited: { dot: "bg-accent", label: () => tx("Invited"), tone: "accent" },
    unverified: { dot: "bg-warning", label: () => tx("Unverified"), tone: "warning" },
    suspended: { dot: "bg-danger", label: () => tx("Suspended"), tone: "danger" },
};

/* ─── Page ───────────────────────────────────────────────────────────────────────────────────── */

export function StaffPermissionsPage() {
    useDocumentTitle(tx("Employees & permissions"));
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState("all");
    const debounced = useDebounce(search, 300);
    const [selected, setSelected] = useState(null);
    const [creating, setCreating] = useState(false);
    const [templatesOpen, setTemplatesOpen] = useState(false);
    const { data, error, loading, reload } = useApiQuery(`/staff/employees${qs({ search: debounced, role: "employee", status: filter === "suspended" ? "suspended" : filter === "active" ? "active" : "all", limit: 100 })}`, { staleMs: 10_000 });
    const { data: everyone } = useApiQuery(`/staff/employees${qs({ role: "employee", status: "all", limit: 100 })}`, { staleMs: 10_000 });
    const { data: catalog } = useApiQuery("/staff/catalog", { staleMs: 5 * 60_000 });
    const total = catalog ? catalog.groups.reduce((a, g) => a + g.permissions.length, 0) : 0;
    const all = everyone?.items ?? [];
    const counts = { total: all.length, active: all.filter((e) => statusOf(e) === "active").length, pending: all.filter((e) => ["new", "invited", "unverified"].includes(statusOf(e))).length, suspended: all.filter((e) => e.status !== "active").length };

    return (
        <div>
            <PageHeader
                eyebrow={tx("Administration")}
                title={tx("Employees & permissions")}
                description={tx("Grant each employee exactly what they need. Changes apply on their next action and are recorded.")}
                actions={
                    <>
                        <Button variant="secondary" leftIcon={Briefcase} onClick={() => setTemplatesOpen(true)} disabled={!catalog}>
                            {tx("Role templates")}
                        </Button>
                        <Button leftIcon={UserPlus} onClick={() => setCreating(true)}>
                            {tx("Add employee")}
                        </Button>
                    </>
                }
            />
            {catalog && <RoleTemplatesDialog open={templatesOpen} onClose={() => setTemplatesOpen(false)} groups={catalog.groups} />}

            {/* Team hero */}
            <section className="brand-panel tone-brand relative mb-6 overflow-hidden rounded-3xl bg-[linear-gradient(120deg,var(--brand-night),var(--brand-deeper)_50%,#1b1468)] p-6 shadow-card">
                <TechBackdrop />
                <div className="relative flex flex-wrap items-center gap-6">
                    <div className="min-w-0 flex-1 basis-72">
                        <p className="text-xs font-semibold tracking-wider text-(--brand-cyan) uppercase">{tx("Your team")}</p>
                        <p className="mt-1 text-3xl font-bold tracking-tight text-fg">{tx("{{v0}} employees", { v0: counts.total })}</p>
                        <p className="mt-1 max-w-xl text-sm text-fg-muted">{tx("New employees start with every employee permission. Open each one and switch off what they don't need — or apply a job role.")}</p>
                        <div className="mt-4 flex -space-x-2">
                            {all.slice(0, 8).map((e) => (
                                <Avatar key={e.id} name={e.fullName} className="size-9 rounded-full text-[11px] ring-2 ring-[var(--brand-deeper)]" />
                            ))}
                            {all.length > 8 && <span className="grid size-9 place-items-center rounded-full bg-white/15 text-xs font-semibold text-fg ring-2 ring-[var(--brand-deeper)]">+{all.length - 8}</span>}
                        </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                        {[
                            [UserCheck, tx("Active"), counts.active, "text-[#5eead4]"],
                            [KeyRound, tx("Not signed in yet"), counts.pending, "text-(--brand-cyan)"],
                            [UserX, tx("Suspended"), counts.suspended, "text-[#fda4af]"],
                        ].map(([Icon, label, n, c]) => (
                            <div key={label} className="min-w-[6.5rem] rounded-2xl bg-white/[0.06] p-3 ring-1 ring-white/10">
                                <Icon className={cn("size-4", c)} aria-hidden />
                                <p className="mt-1.5 text-2xl font-bold text-fg tabular">{n}</p>
                                <p className="text-[11px] text-fg-muted">{label}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
                {/* Employee list */}
                <Card className="h-fit overflow-hidden lg:sticky lg:top-20">
                    <div className="space-y-3 border-b border-line p-3">
                        <SearchInput value={search} onChange={setSearch} placeholder={tx("Find an employee…")} />
                        <Segmented
                            size="sm"
                            label={tx("Show")}
                            value={filter}
                            onChange={setFilter}
                            className="w-full"
                            options={[
                                { value: "all", label: tx("All") },
                                { value: "active", label: tx("Active") },
                                { value: "suspended", label: tx("Suspended") },
                            ]}
                        />
                    </div>
                    {error && !data ? (
                        <ErrorState compact error={error} onRetry={reload} />
                    ) : loading && !data ? (
                        <SkeletonList rows={5} className="p-4" />
                    ) : !data.items.length ? (
                        <EmptyState compact icon={Users} title={tx("No employees")} description={tx("Add an employee to get started.")} />
                    ) : (
                        <ul className="max-h-[62vh] space-y-1 overflow-y-auto p-2">
                            {data.items.map((e, i) => {
                                const st = STATUS[statusOf(e)];
                                const pct = total ? Math.round((e.permissions.length / total) * 100) : 0;
                                const on = selected === e.id;
                                return (
                                    <motion.li key={e.id} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(i * 0.025, 0.3) }}>
                                        <button
                                            type="button"
                                            onClick={() => setSelected(e.id)}
                                            aria-current={on}
                                            className={cn("group relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition", on ? "bg-[linear-gradient(100deg,color-mix(in_oklch,var(--brand-blue)_14%,transparent),color-mix(in_oklch,var(--brand-violet)_10%,transparent))] ring-1 ring-accent/30" : "hover:bg-surface-2")}
                                        >
                                            {on && <span className="absolute inset-y-2 left-0 w-1 rounded-full bg-[linear-gradient(180deg,var(--brand-cyan),var(--brand-violet))]" aria-hidden />}
                                            <span className="relative">
                                                <Avatar name={e.fullName} className="size-10 rounded-xl text-xs" />
                                                <span className={cn("absolute -right-0.5 -bottom-0.5 size-3 rounded-full ring-2 ring-surface", st.dot)} title={st.label()} />
                                            </span>
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-sm font-semibold text-fg">{e.fullName}</span>
                                                <span className="block truncate text-xs text-fg-muted">{e.email}</span>
                                                <span className="mt-1.5 flex items-center gap-2">
                                                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
                                                        <span className="block h-full rounded-full bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue))]" style={{ width: `${pct}%` }} />
                                                    </span>
                                                    <span className="text-[10px] font-semibold text-fg-subtle tabular">
                                                        {e.permissions.length}/{total}
                                                    </span>
                                                </span>
                                            </span>
                                        </button>
                                    </motion.li>
                                );
                            })}
                        </ul>
                    )}
                </Card>

                {selected && catalog ? (
                    <EmployeePermissions key={selected} id={selected} groups={catalog.groups} total={total} onChanged={reload} />
                ) : (
                    <Card className="grid min-h-80 place-items-center">
                        <EmptyState icon={ShieldCheck} title={tx("Select an employee")} description={tx("Choose an employee to view and change their permissions.")} />
                    </Card>
                )}
            </div>
            <CreateEmployeeDialog
                open={creating}
                onClose={() => setCreating(false)}
                total={total}
                onCreated={(e) => {
                    reload();
                    invalidate("/staff/employees");
                    setSelected(e.id);
                }}
            />
        </div>
    );
}

function EmployeePermissions({ id, groups, total, onChanged }) {
    const { data, error, reload } = useApiQuery(`/staff/employees/${id}`);
    const e = data?.employee;
    if (error && !data) return <ErrorState error={error} onRetry={reload} />;
    if (!e) return <SkeletonList rows={6} />;
    // Re-key on the saved permission set so the editor resets after every save or reload.
    return <PermissionEditor key={`${e.id}:${e.status}:${e.permissions.join(",")}`} e={e} groups={groups} total={total} reload={reload} onChanged={onChanged} />;
}

/* ─── Editor ─────────────────────────────────────────────────────────────────────────────────── */

function PermissionEditor({ e, groups, total, reload, onChanged }) {
    const toast = useToast();
    const fmt = useFormat();
    const { user } = useAuth();
    const id = e.id;
    const [granted, setGranted] = useState(() => new Set(e.permissions));
    const [appliedTemplate, setAppliedTemplate] = useState(null);
    const [saving, setSaving] = useState(false);
    const [statusBusy, setStatusBusy] = useState(false);
    const [suspendOpen, setSuspendOpen] = useState(false);
    const [resetOpen, setResetOpen] = useState(false);
    const [filter, setFilter] = useState("");
    const [closed, setClosed] = useState(() => new Set());
    const self = e.id === user.id;
    const added = [...granted].filter((p) => !e.permissions.includes(p));
    const removed = e.permissions.filter((p) => !granted.has(p));
    const dirty = added.length > 0 || removed.length > 0;
    const st = STATUS[statusOf(e)];
    const q = filter.trim().toLowerCase();
    const visibleGroups = useMemo(
        () => groups.map((g) => ({ ...g, permissions: q ? g.permissions.filter((p) => `${tx(p.label)} ${tx(p.description ?? "")} ${p.id}`.toLowerCase().includes(q)) : g.permissions })).filter((g) => g.permissions.length),
        [groups, q]
    );
    const allIds = groups.flatMap((g) => g.permissions.map((p) => p.id));

    const toggle = (p, on) =>
        setGranted((s) => {
            const next = new Set(s);
            on ? next.add(p) : next.delete(p);
            return next;
        });
    const setMany = (ids, on) =>
        setGranted((s) => {
            const next = new Set(s);
            ids.forEach((p) => (on ? next.add(p) : next.delete(p)));
            return next;
        });

    const save = async () => {
        setSaving(true);
        try {
            const res = await api.put(`/staff/employees/${id}/permissions`, { permissions: [...granted], ...(appliedTemplate ? { template: appliedTemplate } : {}) });
            toast.success(tx("Permissions saved"), tx("{{v0}} granted · {{v1}} revoked", { v0: res.granted.length, v1: res.revoked.length }));
            invalidate(`/staff/employees`);
            reload();
            onChanged();
        } catch (err) {
            toast.fromError(err, "Couldn't save permissions");
        } finally {
            setSaving(false);
        }
    };
    const setStatus = async (status) => {
        setStatusBusy(true);
        try {
            await api.patch(`/admin/users/${id}`, { status });
            toast.success(status === "active" ? tx("Employee reactivated") : tx("Employee suspended"));
            reload();
            onChanged();
            setSuspendOpen(false);
        } catch (err) {
            toast.fromError(err, "Couldn't change the account status");
        } finally {
            setStatusBusy(false);
        }
    };
    const resendInvite = async () => {
        setStatusBusy(true);
        try {
            await api.post(`/admin/users/${id}/resend-verification`);
            toast.success(tx("Email sent"), tx("A new link was emailed to {{v0}}. Earlier links no longer work.", { v0: e.email }));
        } catch (err) {
            toast.fromError(err, "Couldn't send the email");
        } finally {
            setStatusBusy(false);
        }
    };
    const resetPassword = async () => {
        setStatusBusy(true);
        try {
            await api.post(`/staff/employees/${e.id}/reset-password`);
            toast.success(tx("Password reset"), tx("They sign in with the starting password {{v0}} and choose a new one.", { v0: STARTING_PASSWORD }));
            setResetOpen(false);
            reload();
        } catch (err) {
            toast.fromError(err, err.message);
        } finally {
            setStatusBusy(false);
        }
    };

    return (
        <div className="space-y-5 pb-24">
            {/* Profile header */}
            <Card className="relative overflow-hidden">
                <span className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--brand-cyan),var(--brand-blue),var(--brand-violet))]" aria-hidden />
                <div className="flex flex-wrap items-center gap-5 p-5">
                    <Avatar name={e.fullName} className="size-16 rounded-2xl text-lg" />
                    <div className="min-w-0 flex-1 basis-56">
                        <p className="flex flex-wrap items-center gap-2">
                            <span className="text-xl font-semibold text-fg">{e.fullName}</span>
                            <Badge tone={st.tone}>{st.label()}</Badge>
                        </p>
                        <p className="text-sm text-fg-muted">{e.email}</p>
                        <p className="mt-1 text-xs text-fg-subtle">{tx("Last sign-in {{v0}} · added {{v1}}", { v0: e.lastLoginAt ? fmt.relative(e.lastLoginAt) : tx("never"), v1: fmt.date(e.createdAt) })}</p>
                        {!self && (
                            <div className="mt-3 flex flex-wrap gap-2">
                                {e.status === "active" && (
                                    <Button variant="secondary" size="sm" leftIcon={KeyRound} onClick={() => setResetOpen(true)}>
                                        {tx("Reset password")}
                                    </Button>
                                )}
                                {e.status === "active" ? (
                                    <Button variant="danger-soft" size="sm" leftIcon={ShieldOff} onClick={() => setSuspendOpen(true)}>
                                        {tx("Suspend")}
                                    </Button>
                                ) : (
                                    <Button variant="secondary" size="sm" leftIcon={UserCheck} loading={statusBusy} onClick={() => setStatus("active")}>
                                        {tx("Reactivate")}
                                    </Button>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="tone-brand flex flex-col items-center">
                        <ProgressRing value={total ? (granted.size / total) * 100 : 0} size={104} stroke={9}>
                            <div>
                                <p className="text-lg font-bold text-fg tabular">
                                    {granted.size}
                                    <span className="text-xs font-medium text-fg-subtle">/{total}</span>
                                </p>
                                <p className="text-[10px] font-semibold tracking-wide text-fg-muted uppercase">{tx("Allowed")}</p>
                            </div>
                        </ProgressRing>
                    </div>
                </div>
            </Card>

            {e.status !== "active" && <Alert tone="danger" title={e.status === "disabled" ? tx("Disabled") : tx("Suspended")}>{tx("This employee is signed out everywhere and can't perform any operation.")}</Alert>}
            {e.status === "active" && !e.emailVerified && (
                <Alert
                    tone="warning"
                    title={e.invitationPending ? tx("Invitation not accepted yet") : tx("Email not verified")}
                    action={
                        <Button size="sm" variant="secondary" loading={statusBusy} onClick={resendInvite}>
                            {e.invitationPending ? tx("Resend invitation") : tx("Resend link")}
                        </Button>
                    }
                >
                    {tx("They can't sign in until they confirm their email address. You can already set their permissions.")}
                </Alert>
            )}
            {e.status === "active" && e.mustChangePassword && <Alert tone="info">{tx("Still using the starting password {{v0}} — they choose their own at the next sign-in.", { v0: STARTING_PASSWORD })}</Alert>}
            {self && <Alert tone="info">{tx("You can't change your own permissions.")}</Alert>}

            {!self && (
                <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
                    <ApplyTemplate
                        current={granted}
                        onApply={(t) => {
                            setGranted(new Set(t.permissions));
                            setAppliedTemplate(t.name);
                        }}
                    />
                    <div className="flex flex-row gap-2 rounded-2xl border border-line bg-surface-2/50 p-4 lg:flex-col lg:justify-center">
                        <Button size="sm" variant="secondary" onClick={() => (setGranted(new Set(allIds)), setAppliedTemplate(null))}>
                            {tx("Allow everything")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => (setGranted(new Set()), setAppliedTemplate(null))}>
                            {tx("Remove everything")}
                        </Button>
                    </div>
                </div>
            )}

            <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
                <Input value={filter} onChange={(ev) => setFilter(ev.target.value)} placeholder={tx("Search permissions… (e.g. delete, price, wallet)")} className="ps-9" aria-label={tx("Search permissions")} />
            </div>

            {/* Permission groups */}
            <div className="space-y-3">
                {visibleGroups.map((g, gi) => {
                    const Icon = GROUP_ICON[g.id] ?? ShieldCheck;
                    const tone = GROUP_TONE[gi % GROUP_TONE.length];
                    const ids = g.permissions.map((p) => p.id);
                    const on = ids.filter((p) => granted.has(p)).length;
                    const open = !closed.has(g.id) || Boolean(q);
                    return (
                        <Card key={g.id} className={cn(`tone-${tone}`, "overflow-hidden")}>
                            <div className="flex items-center gap-3 px-4 py-3">
                                <button
                                    type="button"
                                    onClick={() => setClosed((s) => { const n = new Set(s); n.has(g.id) ? n.delete(g.id) : n.add(g.id); return n; })}
                                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                                    aria-expanded={open}
                                >
                                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,var(--tone),var(--tone-2))] text-white shadow-[0_6px_14px_-8px_var(--tone-2)]">
                                        <Icon className="size-5" aria-hidden />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block font-semibold text-fg">{tx(g.label)}</span>
                                        <span className="mt-1 flex items-center gap-2">
                                            <span className="h-1.5 w-28 overflow-hidden rounded-full bg-surface-3">
                                                <motion.span className="block h-full rounded-full bg-[linear-gradient(90deg,var(--tone),var(--tone-2))]" animate={{ width: `${(on / ids.length) * 100}%` }} transition={{ duration: 0.35 }} />
                                            </span>
                                            <span className="text-xs text-fg-muted tabular">{tx("{{v0}} of {{v1}} allowed", { v0: on, v1: ids.length })}</span>
                                        </span>
                                    </span>
                                    <ChevronDown className={cn("size-4 text-fg-subtle transition-transform", open && "rotate-180")} aria-hidden />
                                </button>
                                {!self && <Switch size="sm" checked={on === ids.length} onChange={(v) => setMany(ids, v)} label={tx("Allow all in {{v0}}", { v0: tx(g.label) })} />}
                            </div>
                            <AnimatePresence initial={false}>
                                {open && (
                                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }} className="overflow-hidden">
                                        <div className="grid gap-2 border-t border-line p-3 sm:grid-cols-2">
                                            {g.permissions.map((p) => {
                                                const isOn = granted.has(p.id);
                                                const changed = isOn !== e.permissions.includes(p.id);
                                                return (
                                                    <label
                                                        key={p.id}
                                                        className={cn(
                                                            "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition",
                                                            isOn ? "border-[color-mix(in_oklch,var(--tone)_45%,transparent)] bg-[color-mix(in_oklch,var(--tone)_8%,var(--surface))]" : "border-line bg-surface hover:border-line-strong",
                                                            self && "cursor-default opacity-70"
                                                        )}
                                                    >
                                                        <span className="min-w-0 flex-1">
                                                            <span className="flex items-center gap-1.5 text-sm font-medium text-fg">
                                                                {tx(p.label)}
                                                                {changed && <span className={cn("size-1.5 rounded-full", isOn ? "bg-success" : "bg-danger")} title={isOn ? tx("Will be granted") : tx("Will be removed")} />}
                                                            </span>
                                                            {p.description && <span className="mt-0.5 block text-xs text-fg-muted">{tx(p.description)}</span>}
                                                        </span>
                                                        <Switch size="sm" checked={isOn} onChange={(v) => toggle(p.id, v)} disabled={self} label={tx(p.label)} />
                                                    </label>
                                                );
                                            })}
                                        </div>
                                    </motion.div>
                                )}
                            </AnimatePresence>
                        </Card>
                    );
                })}
                {!visibleGroups.length && <EmptyState compact icon={Search} title={tx("No permission matches “{{v0}}”", { v0: filter })} />}
            </div>

            <Card>
                <CardHeader icon={History} title={tx("Permission history")} />
                <ActivityTable path={`/staff/employees/${id}/permission-history`} showProduct={false} />
            </Card>

            {/* Save bar */}
            <AnimatePresence>
                {dirty && !self && (
                    <motion.div initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }} className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 lg:ps-[280px] print:hidden">
                        <div className="flex w-full max-w-2xl flex-wrap items-center gap-3 rounded-2xl border border-line bg-elevated/95 px-4 py-3 shadow-pop backdrop-blur-md">
                            <span className="min-w-0 flex-1 text-sm">
                                <span className="font-semibold text-fg">{tx("Unsaved changes for {{v0}}", { v0: e.fullName })}</span>
                                <span className="block text-xs text-fg-muted">
                                    <span className="text-success">+{added.length}</span> {tx("granted")} · <span className="text-danger">−{removed.length}</span> {tx("removed")}
                                    {appliedTemplate && ` · ${tx("job role: {{v0}}", { v0: appliedTemplate })}`}
                                </span>
                            </span>
                            <Button variant="secondary" size="sm" disabled={saving} onClick={() => (setGranted(new Set(e.permissions)), setAppliedTemplate(null))}>
                                {tx("Discard")}
                            </Button>
                            <Button size="sm" loading={saving} onClick={save}>
                                {tx("Save permissions")}
                            </Button>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            <ConfirmDialog open={resetOpen} onClose={() => setResetOpen(false)} onConfirm={resetPassword} loading={statusBusy} title={tx("Reset {{v0}}'s password?", { v0: e.fullName })} description={tx("Their password goes back to {{v0}} and they are signed out everywhere. At the next sign-in they must choose a new one.", { v0: STARTING_PASSWORD })} confirmLabel={tx("Reset password")} />
            <ConfirmDialog open={suspendOpen} onClose={() => setSuspendOpen(false)} onConfirm={() => setStatus("suspended")} loading={statusBusy} title={tx("Suspend {{v0}}?", { v0: e.fullName })} description={tx("They'll be signed out on every device and blocked from all operations until reactivated. Their history is kept.")} confirmLabel={tx("Suspend")} />
        </div>
    );
}

/* ─── Add employee ───────────────────────────────────────────────────────────────────────────── */

function CreateEmployeeDialog({ open, onClose, onCreated, total }) {
    const toast = useToast();
    const { data: templates } = useRoleTemplates();
    const [v, setV] = useState({ firstName: "", lastName: "", email: "" });
    const [start, setStart] = useState("all"); // all | template | none
    const [templateId, setTemplateId] = useState("");
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const set = (k) => (ev) => setV((s) => ({ ...s, [k]: ev.target.value }));
    const template = templates?.items.find((t) => t.id === templateId);
    const submit = async (ev) => {
        ev.preventDefault();
        setBusy(true);
        setErrors({});
        try {
            // Leaving permissions out gives every employee permission (the default).
            const body = { ...v, ...(start === "none" ? { permissions: [] } : start === "template" && template ? { permissions: template.permissions } : {}) };
            const res = await api.post("/staff/employees", body);
            toast.success(tx("Employee created"), tx("They sign in with their email and the starting password {{v0}}, then choose their own.", { v0: STARTING_PASSWORD }));
            setV({ firstName: "", lastName: "", email: "" });
            setStart("all");
            setTemplateId("");
            onClose();
            onCreated(res.employee);
        } catch (err) {
            setErrors(err.fields ?? {});
            if (!Object.keys(err.fields ?? {}).length) toast.fromError(err, "Couldn't create the employee");
        } finally {
            setBusy(false);
        }
    };
    return (
        <Dialog
            open={open}
            onClose={onClose}
            icon={UserPlus}
            title={tx("Add an employee")}
            description={tx("They sign in with their email and the starting password {{v0}}. At the first sign-in they must choose their own password.", { v0: STARTING_PASSWORD })}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {tx("Cancel")}
                    </Button>
                    <Button type="submit" form="new-employee" loading={busy} disabled={start === "template" && !template}>
                        {tx("Create employee")}
                    </Button>
                </>
            }
        >
            <form id="new-employee" onSubmit={submit} className="space-y-4 pb-2" noValidate>
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={tx("First name")} error={errors.firstName}>
                        <Input value={v.firstName} onChange={set("firstName")} autoComplete="off" />
                    </Field>
                    <Field label={tx("Last name")} error={errors.lastName}>
                        <Input value={v.lastName} onChange={set("lastName")} autoComplete="off" />
                    </Field>
                    <Field label={tx("Email")} error={errors.email} className="sm:col-span-2">
                        <Input type="email" value={v.email} onChange={set("email")} autoComplete="off" />
                    </Field>
                </div>
                <fieldset className="space-y-2">
                    <legend className="mb-2 text-sm font-semibold text-fg">{tx("Starts with")}</legend>
                    {[
                        ["all", tx("Every employee permission (default)"), tx("All {{v0}} permissions an employee can have. Switch off what they don't need afterwards.", { v0: total })],
                        ["template", tx("A job role"), tx("Only the permissions of a role template (Salesperson, Accountant…).")],
                        ["none", tx("Nothing yet"), tx("No permissions until you grant them.")],
                    ].map(([val, label, hint]) => (
                        <label key={val} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition", start === val ? "border-accent/50 bg-accent-soft/40" : "border-line hover:border-line-strong")}>
                            <input type="radio" name="start" value={val} checked={start === val} onChange={() => setStart(val)} className="mt-1 size-4 accent-[var(--accent)]" />
                            <span>
                                <span className="block text-sm font-medium text-fg">{label}</span>
                                <span className="block text-xs text-fg-muted">{hint}</span>
                            </span>
                        </label>
                    ))}
                    {start === "template" && (
                        <Select value={templateId} onChange={(ev) => setTemplateId(ev.target.value)} aria-label={tx("Job role")} options={[{ value: "", label: tx("Choose a role template…") }, ...(templates?.items ?? []).map((t) => ({ value: t.id, label: `${t.name} · ${tx("{{v0}} permissions", { v0: t.permissions.length })}` }))]} />
                    )}
                </fieldset>
            </form>
        </Dialog>
    );
}
