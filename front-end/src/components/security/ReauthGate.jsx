import { useEffect, useRef, useState } from "react";
import { KeyRound, ShieldCheck, Smartphone } from "lucide-react";
import { api, onReauthRequired } from "../../lib/api.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { Alert, Button, Dialog, Field, Input, PasswordInput } from "../ui/index.js";
import { tx } from "../../i18n/tx.js";

/**
 * Step-up authentication dialog. Sensitive actions (permanent deletes, permission and role changes,
 * money reversals, backups…) are refused by the server until the password — or a 2FA code — was
 * re-entered on this device in the last few minutes. When that happens the API client asks this gate;
 * once confirmed, the original action is sent again automatically. Mounted once, in the app shell.
 */
export function ReauthGate() {
    const { user } = useAuth();
    const [open, setOpen] = useState(null); // { message }
    const pending = useRef(null); // { promise, resolve } — several requests share one prompt
    const [mode, setMode] = useState("password");
    const [password, setPassword] = useState("");
    const [code, setCode] = useState("");
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);

    useEffect(
        () =>
            onReauthRequired((message) => {
                if (pending.current) return pending.current.promise;
                let resolve;
                const promise = new Promise((r) => (resolve = r));
                pending.current = { promise, resolve };
                setPassword("");
                setCode("");
                setError(null);
                setMode("password");
                setOpen({ message });
                return promise;
            }),
        []
    );

    const finish = (result) => {
        pending.current?.resolve(result);
        pending.current = null;
        setOpen(null);
    };

    const submit = async (e) => {
        e?.preventDefault();
        setBusy(true);
        setError(null);
        try {
            await api.post("/auth/reauth", mode === "code" ? { code: code.trim() } : { password });
            finish(true);
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    const ready = mode === "code" ? /^\d{6}$/.test(code.trim()) : password.length > 0;
    return (
        <Dialog
            open={Boolean(open)}
            onClose={() => finish(false)}
            icon={ShieldCheck}
            tone="warning"
            title={tx("Confirm it's you")}
            description={tx("This is a sensitive action. Enter your password again to continue — you won't be asked again for a few minutes.")}
            footer={
                <>
                    <Button variant="secondary" onClick={() => finish(false)}>
                        {tx("Cancel")}
                    </Button>
                    <Button leftIcon={KeyRound} loading={busy} disabled={!ready} onClick={submit}>
                        {tx("Confirm")}
                    </Button>
                </>
            }
        >
            <form onSubmit={submit} className="space-y-4">
                {error && <Alert tone="danger">{error}</Alert>}
                {mode === "code" ? (
                    <Field label={tx("Code from your authenticator app")}>
                        <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus placeholder="123456" />
                    </Field>
                ) : (
                    <Field label={tx("Your password")}>
                        <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
                    </Field>
                )}
                {user?.twoFactorEnabled && (
                    <button type="button" className="inline-flex items-center gap-1.5 text-sm font-medium text-accent-ink hover:underline" onClick={() => setMode((m) => (m === "code" ? "password" : "code"))}>
                        {mode === "code" ? <KeyRound className="size-4" aria-hidden /> : <Smartphone className="size-4" aria-hidden />}
                        {mode === "code" ? tx("Use my password instead") : tx("Use a code from my authenticator app")}
                    </button>
                )}
                <button type="submit" hidden />
            </form>
        </Dialog>
    );
}
