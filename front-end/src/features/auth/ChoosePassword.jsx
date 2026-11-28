import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { LogOut } from "lucide-react";
import { api } from "../../lib/api.js";
import { useAction, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { Alert, Button, Field, PasswordInput, PasswordStrength } from "../../components/ui/index.js";
import { LogoMark } from "../../components/layout/Logo.jsx";
import { meetsPasswordRules } from "../../lib/password.js";
import { tx } from "../../i18n/tx.js";

/**
 * First sign-in with a starting password (given by the store): the person must choose their own
 * before using anything. The server enforces this too (PASSWORD_CHANGE_REQUIRED on every other route).
 */
export default function ChoosePassword() {
    useDocumentTitle(tx("Choose your password"));
    const { user, setUser, logout } = useAuth();
    const navigate = useNavigate();
    const [pw, setPw] = useState("");
    const [confirm, setConfirm] = useState("");
    const mismatch = confirm && pw !== confirm;
    const save = useAction(async () => {
        const res = await api.post("/me/password", { newPassword: pw });
        setUser(res.user);
        navigate("/", { replace: true });
    });
    return (
        <div className="grid min-h-dvh place-items-center bg-canvas px-4 py-10">
            <div className="w-full max-w-md">
                <div className="mb-6 flex items-center gap-3">
                    <LogoMark className="size-11 rounded-xl" />
                    <div>
                        <p className="text-sm text-fg-muted">{tx("Welcome, {{v0}}", { v0: user?.firstName ?? "" })}</p>
                        <h1 className="text-xl font-semibold text-fg">{tx("Choose your password")}</h1>
                    </div>
                </div>
                <form
                    noValidate
                    className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-card"
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (!mismatch && meetsPasswordRules(pw)) save.run();
                    }}
                >
                    <Alert tone="info">
                        {tx("You signed in with the starting password the store gave you. Choose your own now — only you will know it.")}
                    </Alert>
                    {save.error && !Object.keys(save.fieldErrors).length && <Alert tone="danger">{save.error.message}</Alert>}
                    <Field label={tx("New password")} error={save.fieldErrors.newPassword}>
                        <PasswordInput value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" autoFocus />
                    </Field>
                    <PasswordStrength value={pw} />
                    <Field label={tx("Confirm new password")} error={mismatch ? tx("Passwords don't match") : undefined}>
                        <PasswordInput value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
                    </Field>
                    <Button type="submit" fullWidth size="lg" loading={save.loading} disabled={!meetsPasswordRules(pw) || pw !== confirm}>
                        {tx("Save my password")}
                    </Button>
                    <Button variant="ghost" fullWidth leftIcon={LogOut} onClick={() => logout()}>
                        {tx("Sign out")}
                    </Button>
                </form>
            </div>
        </div>
    );
}
