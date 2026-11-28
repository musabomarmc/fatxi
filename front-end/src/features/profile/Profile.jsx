import { useEffect, useId, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion } from "motion/react";
import {
    BadgeCheck,
    Briefcase,
    Calendar,
    Camera,
    Clock,
    Eye,
    Globe,
    KeyRound,
    Link2,
    Mail,
    MailWarning,
    MapPin,
    Phone,
    ShieldCheck,
    ShieldOff,
    Trash2,
    Upload,
    UserRound,
} from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useAction, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat, usePreferences } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Avatar, Badge, Button, Card, CardBody, CardFooter, CardHeader, ConfirmDialog, Field, Input, Tabs, TabPanel, Textarea } from "../../components/ui/index.js";
import { ActivityLog, SessionsList } from "../settings/shared.jsx";
import { cn } from "../../lib/utils.js";
import { tx, translated } from "../../i18n/tx.js";


const TABS = translated([
    { value: "overview", label: "Overview", icon: UserRound },
    { value: "edit", label: "Edit profile", icon: Briefcase },
    { value: "activity", label: "Activity", icon: Clock },
]);

export default function Profile() {
    useDocumentTitle(tx("Profile"));
    const { user } = useAuth();
    const fmt = useFormat();
    const [params, setParams] = useSearchParams();
    const tab = TABS.some((t) => t.value === params.get("tab")) ? params.get("tab") : "overview";
    const idBase = useId();

    return (
        <div className="space-y-6">
            <Card className="overflow-hidden">
                <div className="h-28 bg-gradient-to-br from-accent-soft via-surface-2 to-surface-2 sm:h-36" aria-hidden />
                <div className="px-5 pb-5 sm:px-8">
                    <div className="-mt-12 flex flex-col gap-4 sm:-mt-14 sm:flex-row sm:items-end sm:justify-between">
                        <AvatarEditor />
                        <div className="flex flex-wrap gap-2 sm:pb-1">
                            {tab !== "edit" && (
                                <Button size="sm" onClick={() => setParams({ tab: "edit" })}>
                                    {tx("Edit profile")}
                                </Button>
                            )}
                            <Button size="sm" variant="secondary" to="/settings/account">
                                {tx("Account settings")}
                            </Button>
                        </div>
                    </div>
                    <div className="mt-4">
                        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight text-fg">
                            {user.fullName}
                            {user.emailVerified && <BadgeCheck className="size-5 text-accent" aria-label={tx("Verified email")} />}
                        </h1>
                        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg-muted">
                            {user.username && <span>@{user.username}</span>}
                            <Badge tone="accent" className="capitalize">
                                {user.role}
                            </Badge>
                            <Badge tone={user.status === "active" ? "success" : "danger"} className="capitalize">
                                {user.status}
                            </Badge>
                        </p>
                        {user.bio && <p className="mt-3 max-w-2xl text-sm leading-relaxed text-fg">{user.bio}</p>}
                    </div>
                </div>
                <Tabs items={TABS} value={tab} onChange={(v) => setParams(v === "overview" ? {} : { tab: v })} idBase={idBase} label={tx("Profile sections")} className="px-3 sm:px-6" />
            </Card>

            <TabPanel idBase={idBase} value={tab}>
                {tab === "overview" && (
                    <div className="grid gap-6 lg:grid-cols-3">
                        <div className="space-y-6 lg:col-span-2">
                            <Card>
                                <CardHeader title={tx("About")} />
                                <CardBody>
                                    <dl className="grid gap-4 sm:grid-cols-2">
                                        <Info icon={Mail} label={tx("Email")}>
                                            <span className="flex flex-wrap items-center gap-2">
                                                {user.email}
                                                {user.emailVerified ? (
                                                    <Badge tone="success">{tx("Verified")}</Badge>
                                                ) : (
                                                    <Badge tone="warning" icon={MailWarning}>
                                                        {tx("Unverified")}
                                                    </Badge>
                                                )}
                                            </span>
                                        </Info>
                                        <Info icon={Phone} label={tx("Phone")}>
                                            {user.phone || <Empty />}
                                        </Info>
                                        <Info icon={MapPin} label={tx("Location")}>
                                            {user.location || <Empty />}
                                        </Info>
                                        <Info icon={Link2} label={tx("Website")}>
                                            {user.website ? (
                                                <a href={user.website} target="_blank" rel="noopener noreferrer nofollow" className="text-accent-ink hover:underline">
                                                    {user.website.replace(/^https?:\/\//, "")}
                                                </a>
                                            ) : (
                                                <Empty />
                                            )}
                                        </Info>
                                        <Info icon={Calendar} label={tx("Member since")}>
                                            {fmt.date(user.createdAt)}
                                        </Info>
                                        <Info icon={Clock} label={tx("Last sign-in")}>
                                            {user.lastLoginAt ? fmt.dateTime(user.lastLoginAt) : <Empty />}
                                        </Info>
                                    </dl>
                                </CardBody>
                            </Card>
                            <Card>
                                <CardHeader
                                    title={tx("Active devices")}
                                    description={tx("Where you're signed in right now")}
                                    action={
                                        <Link to="/settings/security" className="text-sm font-medium text-accent-ink hover:underline">
                                            {tx("Manage")}
                                        </Link>
                                    }
                                />
                                <CardBody>
                                    <SessionsList limit={3} />
                                </CardBody>
                            </Card>
                        </div>
                        <div className="space-y-6">
                            <Card>
                                <CardHeader title={tx("Security")} />
                                <CardBody className="space-y-3">
                                    <SecurityLine ok={user.twoFactorEnabled} icon={user.twoFactorEnabled ? ShieldCheck : ShieldOff} label={tx("Two-factor authentication")} value={user.twoFactorEnabled ? "On" : "Off"} />
                                    <SecurityLine ok={user.emailVerified} icon={Mail} label={tx("Email")} value={user.emailVerified ? "Verified" : "Unverified"} />
                                    <SecurityLine
                                        ok={user.passwordSet}
                                        icon={KeyRound}
                                        label={tx("Password")}
                                        value={user.passwordSet ? (user.passwordChangedAt ? `Changed ${fmt.relative(user.passwordChangedAt)}` : "Set") : "Not set (Google sign-in)"}
                                    />
                                    <Button variant="secondary" size="sm" fullWidth to="/settings/security" className="mt-2">
                                        {tx("Security settings")}
                                    </Button>
                                </CardBody>
                            </Card>
                            <PrivacySummary />
                        </div>
                    </div>
                )}
                {tab === "edit" && <EditProfile onDone={() => setParams({})} />}
                {tab === "activity" && (
                    <Card>
                        <CardHeader title={tx("Account activity")} description={tx("Sign-ins and changes to your account over the last year")} />
                        <ActivityLog />
                    </Card>
                )}
            </TabPanel>
        </div>
    );
}

const Empty = () => <span className="text-fg-subtle">{tx("Not set")}</span>;

function Info({ icon: Icon, label, children }) {
    return (
        <div className="flex gap-3">
            <Icon className="mt-0.5 size-4 shrink-0 text-fg-subtle" aria-hidden />
            <div className="min-w-0">
                <dt className="text-xs font-medium text-fg-subtle">{label}</dt>
                <dd className="mt-0.5 text-sm break-words text-fg">{children}</dd>
            </div>
        </div>
    );
}

function SecurityLine({ ok, icon: Icon, label, value }) {
    return (
        <div className="flex items-center gap-3">
            <span className={cn("grid size-8 place-items-center rounded-lg", ok ? "bg-success-soft text-success" : "bg-warning-soft text-warning")}>
                <Icon className="size-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
                <p className="text-sm text-fg">{label}</p>
                <p className="text-xs text-fg-muted">{value}</p>
            </div>
        </div>
    );
}

function PrivacySummary() {
    const { prefs } = usePreferences();
    const p = prefs.privacy;
    return (
        <Card>
            <CardHeader title={tx("Privacy")} />
            <CardBody className="space-y-2 text-sm">
                <p className="flex items-center gap-2 text-fg">
                    <Eye className="size-4 text-fg-subtle" aria-hidden />
                    {tx("Profile visible to")} <strong className="font-medium">{{ public: "everyone", members: "members", private: "only you" }[p.profileVisibility]}</strong>
                </p>
                <p className="flex items-center gap-2 text-fg">
                    <Mail className="size-4 text-fg-subtle" aria-hidden />
                    {tx("Email")} {p.showEmail ? tx("shown") : tx("hidden")} {tx("on profile")}
                </p>
                <p className="flex items-center gap-2 text-fg">
                    <Globe className="size-4 text-fg-subtle" aria-hidden />
                    {tx("Activity status")} {p.activityStatus ? tx("on") : tx("off")}
                </p>
                <Button variant="link" to="/settings/privacy" className="mt-1">
                    {tx("Privacy settings")}
                </Button>
            </CardBody>
        </Card>
    );
}

/** Avatar with upload (re-encoded to WebP server-side, metadata stripped) and remove. */
function AvatarEditor() {
    const { user, setUser } = useAuth();
    const toast = useToast();
    const input = useRef(null);
    const [preview, setPreview] = useState(null);
    const [confirm, setConfirm] = useState(false);

    useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

    const upload = useAction(async (file) => {
        try {
            // Instant client-side checks; the server re-validates and re-encodes every image regardless.
            if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("Choose a PNG, JPEG, WebP or GIF image.");
            if (file.size > 5 * 1024 * 1024) throw new Error(tx("Images must be 5 MB or smaller."));
            setPreview(URL.createObjectURL(file));
            const body = new FormData();
            body.append("file", file);
            const d = await api.post("/me/avatar", body);
            setUser(d.user);
            invalidate("/me/overview");
            toast.success(tx("Profile picture updated"));
        } catch (err) {
            toast.fromError(err, "Upload failed");
        } finally {
            setPreview(null);
        }
    });
    const remove = useAction(async () => {
        const d = await api.del("/me/avatar");
        setUser(d.user);
        setConfirm(false);
        toast.success(tx("Profile picture removed"));
    });

    return (
        <div className="flex items-end gap-3">
            <div className="group relative">
                <Avatar src={upload.loading ? preview : user.avatarUrl} name={user.fullName} size="2xl" ring className="shadow-pop" />
                <button
                    type="button"
                    onClick={() => input.current?.click()}
                    className="absolute inset-0 grid place-items-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label={tx("Change profile picture")}
                >
                    {upload.loading ? <motion.span className="size-6 rounded-full border-2 border-white/40 border-t-white" animate={{ rotate: 360 }} transition={{ duration: 0.8, repeat: Infinity, ease: "linear" }} /> : <Camera className="size-6" />}
                </button>
                <input
                    ref={input}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="sr-only"
                    tabIndex={-1}
                    onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (f) upload.run(f);
                    }}
                />
            </div>
            <div className="mb-1 hidden gap-1 sm:flex">
                <Button size="xs" variant="secondary" leftIcon={Upload} onClick={() => input.current?.click()} loading={upload.loading}>
                    {tx("Upload")}
                </Button>
                {user.avatarUrl && (
                    <Button size="xs" variant="ghost" leftIcon={Trash2} onClick={() => setConfirm(true)}>
                        {tx("Remove")}
                    </Button>
                )}
            </div>
            <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => remove.run()} loading={remove.loading} title={tx("Remove profile picture?")} description={tx("Your initials will be shown instead.")} confirmLabel={tx("Remove")} />
        </div>
    );
}

function EditProfile({ onDone }) {
    const { user, setUser } = useAuth();
    const toast = useToast();
    const initial = {
        firstName: user.firstName,
        lastName: user.lastName,
        username: user.username ?? "",
        bio: user.bio,
        phone: user.phone,
        location: user.location,
        website: user.website,
    };
    const [form, setForm] = useState(initial);
    const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? e.target.value : e }));
    const dirty = JSON.stringify(form) !== JSON.stringify(initial);

    const save = useAction(async () => {
        const d = await api.patch("/me/profile", form);
        setUser(d.user);
        toast.success(tx("Profile updated"));
        onDone();
    });
    const err = save.fieldErrors;

    return (
        <form
            noValidate
            onSubmit={(e) => {
                e.preventDefault();
                save.run();
            }}
        >
            <Card>
                <CardHeader title={tx("Edit profile")} description={tx("This information appears on your profile.")} />
                <CardBody className="space-y-5">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label={tx("First name")} error={err.firstName}>
                            <Input value={form.firstName} onChange={set("firstName")} autoComplete="given-name" maxLength={60} />
                        </Field>
                        <Field label={tx("Last name")} error={err.lastName}>
                            <Input value={form.lastName} onChange={set("lastName")} autoComplete="family-name" maxLength={60} />
                        </Field>
                        <Field label={tx("Username")} error={err.username} hint={tx("3–30 characters: letters, numbers, dots and underscores.")} optional>
                            <Input value={form.username} onChange={set("username")} autoComplete="username" maxLength={30} leftIcon={UserRound} spellCheck={false} />
                        </Field>
                    </div>
                    <Field label={tx("Bio")} error={err.bio} optional>
                        <Textarea value={form.bio} onChange={set("bio")} maxLength={280} rows={3} placeholder={tx("A sentence or two about you")} />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-3">
                        <Field label={tx("Phone")} error={err.phone} optional>
                            <Input type="tel" value={form.phone} onChange={set("phone")} autoComplete="tel" maxLength={30} />
                        </Field>
                        <Field label={tx("Location")} error={err.location} optional>
                            <Input value={form.location} onChange={set("location")} autoComplete="address-level2" maxLength={80} />
                        </Field>
                        <Field label={tx("Website")} error={err.website} optional>
                            <Input type="url" value={form.website} onChange={set("website")} placeholder="https://" maxLength={200} />
                        </Field>
                    </div>
                </CardBody>
                <CardFooter>
                    {save.error && !Object.keys(err).length && <p className="mr-auto text-sm text-danger">{save.error.message}</p>}
                    <Button variant="secondary" onClick={onDone}>
                        {tx("Cancel")}
                    </Button>
                    <Button type="submit" loading={save.loading} disabled={!dirty}>
                        {tx("Save changes")}
                    </Button>
                </CardFooter>
            </Card>
        </form>
    );
}
