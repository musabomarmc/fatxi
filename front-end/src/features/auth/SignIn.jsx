import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, KeyRound, Mail, ShieldCheck } from "lucide-react";
import { useAuth } from "../../providers/AuthProvider.jsx";
import { useConfig } from "../../providers/ConfigProvider.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { useAction, useDocumentTitle } from "../../hooks/index.js";
import { safeRedirect } from "../../lib/utils.js";
import { api } from "../../lib/api.js";
import { Alert, Button, Checkbox, CodeInput, Field, Input, PasswordInput } from "../../components/ui/index.js";
import { AuthHeading } from "./AuthLayout.jsx";
import { GoogleButton } from "./GoogleButton.jsx";
import { ResendVerification } from "./EmailVerification.jsx";
import { tx } from "../../i18n/tx.js";

export default function SignIn() {
    const { t } = useTranslation();
    useDocumentTitle(t("auth.signIn"));
    const { login, loginWithGoogle } = useAuth();
    const toast = useToast();
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const next = safeRedirect(params.get("next"));
    const [form, setForm] = useState({ email: params.get("email") || "", password: "", remember: true });
    const [challenge, setChallenge] = useState(null);
    const [device, setDevice] = useState(null); // { challenge, email } — new device, emailed code
    const { feature } = useConfig();

    const done = (user) => {
        toast.success(tx("Welcome back, {{v0}}!", { v0: user.firstName }));
        navigate(next, { replace: true });
    };

    const submit = useAction(async () => {
        const data = await login(form);
        if (data.twoFactorRequired) setChallenge(data.challenge);
        else if (data.deviceVerificationRequired) setDevice({ challenge: data.challenge, email: data.email });
        else done(data.user);
    });

    const google = useAction(async (credential) => {
        const data = await loginWithGoogle(credential);
        if (data.twoFactorRequired) setChallenge(data.challenge);
        else done(data.user);
    });

    const error = submit.error || google.error;

    return (
        <AnimatePresence mode="wait" initial={false}>
            {challenge ? (
                <TwoFactorStep key="2fa" challenge={challenge} onBack={() => setChallenge(null)} onDone={done} />
            ) : device ? (
                <NewDeviceStep key="device" device={device} onBack={() => setDevice(null)} onDone={done} />
            ) : (
                <motion.div key="login" initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }}>
                    <AuthHeading title={t("auth.welcomeBack")} subtitle={t("auth.signInSubtitle")} />
                    <GoogleButton onCredential={google.run} />
                    <form
                        noValidate
                        onSubmit={(e) => {
                            e.preventDefault();
                            submit.run();
                        }}
                        className="space-y-4"
                    >
                        <AnimatePresence>
                            {error && !Object.keys(error.fields).length && (
                                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                                    {error.code === "EMAIL_NOT_VERIFIED" ? (
                                        <Alert tone="warning" title={tx("Verify your email first")}>
                                            <p>{error.message}</p>
                                            <div className="mt-3">
                                                <ResendVerification email={form.email} fullWidth={false} />
                                            </div>
                                        </Alert>
                                    ) : (
                                        <Alert tone="danger">{error.message}</Alert>
                                    )}
                                </motion.div>
                            )}
                        </AnimatePresence>
                        <Field label={t("auth.email")} error={submit.fieldErrors.email}>
                            <Input
                                type="email"
                                autoComplete="email"
                                leftIcon={Mail}
                                placeholder="you@company.com"
                                value={form.email}
                                onChange={(e) => setForm({ ...form, email: e.target.value })}
                                required
                                autoFocus
                            />
                        </Field>
                        <Field
                            label={t("auth.password")}
                            error={submit.fieldErrors.password}
                            labelAction={
                                <Link to={`/forgot-password${form.email ? `?email=${encodeURIComponent(form.email)}` : ""}`} className="text-xs font-medium text-accent-ink hover:underline">
                                    {t("auth.forgot")}
                                </Link>
                            }
                        >
                            <PasswordInput autoComplete="current-password" placeholder="••••••••" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
                        </Field>
                        <Checkbox checked={form.remember} onChange={(remember) => setForm({ ...form, remember })} label={t("auth.remember")} />
                        <Button type="submit" size="lg" fullWidth loading={submit.loading} disabled={!form.email || !form.password} className="bg-gradient-to-r from-(--brand-blue) to-(--brand-green) text-white shadow-[0_12px_24px_-12px_rgb(22_103_217/0.7)] transition-[filter,transform] hover:brightness-110 active:scale-[0.99]">
                            {t("auth.signIn")}
                        </Button>
                    </form>
                    {!feature("registration") && (
                        <p className="mt-8 text-center text-sm text-fg-muted">
                            {t("auth.noAccount")} <span className="font-medium text-fg">{tx("Ask the store to create your account.")}</span>
                        </p>
                    )}
                    {feature("registration") && <p className="mt-8 text-center text-sm text-fg-muted">
                        {t("auth.noAccount")}{" "}
                        <Link to={`/sign-up${params.get("next") ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-semibold text-accent-ink hover:underline">
                            {t("auth.signUp")}
                        </Link>
                    </p>}
                </motion.div>
            )}
        </AnimatePresence>
    );
}

/** A device this account never used: enter the code we emailed (it proves the email owner is signing in). */
function NewDeviceStep({ device, onBack, onDone }) {
    const { verifyDevice } = useAuth();
    const toast = useToast();
    const [code, setCode] = useState("");
    const verify = useAction(async (value = code) => {
        const data = await verifyDevice({ challenge: device.challenge, code: value.trim() });
        onDone(data.user);
    });
    const resend = useAction(async () => {
        await api.post("/auth/login/device/resend", { challenge: device.challenge });
        toast.success(tx("A new code is on its way"), device.email);
    });
    const expired = verify.error?.code === "CHALLENGE_EXPIRED";
    return (
        <motion.div initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }}>
            <AuthHeading icon={Mail} title={tx("Confirm it's you")} subtitle={tx("You're signing in from a device we don't recognise. We sent a 6-digit code to {{v0}}.", { v0: device.email })} />
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    verify.run();
                }}
                className="space-y-5"
            >
                {verify.error && (
                    <Alert tone="danger" action={expired && <Button size="sm" variant="secondary" onClick={onBack}>{tx("Sign in again")}</Button>}>
                        {verify.error.message}
                    </Alert>
                )}
                <Field label={tx("Code from the email")}>
                    <CodeInput value={code} onChange={setCode} onComplete={(v) => verify.run(v)} autoFocus invalid={Boolean(verify.error)} disabled={verify.loading} />
                </Field>
                <Button type="submit" size="lg" fullWidth loading={verify.loading} disabled={code.length !== 6}>
                    {tx("Confirm and sign in")}
                </Button>
                <p className="text-center text-xs text-fg-muted">{tx("This device is remembered afterwards, so you won't be asked again here.")}</p>
            </form>
            <div className="mt-6 flex flex-col items-center gap-3 text-sm">
                <button type="button" className="font-medium text-accent-ink hover:underline disabled:opacity-50" disabled={resend.loading} onClick={() => resend.run()}>
                    {tx("Send a new code")}
                </button>
                <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-fg-muted hover:text-fg">
                    <ArrowLeft className="size-4" aria-hidden /> {tx("Back")}
                </button>
            </div>
        </motion.div>
    );
}

function TwoFactorStep({ challenge, onBack, onDone }) {
    const { t } = useTranslation();
    const { verifyTwoFactor } = useAuth();
    const [recovery, setRecovery] = useState(false);
    const [code, setCode] = useState("");
    const verify = useAction(async (value = code) => {
        const data = await verifyTwoFactor({ challenge, code: value.trim() });
        onDone(data.user);
    });
    const expired = verify.error?.code === "CHALLENGE_EXPIRED";

    return (
        <motion.div initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }}>
            <AuthHeading icon={recovery ? KeyRound : ShieldCheck} title={t("auth.twoFactorTitle")} subtitle={recovery ? tx("Enter one of the recovery codes you saved when you set up two-factor authentication.") : t("auth.twoFactorSubtitle")} />
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    verify.run();
                }}
                className="space-y-5"
            >
                {verify.error && (
                    <Alert tone="danger" action={expired && <Button size="sm" variant="secondary" onClick={onBack}>{tx("Sign in again")}</Button>}>
                        {verify.error.message}
                    </Alert>
                )}
                {recovery ? (
                    <Field label={tx("Recovery code")}>
                        <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="xxxx-xxxx" autoComplete="off" spellCheck={false} autoFocus className="font-mono tracking-wider" />
                    </Field>
                ) : (
                    <Field label={tx("Authentication code")}>
                        <CodeInput value={code} onChange={setCode} onComplete={(v) => verify.run(v)} autoFocus invalid={Boolean(verify.error)} disabled={verify.loading} />
                    </Field>
                )}
                <Button type="submit" size="lg" fullWidth loading={verify.loading} disabled={recovery ? code.trim().length < 8 : code.length !== 6}>
                    {t("auth.verify")}
                </Button>
            </form>
            <div className="mt-6 flex flex-col items-center gap-3 text-sm">
                <button
                    type="button"
                    className="font-medium text-accent-ink hover:underline"
                    onClick={() => {
                        setRecovery((r) => !r);
                        setCode("");
                        verify.reset();
                    }}
                >
                    {recovery ? t("auth.useApp") : t("auth.useRecovery")}
                </button>
                <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-fg-muted hover:text-fg">
                    <ArrowLeft className="size-4" aria-hidden /> {t("auth.back")}
                </button>
            </div>
        </motion.div>
    );
}
