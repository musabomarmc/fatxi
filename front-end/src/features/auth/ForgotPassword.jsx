import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, KeyRound, Mail, MailCheck, ShieldCheck } from "lucide-react";
import { api } from "../../lib/api.js";
import { meetsPasswordRules } from "../../lib/password.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { useAction, useCountdown, useDocumentTitle } from "../../hooks/index.js";
import { Alert, Button, CodeInput, Field, Input, PasswordInput, PasswordStrength } from "../../components/ui/index.js";
import { AuthHeading } from "./AuthLayout.jsx";
import { tx } from "../../i18n/tx.js";

const STEPS = ["email", "code", "password"];

/** Three steps: request code → verify code → choose new password. Never reveals whether an email exists. */
export default function ForgotPassword() {
    useDocumentTitle(tx("Reset password"));
    const [params] = useSearchParams();
    const navigate = useNavigate();
    const toast = useToast();
    const [step, setStep] = useState("email");
    const [email, setEmail] = useState(params.get("email") || "");
    const [code, setCode] = useState("");
    const [password, setPassword] = useState("");
    const [cooldown, setCooldown] = useCountdown();

    const request = useAction(async () => {
        await api.post("/auth/forgot-password", { email });
        setCooldown(60);
        setStep("code");
    });
    const verify = useAction(async (value = code) => {
        await api.post("/auth/verify-reset-code", { email, code: value });
        setStep("password");
    });
    const reset = useAction(async () => {
        const d = await api.post("/auth/reset-password", { email, code, password });
        toast.success(tx("Password updated"), d.message);
        navigate(`/sign-in?email=${encodeURIComponent(email)}`, { replace: true });
    });

    const idx = STEPS.indexOf(step);
    const slide = { initial: { opacity: 0, x: 20 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: -20 }, transition: { duration: 0.25 } };

    return (
        <div>
            <div className="mb-8 flex gap-1.5" aria-label={tx("Step {{v0}} of 3", { v0: idx + 1 })} role="img">
                {STEPS.map((s, i) => (
                    <div key={s} className="h-1 flex-1 overflow-hidden rounded-full bg-surface-3">
                        <motion.div className="h-full bg-accent" initial={false} animate={{ width: i <= idx ? "100%" : "0%" }} transition={{ duration: 0.4 }} />
                    </div>
                ))}
            </div>
            <AnimatePresence mode="wait">
                {step === "email" && (
                    <motion.div key="email" {...slide}>
                        <AuthHeading icon={KeyRound} title={tx("Forgot your password?")} subtitle={tx("Enter your account email and we'll send you a 6-digit code to reset it.")} />
                        <form
                            noValidate
                            onSubmit={(e) => {
                                e.preventDefault();
                                request.run();
                            }}
                            className="space-y-4"
                        >
                            {request.error && <Alert tone="danger">{request.error.message}</Alert>}
                            <Field label={tx("Email")} error={request.fieldErrors.email}>
                                <Input type="email" autoComplete="email" leftIcon={Mail} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus placeholder="you@company.com" />
                            </Field>
                            <Button type="submit" size="lg" fullWidth loading={request.loading} disabled={!/\S+@\S+\.\S+/.test(email)}>
                                {tx("Send reset code")}
                            </Button>
                        </form>
                    </motion.div>
                )}
                {step === "code" && (
                    <motion.div key="code" {...slide}>
                        <AuthHeading icon={MailCheck} title={tx("Check your email")} subtitle={tx("If an account exists for {{v0}}, we sent a 6-digit code. It expires in 10 minutes.", { v0: email })} />
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                verify.run();
                            }}
                            className="space-y-5"
                        >
                            {verify.error && <Alert tone="danger">{verify.error.message}</Alert>}
                            <Field label={tx("Verification code")}>
                                <CodeInput value={code} onChange={setCode} onComplete={(v) => verify.run(v)} autoFocus invalid={Boolean(verify.error)} />
                            </Field>
                            <Button type="submit" size="lg" fullWidth loading={verify.loading} disabled={code.length !== 6}>
                                {tx("Verify code")}
                            </Button>
                            <p className="text-center text-sm text-fg-muted">
                                {tx("Didn't get it? Check spam, or")}{" "}
                                <button type="button" disabled={cooldown > 0 || request.loading} onClick={() => request.run()} className="font-semibold text-accent-ink hover:underline disabled:text-fg-subtle disabled:no-underline">
                                    {cooldown > 0 ? tx("resend in {{v0}}s", { v0: cooldown }) : tx("resend the code")}
                                </button>
                            </p>
                        </form>
                    </motion.div>
                )}
                {step === "password" && (
                    <motion.div key="password" {...slide}>
                        <AuthHeading icon={ShieldCheck} title={tx("Choose a new password")} subtitle={tx("You'll be signed out of every device after the reset.")} />
                        <form
                            noValidate
                            onSubmit={(e) => {
                                e.preventDefault();
                                reset.run();
                            }}
                            className="space-y-4"
                        >
                            {reset.error && !reset.fieldErrors.password && <Alert tone="danger">{reset.error.message}</Alert>}
                            <Field label={tx("New password")} error={reset.fieldErrors.password}>
                                <PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
                            </Field>
                            <PasswordStrength value={password} />
                            <Button type="submit" size="lg" fullWidth loading={reset.loading} disabled={!meetsPasswordRules(password)}>
                                {tx("Reset password")}
                            </Button>
                        </form>
                    </motion.div>
                )}
            </AnimatePresence>
            <div className="mt-8 flex justify-center">
                {step === "email" ? (
                    <Link to="/sign-in" className="inline-flex items-center gap-1.5 text-sm text-fg-muted hover:text-fg">
                        <ArrowLeft className="size-4" aria-hidden /> {tx("Back to sign in")}
                    </Link>
                ) : (
                    <button type="button" onClick={() => setStep(STEPS[idx - 1])} className="inline-flex items-center gap-1.5 text-sm text-fg-muted hover:text-fg">
                        <ArrowLeft className="size-4" aria-hidden /> {tx("Back")}
                    </button>
                )}
            </div>
        </div>
    );
}
