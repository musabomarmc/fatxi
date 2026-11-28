import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AtSign, BadgeCheck, KeyRound, Mail, MailWarning, Trash2, UserCog } from "lucide-react";
import { api } from "../../lib/api.js";
import { meetsPasswordRules } from "../../lib/password.js";
import { useAction, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Badge, Button, Card, CardFooter, CardHeader, CodeInput, Dialog, Field, Input, PasswordInput, PasswordStrength, SettingRow } from "../../components/ui/index.js";
import { SettingsCard } from "./SettingsLayout.jsx";
import { tx } from "../../i18n/tx.js";

export default function AccountSettings() {
    useDocumentTitle(tx("Account settings"));
    const { user } = useAuth();
    const fmt = useFormat();
    const [emailOpen, setEmailOpen] = useState(false);
    const [deleteOpen, setDeleteOpen] = useState(false);

    return (
        <>
            <SettingsCard title={tx("Account information")} icon={UserCog}>
                <SettingRow title={tx("Name")} description={user.fullName}>
                    <Button variant="secondary" size="sm" to="/profile?tab=edit">
                        {tx("Edit profile")}
                    </Button>
                </SettingRow>
                <SettingRow
                    title={tx("Email address")}
                    description={
                        <span className="flex flex-wrap items-center gap-2">
                            {user.email}
                            {user.emailVerified ? (
                                <Badge tone="success" icon={BadgeCheck}>
                                    {tx("Verified")}
                                </Badge>
                            ) : (
                                <Badge tone="warning" icon={MailWarning}>
                                    {tx("Unverified")}
                                </Badge>
                            )}
                        </span>
                    }
                >
                    <div className="flex gap-2">
                        <Button variant="secondary" size="sm" onClick={() => setEmailOpen(true)}>
                            {user.pendingEmail ? tx("Enter code") : tx("Change")}
                        </Button>
                    </div>
                </SettingRow>
                {user.pendingEmail && <PendingEmailNotice onEnterCode={() => setEmailOpen(true)} />}
                <SettingRow title={tx("Role")} description={tx("Assigned by an administrator.")}>
                    <Badge tone="accent" className="capitalize">
                        {user.role}
                    </Badge>
                </SettingRow>
                <SettingRow title={tx("Account created")} description={fmt.dateTime(user.createdAt)} />
                <SettingRow title={tx("Account ID")} description={tx("Your unique account identifier.")}>
                    <code className="rounded-lg bg-surface-2 px-2 py-1 font-mono text-xs text-fg-muted select-all">{user.id}</code>
                </SettingRow>
            </SettingsCard>

            <ChangePassword />

            <Card className="border-danger/30">
                <CardHeader title={tx("Delete account")} description={tx("Permanently delete your account, sessions, notifications and uploaded files. This cannot be undone.")} icon={Trash2} />
                <CardFooter className="justify-between">
                    <p className="text-sm text-fg-muted">{tx("Tip: download your data first from Data & integrations.")}</p>
                    <Button variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>
                        {tx("Delete account")}
                    </Button>
                </CardFooter>
            </Card>

            <ChangeEmailDialog open={emailOpen} onClose={() => setEmailOpen(false)} />
            <DeleteAccountDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} />
        </>
    );
}

export function ChangePassword() {
    const { user, setUser } = useAuth();
    const toast = useToast();
    const fmt = useFormat();
    const [form, setForm] = useState({ currentPassword: "", newPassword: "", confirm: "" });
    const mismatch = form.confirm && form.confirm !== form.newPassword;
    const save = useAction(async () => {
        const d = await api.post("/me/password", { currentPassword: user.passwordSet ? form.currentPassword : undefined, newPassword: form.newPassword });
        setUser(d.user);
        setForm({ currentPassword: "", newPassword: "", confirm: "" });
        toast.success(user.passwordSet ? tx("Password changed") : tx("Password set"), tx("Other devices were signed out."));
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
                <CardHeader
                    title={user.passwordSet ? tx("Change password") : tx("Set a password")}
                    description={
                        user.passwordSet
                            ? tx("Last changed {{v0}}. Changing it signs out your other devices.", { v0: user.passwordChangedAt ? fmt.relative(user.passwordChangedAt) : "—" })
                            : tx("You signed up with Google. Set a password to also sign in with your email.")
                    }
                    icon={KeyRound}
                />
                <div className="space-y-4 p-5">
                    {save.error && !Object.keys(err).length && <Alert tone="danger">{save.error.message}</Alert>}
                    {user.passwordSet && (
                        <Field label={tx("Current password")} error={err.currentPassword}>
                            <PasswordInput autoComplete="current-password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} />
                        </Field>
                    )}
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label={tx("New password")} error={err.newPassword}>
                            <PasswordInput autoComplete="new-password" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} />
                        </Field>
                        <Field label={tx("Confirm new password")} error={mismatch ? tx("Passwords don't match") : undefined}>
                            <PasswordInput autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
                        </Field>
                    </div>
                    {form.newPassword && <PasswordStrength value={form.newPassword} />}
                </div>
                <CardFooter>
                    <Button type="submit" loading={save.loading} disabled={!meetsPasswordRules(form.newPassword) || form.confirm !== form.newPassword || (user.passwordSet && !form.currentPassword)}>
                        {user.passwordSet ? tx("Update password") : tx("Set password")}
                    </Button>
                </CardFooter>
            </Card>
        </form>
    );
}

/** Shown while an email change awaits confirmation; the current address stays active meanwhile. */
function PendingEmailNotice({ onEnterCode }) {
    const { user, setUser } = useAuth();
    const toast = useToast();
    const cancel = useAction(async () => {
        const d = await api.del("/me/email/pending");
        setUser(d.user);
        toast.info(tx("Email change cancelled"));
    });
    return (
        <div className="py-4">
            <Alert
                tone="info"
                title={tx("Waiting for confirmation of {{v0}}", { v0: user.pendingEmail })}
                action={
                    <div className="flex gap-2">
                        <Button size="xs" onClick={onEnterCode}>
                            {tx("Enter code")}
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => cancel.run()} loading={cancel.loading}>
                            {tx("Cancel")}
                        </Button>
                    </div>
                }
            >
                {tx("Your current address (")}{user.email}{tx(") stays active until you enter the code we sent to the new one.")}
            </Alert>
        </div>
    );
}

/**
 * Two-step email change: request (password + new address) → confirm (code sent to the new address).
 * The account email only changes after step 2.
 */
function ChangeEmailDialog({ open, onClose }) {
    const { user, setUser } = useAuth();
    const toast = useToast();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [code, setCode] = useState("");
    const confirming = Boolean(user.pendingEmail);

    const request = useAction(async () => {
        const d = await api.post("/me/email", { email, password: user.passwordSet ? password : undefined });
        setUser(d.user);
        setPassword("");
        toast.info(tx("Check your new inbox"), tx("We sent a 6-digit code to {{v0}}.", { v0: email }));
    });
    const confirm = useAction(async (value = code) => {
        const d = await api.post("/me/email/confirm", { code: value });
        setUser(d.user);
        toast.success(tx("Email address changed"), tx("Your account email is now {{v0}}.", { v0: d.user.email }));
        setCode("");
        setEmail("");
        onClose();
    });
    const close = () => {
        setEmail("");
        setPassword("");
        setCode("");
        request.reset();
        confirm.reset();
        onClose();
    };
    const error = confirming ? confirm.error : request.error;

    return (
        <Dialog
            open={open}
            onClose={close}
            icon={AtSign}
            title={confirming ? tx("Confirm your new email") : tx("Change email address")}
            description={
                confirming
                    ? tx("Enter the code we sent to {{v0}}. Your current address stays active until then.", { v0: user.pendingEmail })
                    : tx("We'll send a code to the new address. Your email only changes once you enter it.")
            }
            footer={
                <>
                    <Button variant="secondary" onClick={close}>
                        {confirming ? tx("Later") : tx("Cancel")}
                    </Button>
                    {confirming ? (
                        <Button onClick={() => confirm.run()} loading={confirm.loading} disabled={code.length !== 6}>
                            {tx("Confirm")}
                        </Button>
                    ) : (
                        <Button onClick={() => request.run()} loading={request.loading} disabled={!/\S+@\S+\.\S+/.test(email) || (user.passwordSet && !password)}>
                            {tx("Send code")}
                        </Button>
                    )}
                </>
            }
        >
            <form
                className="space-y-4 pb-2"
                onSubmit={(e) => {
                    e.preventDefault();
                    if (confirming) confirm.run();
                    else request.run();
                }}
            >
                {error && !Object.keys(error.fields).length && <Alert tone="danger">{error.message}</Alert>}
                {confirming ? (
                    <Field label={tx("Code from your new inbox")} error={confirm.fieldErrors.code}>
                        <CodeInput value={code} onChange={setCode} onComplete={(v) => confirm.run(v)} autoFocus invalid={Boolean(confirm.error)} />
                    </Field>
                ) : (
                    <>
                        <Field label={tx("New email")} error={request.fieldErrors.email}>
                            <Input type="email" leftIcon={Mail} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
                        </Field>
                        {user.passwordSet && (
                            <Field label={tx("Current password")} error={request.fieldErrors.password}>
                                <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                            </Field>
                        )}
                    </>
                )}
                <button type="submit" hidden />
            </form>
        </Dialog>
    );
}

function DeleteAccountDialog({ open, onClose }) {
    const { user, signedOut } = useAuth();
    const navigate = useNavigate();
    const toast = useToast();
    const [password, setPassword] = useState("");
    const [confirmation, setConfirmation] = useState("");
    const del = useAction(async () => {
        await api.del("/me", { password: user.passwordSet ? password : undefined, confirmation });
        signedOut();
        toast.success(tx("Account deleted"), tx("Your account and data were permanently removed."));
        navigate("/sign-in", { replace: true });
    });
    const close = () => {
        setPassword("");
        setConfirmation("");
        del.reset();
        onClose();
    };
    return (
        <Dialog
            open={open}
            onClose={close}
            icon={Trash2}
            tone="danger"
            title={tx("Delete your account?")}
            description={tx("This permanently removes your profile, sessions, notifications and uploads. Some records may be kept without your name where required.")}
            footer={
                <>
                    <Button variant="secondary" onClick={close}>
                        {tx("Cancel")}
                    </Button>
                    <Button variant="danger" onClick={() => del.run()} loading={del.loading} disabled={confirmation !== "DELETE" || (user.passwordSet && !password)}>
                        {tx("Delete permanently")}
                    </Button>
                </>
            }
        >
            <div className="space-y-4 pb-2">
                {del.error && <Alert tone="danger">{del.error.message}</Alert>}
                {user.passwordSet && (
                    <Field label={tx("Password")}>
                        <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                    </Field>
                )}
                <Field label={tx("Type \"DELETE\" to confirm")}>
                    <Input value={confirmation} onChange={(e) => setConfirmation(e.target.value)} autoComplete="off" spellCheck={false} />
                </Field>
            </div>
        </Dialog>
    );
}
