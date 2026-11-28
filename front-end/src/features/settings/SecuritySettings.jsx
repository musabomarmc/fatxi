import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Copy, Download, History, KeyRound, MonitorSmartphone, RefreshCw, ShieldCheck, ShieldOff, Smartphone } from "lucide-react";
import { api } from "../../lib/api.js";
import { copyText, downloadBlob } from "../../lib/utils.js";
import { useAction, useDocumentTitle } from "../../hooks/index.js";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useFormat } from "../../providers/PreferencesProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { APP } from "../../config/app.js";
import { Alert, Badge, Button, Card, CardBody, CardHeader, CodeInput, Dialog, Field, Input, PasswordInput, SettingRow } from "../../components/ui/index.js";
import { ActivityLog, SessionsList } from "./shared.jsx";
import { SettingsCard } from "./SettingsLayout.jsx";
import { tx } from "../../i18n/tx.js";

export default function SecuritySettings() {
    useDocumentTitle(tx("Security"));
    const { user } = useAuth();
    const fmt = useFormat();
    const [setup, setSetup] = useState(false);
    const [disable, setDisable] = useState(false);
    const [regen, setRegen] = useState(false);

    return (
        <>
            <SettingsCard
                title={tx("Two-factor authentication")}
                description={tx("Require a code from an authenticator app (Google Authenticator, 1Password, Authy…) when you sign in.")}
                icon={user.twoFactorEnabled ? ShieldCheck : ShieldOff}
                action={user.twoFactorEnabled ? <Badge tone="success">{tx("Enabled")}</Badge> : <Badge tone="warning">{tx("Off")}</Badge>}
            >
                {user.twoFactorEnabled ? (
                    <>
                        <SettingRow title={tx("Authenticator app")} description={tx("Codes from your authenticator app are required at sign-in.")}>
                            <Button variant="danger-soft" size="sm" onClick={() => setDisable(true)}>
                                {tx("Turn off")}
                            </Button>
                        </SettingRow>
                        <SettingRow title={tx("Recovery codes")} description={tx("Single-use codes for when you can't access your authenticator. Generating new codes invalidates the old ones.")}>
                            <Button variant="secondary" size="sm" leftIcon={RefreshCw} onClick={() => setRegen(true)}>
                                {tx("Regenerate")}
                            </Button>
                        </SettingRow>
                    </>
                ) : (
                    <SettingRow title={tx("Protect your account")} description={tx("Even if someone learns your password, they won't be able to sign in without your phone.")}>
                        <Button size="sm" leftIcon={ShieldCheck} onClick={() => setSetup(true)}>
                            {tx("Set up")}
                        </Button>
                    </SettingRow>
                )}
            </SettingsCard>

            <SettingsCard title={tx("Password")} icon={KeyRound}>
                <SettingRow
                    title={user.passwordSet ? tx("Password") : tx("No password set")}
                    description={user.passwordSet ? tx("Last changed {{v0}}. Use a unique password you don't use anywhere else.", { v0: user.passwordChangedAt ? fmt.relative(user.passwordChangedAt) : "unknown" }) : tx("You sign in with Google.")}
                >
                    <Button variant="secondary" size="sm" to="/settings/account">
                        {user.passwordSet ? tx("Change password") : tx("Set password")}
                    </Button>
                </SettingRow>
                <SettingRow title={tx("Security alerts")} description={tx("New-device sign-ins, password changes and suspicious activity are always delivered in-app. Choose email and push delivery in Notifications.")}>
                    <Button variant="secondary" size="sm" to="/settings/notifications">
                        {tx("Alert settings")}
                    </Button>
                </SettingRow>
            </SettingsCard>

            <Card>
                <CardHeader title={tx("Active sessions")} description={tx("Devices currently signed in to your account. Sign out any you don't recognize.")} icon={MonitorSmartphone} />
                <CardBody>
                    <SessionsList />
                </CardBody>
            </Card>

            <Card>
                <CardHeader title={tx("Sign-in history")} description={tx("Successful and failed sign-in attempts, with device and IP address.")} icon={History} />
                <ActivityLog defaultType="logins" />
            </Card>

            <TwoFactorSetup open={setup} onClose={() => setSetup(false)} />
            <DisableTwoFactor open={disable} onClose={() => setDisable(false)} />
            <RegenerateCodes open={regen} onClose={() => setRegen(false)} />
        </>
    );
}

function RecoveryCodes({ codes }) {
    const toast = useToast();
    return (
        <div className="space-y-3">
            <Alert tone="warning" title={tx("Save these codes now")}>
                {tx("Each code works once. Store them somewhere safe, like a password manager. You won't be able to see them again.")}
            </Alert>
            <ul className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-surface-2 p-4 font-mono text-sm text-fg">
                {codes.map((c) => (
                    <li key={c} className="tracking-wider select-all">
                        {c}
                    </li>
                ))}
            </ul>
            <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" leftIcon={Copy} onClick={async () => ((await copyText(codes.join("\n"))) ? toast.success(tx("Copied to clipboard")) : toast.error(tx("Couldn't copy")))}>
                    {tx("Copy")}
                </Button>
                <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={Download}
                    onClick={() => downloadBlob(new Blob([`${APP.name} recovery codes\n\n${codes.join("\n")}\n`], { type: "text/plain" }), `${APP.name.toLowerCase()}-recovery-codes.txt`)}
                >
                    {tx("Download")}
                </Button>
            </div>
        </div>
    );
}

/** holdUser: apply the updated account only when the dialog closes (the required-setup screen would
 * otherwise disappear before the recovery codes were shown). */
export function TwoFactorSetup({ open, onClose, holdUser = false }) {
    const { setUser } = useAuth();
    const [heldUser, setHeldUser] = useState(null);
    const toast = useToast();
    const [step, setStep] = useState("intro");
    const [data, setData] = useState(null);
    const [code, setCode] = useState("");
    const [codes, setCodes] = useState([]);
    const [showSecret, setShowSecret] = useState(false);

    const start = useAction(async () => {
        setData(await api.post("/me/2fa/setup"));
        setStep("scan");
    });
    const enable = useAction(async (value = code) => {
        const d = await api.post("/me/2fa/enable", { code: value });
        setCodes(d.recoveryCodes);
        if (holdUser) setHeldUser(d.user);
        else setUser(d.user);
        setStep("codes");
        toast.success(tx("Two-factor authentication enabled"));
    });
    const close = () => {
        if (heldUser) setUser(heldUser);
        onClose();
        setTimeout(() => {
            setStep("intro");
            setData(null);
            setCode("");
            setCodes([]);
            start.reset();
            enable.reset();
        }, 250);
    };

    const footer = {
        intro: (
            <>
                <Button variant="secondary" onClick={close}>
                    {tx("Cancel")}
                </Button>
                <Button onClick={() => start.run()} loading={start.loading}>
                    {tx("Continue")}
                </Button>
            </>
        ),
        scan: (
            <>
                <Button variant="secondary" onClick={close}>
                    {tx("Cancel")}
                </Button>
                <Button onClick={() => enable.run()} loading={enable.loading} disabled={code.length !== 6}>
                    {tx("Verify & enable")}
                </Button>
            </>
        ),
        codes: <Button onClick={close}>{tx("I've saved my codes")}</Button>,
    }[step];

    return (
        <Dialog open={open} onClose={step === "codes" ? undefined : close} dismissible={step !== "codes"} icon={Smartphone} title={tx("Set up two-factor authentication")} footer={footer} size="md">
            <AnimatePresence mode="wait" initial={false}>
                <motion.div key={step} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.2 }} className="pb-2">
                    {step === "intro" && (
                        <div className="space-y-3 text-sm text-fg-muted">
                            {start.error && <Alert tone="danger">{start.error.message}</Alert>}
                            <p>{tx("You'll need an authenticator app on your phone. The setup takes about a minute:")}</p>
                            <ol className="list-inside list-decimal space-y-1.5 text-fg">
                                <li>{tx("Scan a QR code with your authenticator app")}</li>
                                <li>{tx("Enter the 6-digit code it shows")}</li>
                                <li>{tx("Save your recovery codes")}</li>
                            </ol>
                        </div>
                    )}
                    {step === "scan" && data && (
                        <div className="space-y-4">
                            <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
                                <img src={data.qrDataUrl} alt={tx("QR code for your authenticator app")} width={180} height={180} className="rounded-xl border border-line bg-white p-2" />
                                <div className="space-y-2 text-sm text-fg-muted">
                                    <p>{tx("Scan this QR code with your authenticator app.")}</p>
                                    <button type="button" onClick={() => setShowSecret((s) => !s)} className="font-medium text-accent-ink hover:underline">
                                        {showSecret ? tx("Hide setup key") : tx("Can't scan? Enter a key instead")}
                                    </button>
                                    {showSecret && (
                                        <code className="block rounded-lg bg-surface-2 p-2 font-mono text-xs break-all text-fg select-all">{data.secret}</code>
                                    )}
                                </div>
                            </div>
                            {enable.error && <Alert tone="danger">{enable.error.message}</Alert>}
                            <Field label={tx("6-digit code from the app")}>
                                <CodeInput value={code} onChange={setCode} onComplete={(v) => enable.run(v)} autoFocus invalid={Boolean(enable.error)} />
                            </Field>
                        </div>
                    )}
                    {step === "codes" && <RecoveryCodes codes={codes} />}
                </motion.div>
            </AnimatePresence>
        </Dialog>
    );
}

function DisableTwoFactor({ open, onClose }) {
    const { user, setUser } = useAuth();
    const toast = useToast();
    const [password, setPassword] = useState("");
    const [code, setCode] = useState("");
    const off = useAction(async () => {
        const d = await api.post("/me/2fa/disable", { password: user.passwordSet ? password : undefined, code: code.trim() });
        setUser(d.user);
        toast.warning(tx("Two-factor authentication turned off"));
        setPassword("");
        setCode("");
        onClose();
    });
    const close = () => {
        setPassword("");
        setCode("");
        off.reset();
        onClose();
    };
    return (
        <Dialog
            open={open}
            onClose={close}
            icon={ShieldOff}
            tone="danger"
            title={tx("Turn off two-factor authentication?")}
            description={tx("Your account will be protected by your password only.")}
            footer={
                <>
                    <Button variant="secondary" onClick={close}>
                        {tx("Cancel")}
                    </Button>
                    <Button variant="danger" onClick={() => off.run()} loading={off.loading} disabled={code.trim().length < 6 || (user.passwordSet && !password)}>
                        {tx("Turn off")}
                    </Button>
                </>
            }
        >
            <div className="space-y-4 pb-2">
                {off.error && <Alert tone="danger">{off.error.message}</Alert>}
                {user.passwordSet && (
                    <Field label={tx("Password")}>
                        <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                    </Field>
                )}
                <Field label={tx("Authenticator or recovery code")}>
                    <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode="text" spellCheck={false} className="font-mono" />
                </Field>
            </div>
        </Dialog>
    );
}

function RegenerateCodes({ open, onClose }) {
    const { user } = useAuth();
    const [password, setPassword] = useState("");
    const [codes, setCodes] = useState(null);
    const regen = useAction(async () => {
        const d = await api.post("/me/2fa/recovery-codes", { password: user.passwordSet ? password : undefined });
        setCodes(d.recoveryCodes);
    });
    const close = () => {
        onClose();
        setTimeout(() => {
            setPassword("");
            setCodes(null);
            regen.reset();
        }, 250);
    };
    return (
        <Dialog
            open={open}
            onClose={close}
            icon={RefreshCw}
            title={codes ? tx("Your new recovery codes") : tx("Regenerate recovery codes?")}
            description={codes ? undefined : tx("Your existing recovery codes will stop working.")}
            footer={
                codes ? (
                    <Button onClick={close}>{tx("Done")}</Button>
                ) : (
                    <>
                        <Button variant="secondary" onClick={close}>
                            {tx("Cancel")}
                        </Button>
                        <Button onClick={() => regen.run()} loading={regen.loading} disabled={user.passwordSet && !password}>
                            {tx("Generate new codes")}
                        </Button>
                    </>
                )
            }
        >
            <div className="pb-2">
                {codes ? (
                    <RecoveryCodes codes={codes} />
                ) : (
                    <div className="space-y-4">
                        {regen.error && <Alert tone="danger">{regen.error.message}</Alert>}
                        {user.passwordSet && (
                            <Field label={tx("Confirm your password")}>
                                <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                            </Field>
                        )}
                    </div>
                )}
            </div>
        </Dialog>
    );
}
